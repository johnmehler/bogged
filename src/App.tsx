import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Cpu,
  Globe,
  Moon,
  Play,
  Radio,
  ShieldAlert,
  Sun,
  User,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import {
  RACE_DURATION_SECONDS,
  type BoardData,
  type BoardSize,
  type Difficulty,
  type FoundWord,
  type GameMode,
  type LoreEvent,
  type MatchWinner,
  type PlayerState,
  type RaceLength,
  type TwinId,
} from './game/types';
import {
  buildBoardFromPayload,
  generateBoard,
  scoreWordOnBoard,
} from './game/boggle';
import {
  AI_DIFFICULTY_CONFIGS,
  buildAICandidates,
  computeNextDelayMs,
  findBurstVariants,
  sampleRootCandidate,
  type AIWordCandidate,
} from './game/ai';
import {
  getSurgeryStage,
  PHONE_CALL_QUOTES,
  SURGERY_STAGES,
} from './game/lore';
import { sound } from './game/sound';
import { MarketTicker } from './components/MarketTicker';
import { BoggleBoard } from './components/BoggleBoard';
import { PlayerCard } from './components/PlayerCard';
import { MatchSummaryModal } from './components/MatchSummaryModal';
import { metrics } from './lib/metrics';

function getRoomWsUrl(roomId: string, opts?: { twin?: TwinId; token?: string }): string {
  const base =
    import.meta.env.VITE_WS_URL ||
    `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`;
  const url = new URL(base, window.location.href);
  url.searchParams.set('roomId', roomId);
  if (opts?.twin) url.searchParams.set('twin', opts.twin);
  if (opts?.token) url.searchParams.set('token', opts.token);
  return url.toString();
}

function getApiUrl(path: string): string {
  const base = import.meta.env.VITE_API_URL || '';
  return `${base}${path}`;
}

function createInitialPlayer(twin: TwinId, label?: string): PlayerState {
  return {
    twin,
    name: label ?? (twin === 'igor' ? 'Igor Bogdanoff' : 'Grichka Bogdanoff'),
    score: 0,
    words: [],
    lastSurgeAt: 0,
    onPhoneUntil: 0,
  };
}

export default function App() {
  // Setup state
  const [screen, setScreen] = useState<'lobby' | 'waiting' | 'playing'>('lobby');
  const [mode, setMode] = useState<GameMode>('ai');
  const [myTwin, setMyTwin] = useState<TwinId>('igor');
  const [difficulty, setDifficulty] = useState<Difficulty>('quantum');
  const [boardSize, setBoardSize] = useState<BoardSize>(4);
  const [raceLength, setRaceLength] = useState<RaceLength>('standard');
  const [muted, setMuted] = useState(false);
  const [darkMode, setDarkMode] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => metrics.initLifecycle(), []);

  // Online room state
  const [joinCode, setJoinCode] = useState('');
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [wsError, setWsError] = useState<string | null>(null);
  const [wsState, setWsState] = useState<'idle' | 'connecting' | 'connected' | 'reconnecting'>('idle');
  const [oppStatus, setOppStatus] = useState<'connected' | 'reconnecting'>('connected');
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectMetaRef = useRef<{ roomId: string; token: string; twin: TwinId } | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const heartbeatTimerRef = useRef<number | null>(null);
  const pongTimeoutRef = useRef<number | null>(null);
  const intentionalCloseRef = useRef(false);
  const pendingWordsRef = useRef<Array<{ word: string; points: number; bonuses: string[] }>>([]);
  const matchStartedAtRef = useRef<number | null>(null);

  // Active game state
  const [board, setBoard] = useState<BoardData | null>(null);
  const [player1, setPlayer1] = useState<PlayerState>(createInitialPlayer('igor'));
  const [player2, setPlayer2] = useState<PlayerState | null>(null);
  const [winner, setWinner] = useState<MatchWinner | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [feedback, setFeedback] = useState<{
    text: string;
    type: 'ok' | 'err' | 'lore';
  } | null>(null);
  const [loreFeed, setLoreFeed] = useState<LoreEvent[]>([]);

  const pushLore = useCallback(
    (title: string, message: string, tone: LoreEvent['tone'] = 'cyan') => {
      setLoreFeed((prev) => [
        {
          id: `${Date.now()}-${Math.random()}`,
          title,
          message,
          tone,
          timestamp: Date.now(),
        },
        ...prev.slice(0, 7),
      ]);
    },
    []
  );

  // Ticker for animations, countdown & elapsed timer
  useEffect(() => {
    if (screen !== 'playing') return;
    const animTimer = window.setInterval(() => setNow(Date.now()), 100);
    const secTimer = window.setInterval(() => {
      if (winner) return;
      if (matchStartedAtRef.current) {
        const diff = Date.now() - matchStartedAtRef.current;
        setElapsedSeconds(diff > 0 ? Math.floor(diff / 1000) : 0);
      } else {
        setElapsedSeconds((s) => s + 1);
      }
    }, 250);
    return () => {
      clearInterval(animTimer);
      clearInterval(secTimer);
    };
  }, [screen, winner]);

  const toggleMute = () => {
    sound.muted = !muted;
    setMuted(!muted);
  };

  const clearWsTimers = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (heartbeatTimerRef.current !== null) {
      clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
    if (pongTimeoutRef.current !== null) {
      clearTimeout(pongTimeoutRef.current);
      pongTimeoutRef.current = null;
    }
  }, []);

  const cleanupWs = useCallback(() => {
    intentionalCloseRef.current = true;
    clearWsTimers();
    reconnectMetaRef.current = null;
    pendingWordsRef.current = [];
    matchStartedAtRef.current = null;
    if (wsRef.current) {
      if (wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify({ type: 'leave_room' }));
        } catch {
          // Ignore
        }
      }
      wsRef.current.close(1000, 'Left room');
      wsRef.current = null;
    }
    setRoomCode(null);
    setWsState('idle');
    setOppStatus('connected');
  }, [clearWsTimers]);

  const startLocalGame = useCallback(
    (selectedMode: 'solo' | 'ai') => {
      cleanupWs();
      const newBoard = generateBoard(boardSize, raceLength);
      const oppTwin: TwinId = myTwin === 'igor' ? 'grichka' : 'igor';

      setBoard(newBoard);
      setPlayer1(createInitialPlayer(myTwin));
      setPlayer2(
        selectedMode === 'ai'
          ? createInitialPlayer(
            oppTwin,
            `${oppTwin === 'igor' ? 'Igor' : 'Grichka'} (AI)`
          )
          : null
      );
      setWinner(null);
      matchStartedAtRef.current = Date.now() + 3000;
      setNow(Date.now());
      setElapsedSeconds(0);
      setFeedback(null);
      setLoreFeed([
        {
          id: 'init',
          title: 'CRAB-17 INITIALIZED',
          message: `Race to ${newBoard.targetScore} pts (${newBoard.totalAvailablePoints} base pts on board).`,
          tone: 'emerald',
          timestamp: Date.now(),
        },
      ]);
      setScreen('playing');
      metrics.startRun({
        gameMode: selectedMode,
        boardSize,
        raceLength,
        difficulty: selectedMode === 'ai' ? difficulty : null,
        myTwin,
      });
    },
    [boardSize, raceLength, myTwin, difficulty, cleanupWs]
  );

  const connectRoomSocket = useCallback(
    (
      targetRoomId: string,
      opts?: {
        twin?: TwinId;
        token?: string;
        localBoard?: BoardData;
        attempt?: number;
      }
    ) => {
      clearWsTimers();
      intentionalCloseRef.current = false;
      const attempt = opts?.attempt ?? 0;
      setWsState(attempt > 0 ? 'reconnecting' : 'connecting');

      const ws = new WebSocket(
        getRoomWsUrl(targetRoomId, { twin: opts?.twin, token: opts?.token })
      );
      wsRef.current = ws;

      const flushPendingWords = () => {
        if (ws.readyState !== WebSocket.OPEN || pendingWordsRef.current.length === 0) return;
        const queued = pendingWordsRef.current.splice(0);
        for (const item of queued) {
          ws.send(JSON.stringify({ type: 'submit_word', ...item }));
        }
      };

      ws.onopen = () => {
        setWsState('connected');
        setWsError(null);
        // Heartbeat: edge auto-responds 'pong' without waking the Durable Object
        heartbeatTimerRef.current = window.setInterval(() => {
          if (ws.readyState !== WebSocket.OPEN) return;
          try {
            ws.send('ping');
            if (pongTimeoutRef.current !== null) clearTimeout(pongTimeoutRef.current);
            pongTimeoutRef.current = window.setTimeout(() => {
              // Stale connection; force close to trigger auto-reconnect
              ws.close(4000, 'Heartbeat timeout');
            }, 10_000);
          } catch {
            // Ignore
          }
        }, 20_000);
      };

      ws.onerror = () => {
        if (attempt === 0 && !reconnectMetaRef.current) {
          setWsError('Could not connect to Quantum Relay.');
        }
      };

      ws.onclose = (evt) => {
        if (heartbeatTimerRef.current !== null) {
          clearInterval(heartbeatTimerRef.current);
          heartbeatTimerRef.current = null;
        }
        if (pongTimeoutRef.current !== null) {
          clearTimeout(pongTimeoutRef.current);
          pongTimeoutRef.current = null;
        }

        const meta = reconnectMetaRef.current;
        if (!intentionalCloseRef.current && meta && evt.code !== 1000 && evt.code !== 1008) {
          if (attempt < 10) {
            const delay = Math.min(500 * Math.pow(2, attempt), 5000);
            setWsState('reconnecting');
            reconnectTimerRef.current = window.setTimeout(() => {
              connectRoomSocket(meta.roomId, {
                twin: meta.twin,
                token: meta.token,
                attempt: attempt + 1,
              });
            }, delay);
          } else {
            setWsState('idle');
            setWsError('Lost connection to Quantum Relay.');
          }
        } else {
          setWsState('idle');
        }
      };

      ws.onmessage = (evt) => {
        if (evt.data === 'pong') {
          if (pongTimeoutRef.current !== null) {
            clearTimeout(pongTimeoutRef.current);
            pongTimeoutRef.current = null;
          }
          return;
        }

        const msg = JSON.parse(evt.data);

        if (msg.type === 'error') {
          setWsError(msg.message);
          cleanupWs();
        } else if (msg.type === 'room_created') {
          reconnectMetaRef.current = {
            roomId: msg.roomId,
            token: msg.token,
            twin: msg.twin,
          };
          if (opts?.localBoard) {
            setBoard(opts.localBoard);
          }
          setRoomCode(msg.roomId);
          setPlayer1(createInitialPlayer(msg.twin));
          const oppTwin: TwinId = msg.twin === 'igor' ? 'grichka' : 'igor';
          setPlayer2(createInitialPlayer(oppTwin));
          setWinner(null);
          setElapsedSeconds(0);
          matchStartedAtRef.current = null;
          setScreen('waiting');
        } else if (msg.type === 'opponent_joined') {
          matchStartedAtRef.current = msg.startedAt || Date.now();
          setOppStatus('connected');
          setLoreFeed([
            {
              id: 'opp-join',
              title: 'TWIN CONNECTED',
              message: `${msg.opponentTwin.toUpperCase()} has entered the Quantum Chamber.`,
              tone: 'cyan',
              timestamp: Date.now(),
            },
          ]);
          setScreen('playing');
          metrics.startRun({
            gameMode: 'online',
            boardSize,
            raceLength,
            difficulty: null,
            myTwin,
          });
        } else if (msg.type === 'room_joined') {
          const assignedTwin: TwinId = msg.twin;
          const oppTwin: TwinId = assignedTwin === 'igor' ? 'grichka' : 'igor';
          reconnectMetaRef.current = {
            roomId: msg.roomId,
            token: msg.token,
            twin: assignedTwin,
          };
          const built = buildBoardFromPayload(
            msg.letters,
            msg.size,
            msg.crabIndex,
            msg.quantumIndex,
            msg.raceLength
          );
          setMyTwin(assignedTwin);
          setBoardSize(msg.size);
          setRaceLength(msg.raceLength);
          setBoard(built);
          setRoomCode(msg.roomId);
          setPlayer1(createInitialPlayer(assignedTwin));
          setPlayer2(createInitialPlayer(oppTwin));
          setWinner(null);
          matchStartedAtRef.current = msg.startedAt || Date.now();
          setElapsedSeconds(0);
          setOppStatus('connected');
          setLoreFeed([
            {
              id: 'joined',
              title: `ROOM ${msg.roomId}`,
              message: `Assigned ${assignedTwin.toUpperCase()}. Race to ${built.targetScore} pts!`,
              tone: 'emerald',
              timestamp: Date.now(),
            },
          ]);
          setScreen('playing');
          metrics.startRun({
            gameMode: 'online',
            boardSize: msg.size,
            raceLength: msg.raceLength,
            difficulty: null,
            myTwin: assignedTwin,
          });
        } else if (msg.type === 'room_sync') {
          const assignedTwin: TwinId = msg.twin;
          const oppTwin: TwinId = assignedTwin === 'igor' ? 'grichka' : 'igor';
          reconnectMetaRef.current = {
            roomId: msg.roomId,
            token: msg.token,
            twin: assignedTwin,
          };
          const built = buildBoardFromPayload(
            msg.letters,
            msg.size,
            msg.crabIndex,
            msg.quantumIndex,
            msg.raceLength
          );
          setMyTwin(assignedTwin);
          setBoardSize(msg.size);
          setRaceLength(msg.raceLength);
          setBoard(built);
          setRoomCode(msg.roomId);

          const toFoundWords = (list: Array<{ word: string; points: number; bonuses: string[]; timestamp: number; by: TwinId }>): FoundWord[] =>
            (list || []).map((w) => ({
              word: w.word,
              points: w.points,
              basePoints: w.points,
              bonuses: w.bonuses || [],
              path: [],
              timestamp: w.timestamp,
              by: w.by,
            }));

          setPlayer1({
            ...createInitialPlayer(assignedTwin),
            score: msg.scores?.[assignedTwin] ?? 0,
            words: toFoundWords(msg.words?.[assignedTwin]),
          });
          setPlayer2({
            ...createInitialPlayer(oppTwin),
            score: msg.scores?.[oppTwin] ?? 0,
            words: toFoundWords(msg.words?.[oppTwin]),
          });
          setWinner(msg.winner ?? null);
          matchStartedAtRef.current = msg.startedAt ?? null;
          if (msg.startedAt) {
            setElapsedSeconds(Math.max(0, Math.floor((Date.now() - msg.startedAt) / 1000)));
          }
          setOppStatus(msg.opponentConnected ? 'connected' : 'reconnecting');
          setScreen(msg.opponentJoined ? 'playing' : 'waiting');
          pushLore('RECONNECTED', 'Synced with Quantum Chamber.', 'emerald');
          flushPendingWords();
        } else if (msg.type === 'opponent_word') {
          handleRemoteWord(msg);
        } else if (msg.type === 'match_over') {
          setWinner(msg.winner);
        } else if (msg.type === 'rematch_start') {
          const rebuilt = buildBoardFromPayload(
            msg.letters,
            boardSize,
            msg.crabIndex,
            msg.quantumIndex,
            raceLength
          );
          setBoard(rebuilt);
          setPlayer1((p) => createInitialPlayer(p.twin));
          setPlayer2((p) => (p ? createInitialPlayer(p.twin) : null));
          setWinner(null);
          matchStartedAtRef.current = msg.startedAt || Date.now();
          setElapsedSeconds(0);
          metrics.startRun({
            gameMode: 'online',
            boardSize,
            raceLength,
            difficulty: null,
            myTwin,
          });
        } else if (msg.type === 'opponent_status') {
          setOppStatus(msg.status === 'reconnecting' ? 'reconnecting' : 'connected');
          if (msg.status === 'reconnecting') {
            pushLore('SIGNAL FLICKER', 'Your rival twin is reconnecting...', 'gold');
          } else {
            pushLore('SIGNAL RESTORED', 'Your rival twin reconnected.', 'cyan');
          }
        } else if (msg.type === 'opponent_left') {
          setOppStatus('reconnecting');
          pushLore('CONNECTION LOST', 'Your rival twin disconnected.', 'crimson');
        }
      };
    },
    [boardSize, raceLength, clearWsTimers, cleanupWs, pushLore]
  );

  // Online Room Creation
  const handleCreateOnlineRoom = async () => {
    setWsError(null);
    cleanupWs();

    const newBoard = generateBoard(boardSize, raceLength);
    const crabIndex = newBoard.tiles.findIndex((t) => t.special === 'crab17');
    const quantumIndex = newBoard.tiles.findIndex((t) => t.special === 'quantum');

    try {
      setWsState('connecting');
      const resp = await fetch(getApiUrl('/api/rooms'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          size: newBoard.size,
          raceLength,
          letters: newBoard.tiles.map((t) => t.letter),
          crabIndex,
          quantumIndex,
          targetScore: newBoard.targetScore,
        }),
      });

      if (!resp.ok) {
        setWsState('idle');
        setWsError('Could not create room on Quantum Relay.');
        return;
      }

      const data = (await resp.json()) as { roomId: string };
      connectRoomSocket(data.roomId, { twin: myTwin, localBoard: newBoard });
    } catch {
      setWsState('idle');
      setWsError('Could not reach Quantum Relay.');
    }
  };

  const handleJoinOnlineRoom = () => {
    const code = joinCode.trim().toUpperCase();
    if (!code) {
      setWsError('Enter a room code first.');
      return;
    }
    setWsError(null);
    cleanupWs();
    connectRoomSocket(code);
  };

  const handleRemoteWord = (msg: {
    twin: TwinId;
    word: string;
    points: number;
    bonuses: string[];
    totalScore: number;
  }) => {
    const t = Date.now();
    setPlayer2((prev) => {
      if (!prev) return prev;
      const newWord: FoundWord = {
        word: msg.word,
        points: msg.points,
        basePoints: msg.points,
        bonuses: msg.bonuses || [],
        path: [],
        timestamp: t,
        by: msg.twin,
      };
      return {
        ...prev,
        score: msg.totalScore,
        words: [newWord, ...prev.words],
        lastSurgeAt: t,
        onPhoneUntil: msg.points >= 4 ? t + 2600 : prev.onPhoneUntil,
      };
    });
    if (msg.points >= 4) {
      sound.phoneCall();
      const quote =
        PHONE_CALL_QUOTES[Math.floor(Math.random() * PHONE_CALL_QUOTES.length)];
      pushLore(`${msg.twin.toUpperCase()} ON PHONE`, `"${quote}" (+${msg.points} pts)`, 'gold');
    }
  };

  // AI Opponent Loop (Frequency-weighted sampling, burst-and-decay, path friction, rubber-banding)
  const aiCandidates = useMemo(() => {
    if (!board) return [];
    return buildAICandidates(board);
  }, [board]);

  const player1ScoreRef = useRef(0);
  const player2ScoreRef = useRef(0);
  player1ScoreRef.current = player1.score;
  player2ScoreRef.current = player2?.score ?? 0;

  const countdownMs =
    screen === 'playing' && matchStartedAtRef.current
      ? matchStartedAtRef.current - now
      : 0;
  const countdownValue = countdownMs > 0 ? Math.ceil(countdownMs / 1000) : 0;
  const isCountingDown = countdownValue > 0;

  useEffect(() => {
    if (screen !== 'playing' || mode !== 'ai' || !board || winner || isCountingDown) return;

    const config = AI_DIFFICULTY_CONFIGS[difficulty];
    const usedWords = new Set<string>();
    const burstQueue: AIWordCandidate[] = [];
    let timeoutId: number | null = null;
    let cancelled = false;

    const pickNextAction = (): { candidate: AIWordCandidate; isNextBurst: boolean } | null => {
      // Drain any queued morphological variants first
      while (burstQueue.length > 0) {
        const next = burstQueue.shift()!;
        if (!usedWords.has(next.solved.word)) {
          return { candidate: next, isNextBurst: burstQueue.length > 0 };
        }
      }

      const pool = aiCandidates.filter((c) => !usedWords.has(c.solved.word));
      const root = sampleRootCandidate(pool, config);
      if (!root) return null;

      const remainingAfterRoot = pool.filter((c) => c.solved.word !== root.solved.word);
      const variants = findBurstVariants(root, remainingAfterRoot, config);
      for (const v of variants) {
        burstQueue.push(v);
      }

      return { candidate: root, isNextBurst: burstQueue.length > 0 };
    };

    const scheduleStep = (delayMs: number) => {
      timeoutId = window.setTimeout(() => {
        if (cancelled) return;

        const action = pickNextAction();
        if (!action) return;

        const { candidate, isNextBurst } = action;
        const pick = candidate.solved;
        usedWords.add(pick.word);

        const scored = scoreWordOnBoard(pick.word, pick.path, board.tiles);
        const t = Date.now();
        let nextAiScore = player2ScoreRef.current + scored.points;

        setPlayer2((prev) => {
          if (!prev) return prev;
          if (prev.words.some((w) => w.word === pick.word)) return prev;

          nextAiScore = prev.score + scored.points;
          player2ScoreRef.current = nextAiScore;

          const found: FoundWord = {
            word: pick.word,
            points: scored.points,
            basePoints: scored.basePoints,
            bonuses: scored.bonuses,
            path: pick.path,
            timestamp: t,
            by: prev.twin,
          };

          if (scored.points >= 4 || scored.bonuses.length > 0) {
            const quote =
              PHONE_CALL_QUOTES[Math.floor(Math.random() * PHONE_CALL_QUOTES.length)];
            pushLore(
              `${prev.name.toUpperCase()}`,
              `Injected a ${pick.word.length}-letter word (+${scored.points}p) — "${quote}"`,
              'gold'
            );
          }

          return {
            ...prev,
            score: nextAiScore,
            words: [found, ...prev.words],
            lastSurgeAt: t,
            onPhoneUntil:
              scored.points >= 4 || scored.bonuses.length > 0 ? t + 2600 : prev.onPhoneUntil,
          };
        });

        const nextCandidate = isNextBurst ? burstQueue[0] : candidate;
        const nextDelay = computeNextDelayMs({
          isBurst: isNextBurst,
          candidate: nextCandidate ?? candidate,
          config,
          aiScore: nextAiScore,
          playerScore: player1ScoreRef.current,
          targetScore: board.totalAvailablePoints,
        });
        scheduleStep(nextDelay);
      }, delayMs);
    };

    const [initMin, initMax] = config.initialDelayMs;
    const initialDelay = Math.round(initMin + Math.random() * (initMax - initMin));
    scheduleStep(initialDelay);

    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    };
  }, [screen, mode, board, winner, isCountingDown, difficulty, aiCandidates, pushLore]);

  // Player 1 word submission
  const handleSubmitWord = useCallback(
    (rawWord: string, path: number[]) => {
      if (!board || winner) return;
      const word = rawWord.toUpperCase();

      if (word.length < 4) {
        setFeedback({ text: `${word} — too short (min 4)`, type: 'err' });
        sound.wordRejected();
        return;
      }

      if (player1.words.some((w) => w.word === word)) {
        setFeedback({ text: `${word} — already injected`, type: 'err' });
        sound.wordRejected();
        return;
      }

      if (!board.validWords.has(word)) {
        setFeedback({ text: `${word} — not in Quantum Lexicon`, type: 'err' });
        sound.wordRejected();
        return;
      }

      const { points, basePoints, bonuses } = scoreWordOnBoard(
        word,
        path,
        board.tiles
      );

      const maxPoints = mode === 'solo' ? board.targetScore : board.totalAvailablePoints;
      const t = Date.now();
      const prevStage = getSurgeryStage(player1.score / maxPoints);
      const nextScore = player1.score + points;
      const nextStage = getSurgeryStage(nextScore / maxPoints);

      const newFound: FoundWord = {
        word,
        points,
        basePoints,
        bonuses,
        path,
        timestamp: t,
        by: player1.twin,
      };

      setPlayer1((prev) => ({
        ...prev,
        score: nextScore,
        words: [newFound, ...prev.words],
        lastSurgeAt: t,
        onPhoneUntil:
          bonuses.length > 0 || word.length >= 5 ? t + 2500 : prev.onPhoneUntil,
      }));

      if (bonuses.length > 0) {
        sound.phoneCall();
        setFeedback({
          text: `${word} +${points} pts (${bonuses.join(' • ')})`,
          type: 'lore',
        });
        pushLore(
          'LORE SURGE',
          `${word} triggered ${bonuses.join(' + ')} (+${points} pts)!`,
          'emerald'
        );
      } else {
        sound.wordAccepted(points);
        setFeedback({ text: `${word} +${points} pts`, type: 'ok' });
      }

      if (nextStage.level > prevStage.level) {
        sound.surgeryUpgrade();
        pushLore(
          `SURGERY STAGE ${nextStage.level}`,
          `${nextStage.name}: ${nextStage.procedure}`,
          'cyan'
        );
      }

      // Send over WebSocket if online (or queue if briefly reconnecting)
      if (mode === 'online') {
        const payload = { type: 'submit_word', word, points, bonuses };
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify(payload));
        } else {
          pendingWordsRef.current.push({ word, points, bonuses });
        }
      }

      if (mode === 'solo' && nextScore >= board.targetScore) {
        setWinner(player1.twin);
        sound.victory();
      }
    },
    [board, winner, player1, mode, pushLore]
  );

  const isTimedMode = mode !== 'solo';
  const durationSeconds = RACE_DURATION_SECONDS[raceLength];
  const remainingSeconds = Math.max(0, durationSeconds - elapsedSeconds);
  const maxBoggedPoints = board
    ? mode === 'solo'
      ? board.targetScore
      : board.totalAvailablePoints
    : 100;

  // Resolve 2P timed matches when clock hits 0:00
  useEffect(() => {
    if (
      screen !== 'playing' ||
      !isTimedMode ||
      !board ||
      winner ||
      isCountingDown ||
      !matchStartedAtRef.current
    ) {
      return;
    }
    const endAt = matchStartedAtRef.current + durationSeconds * 1000;
    const pastEndMs = now - endAt;
    if (pastEndMs < 0) return;
    // In online mode, give the Durable Object 1.5s to deliver match_over before local fallback
    if (mode === 'online' && pastEndMs < 1500) return;

    const p1Score = player1ScoreRef.current;
    const p2Score = player2ScoreRef.current;
    const result: MatchWinner =
      p1Score > p2Score
        ? player1.twin
        : p2Score > p1Score
          ? (player2?.twin ?? 'draw')
          : 'draw';

    setWinner(result);
    if (result === player1.twin) {
      sound.victory();
    } else if (result !== 'draw') {
      sound.bogged();
    }
  }, [screen, isTimedMode, mode, board, winner, isCountingDown, now, durationSeconds, player1.twin, player2?.twin]);

  useEffect(() => {
    if (screen !== 'playing' || !winner || !board) return;
    metrics.endRun({
      winner,
      playerWon: mode === 'solo' ? true : winner === 'draw' ? null : winner === player1.twin,
      playerScore: player1.score,
      opponentScore: player2 ? player2.score : null,
      wordsFound: player1.words.length,
      durationSeconds: isTimedMode ? durationSeconds : elapsedSeconds,
    });
  }, [screen, winner, board, mode, player1.twin, player1.score, player1.words.length, player2, isTimedMode, durationSeconds, elapsedSeconds]);

  const handlePlayAgain = () => {
    if (mode === 'online' && wsRef.current?.readyState === WebSocket.OPEN) {
      const newBoard = generateBoard(boardSize, raceLength);
      const crabIndex = newBoard.tiles.findIndex((t) => t.special === 'crab17');
      const quantumIndex = newBoard.tiles.findIndex((t) => t.special === 'quantum');
      wsRef.current.send(
        JSON.stringify({
          type: 'rematch',
          letters: newBoard.tiles.map((t) => t.letter),
          crabIndex,
          quantumIndex,
          targetScore: newBoard.targetScore,
        })
      );
    } else {
      startLocalGame(mode === 'solo' ? 'solo' : 'ai');
    }
  };

  const handleBackToLobby = () => {
    cleanupWs();
    setScreen('lobby');
    setWinner(null);
  };

  const formatTime = (s: number) =>
    `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;

  return (
    <div className="app-shell">
      <MarketTicker />

      {/* Top Navigation / HUD */}
      <header className="top-hud">
        <div className="brand">
          <Zap size={20} className="text-emerald-400" />
          <span className="brand-title">BOGGED</span>
          <span className="brand-sub">// QUANTUM BOGGLE &amp; SURGERY RACE</span>
        </div>

        <div className="hud-actions">
          {mode === 'online' && (screen === 'waiting' || screen === 'playing') && (
            <div className="hud-pill text-xs">
              <span
                className={`inline-block w-2 h-2 rounded-full mr-1.5 ${wsState === 'connected'
                    ? 'bg-emerald-400'
                    : wsState === 'reconnecting' || wsState === 'connecting'
                      ? 'bg-amber-400 animate-pulse'
                      : 'bg-rose-400'
                  }`}
              />
              <span className="text-slate-300">
                {wsState === 'connected'
                  ? oppStatus === 'reconnecting'
                    ? 'RIVAL RECONNECTING...'
                    : 'LIVE'
                  : wsState === 'reconnecting'
                    ? 'RECONNECTING...'
                    : 'CONNECTING...'}
              </span>
            </div>
          )}
          {screen === 'playing' && board && (
            <>
              <div className="hud-pill">
                <span className="text-slate-400">
                  {isTimedMode ? 'MAX BOGGED:' : 'TARGET:'}
                </span>
                <strong className="text-emerald-400">{maxBoggedPoints} pts</strong>
              </div>
              <div
                className={`hud-pill font-mono ${isTimedMode && !isCountingDown && remainingSeconds <= 15
                    ? 'text-rose-400 border-rose-500/40'
                    : ''
                  }`}
              >
                {isTimedMode ? formatTime(remainingSeconds) : formatTime(elapsedSeconds)}
              </div>
              <button
                type="button"
                className="btn-ghost text-xs"
                onClick={handleBackToLobby}
              >
                Abort
              </button>
            </>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={() => setDarkMode((d) => !d)}
            title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {darkMode ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={toggleMute}
            title={muted ? 'Unmute Audio' : 'Mute Audio'}
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
        </div>
      </header>

      {/* LOBBY SCREEN */}
      {screen === 'lobby' && (
        <main className="lobby-container">
          <div className="lobby-card-single">
            <div className="lobby-top">
              <div>
                <h1 className="lobby-title">Bogged Boggle</h1>
                <p className="lobby-desc">
                  Race to the board&apos;s target score. More points = more surgery.
                </p>
              </div>
              <button
                type="button"
                className="quickstart-btn"
                onClick={() => {
                  setMode('ai');
                  startLocalGame('ai');
                }}
              >
                <Play size={16} />
                <span>Quickstart</span>
              </button>
            </div>

            <div className="divider" />

            {/* Compact Mode Tabs */}
            <div className="mode-tabs">
              <button
                type="button"
                className={`mode-tab ${mode === 'ai' ? 'active' : ''}`}
                onClick={() => setMode('ai')}
              >
                <Bot size={16} />
                <span>vs. AI Twin</span>
              </button>
              <button
                type="button"
                className={`mode-tab ${mode === 'solo' ? 'active' : ''}`}
                onClick={() => setMode('solo')}
              >
                <User size={16} />
                <span>Solo</span>
              </button>
              <button
                type="button"
                className={`mode-tab ${mode === 'online' ? 'active' : ''}`}
                onClick={() => setMode('online')}
              >
                <Globe size={16} />
                <span>2P Room</span>
              </button>
            </div>

            {/* Compact Options */}
            <div className="options-grid">
              <div className="config-group">
                <label className="config-label">Twin</label>
                <div className="seg-row">
                  <button
                    type="button"
                    className={`seg-btn ${myTwin === 'igor' ? 'active-gold' : ''}`}
                    onClick={() => setMyTwin('igor')}
                  >
                    Igor
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${myTwin === 'grichka' ? 'active-cyan' : ''}`}
                    onClick={() => setMyTwin('grichka')}
                  >
                    Grichka
                  </button>
                </div>
              </div>

              <div className="config-group">
                <label className="config-label">Board</label>
                <div className="seg-row">
                  <button
                    type="button"
                    className={`seg-btn ${boardSize === 4 ? 'active' : ''}`}
                    onClick={() => setBoardSize(4)}
                  >
                    4×4
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${boardSize === 5 ? 'active' : ''}`}
                    onClick={() => setBoardSize(5)}
                  >
                    5×5
                  </button>
                </div>
              </div>

              <div className="config-group">
                <label className="config-label">
                  {mode === 'solo' ? 'Target' : 'Duration'}
                </label>
                <div className="seg-row">
                  <button
                    type="button"
                    className={`seg-btn ${raceLength === 'quick' ? 'active' : ''}`}
                    onClick={() => setRaceLength('quick')}
                  >
                    {mode === 'solo' ? 'Quick' : '1:00'}
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${raceLength === 'standard' ? 'active' : ''}`}
                    onClick={() => setRaceLength('standard')}
                  >
                    {mode === 'solo' ? 'Standard' : '2:00'}
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${raceLength === 'quantum' ? 'active' : ''}`}
                    onClick={() => setRaceLength('quantum')}
                  >
                    {mode === 'solo' ? 'Long' : '3:00'}
                  </button>
                </div>
              </div>

              {mode === 'ai' && (
                <div className="config-group">
                  <label className="config-label">AI Difficulty</label>
                  <div className="seg-row">
                    <button
                      type="button"
                      className={`seg-btn ${difficulty === 'retail' ? 'active' : ''}`}
                      onClick={() => setDifficulty('retail')}
                    >
                      Retail
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${difficulty === 'quantum' ? 'active' : ''}`}
                      onClick={() => setDifficulty('quantum')}
                    >
                      Quantum
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${difficulty === 'crab17' ? 'active' : ''}`}
                      onClick={() => setDifficulty('crab17')}
                    >
                      Crab-17
                    </button>
                  </div>
                </div>
              )}
            </div>

            {mode !== 'online' ? (
              <button
                type="button"
                className="launch-btn"
                onClick={() => startLocalGame(mode)}
              >
                <Play size={16} />
                <span>Start Game</span>
              </button>
            ) : (
              <div className="online-box">
                <button
                  type="button"
                  className="launch-btn"
                  onClick={handleCreateOnlineRoom}
                >
                  <Radio size={16} />
                  <span>Create Room</span>
                </button>
                <div className="join-row">
                  <input
                    type="text"
                    className="room-input"
                    placeholder="Enter room code (e.g. BOG42)"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  />
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={handleJoinOnlineRoom}
                  >
                    Join
                  </button>
                </div>
                {wsError && (
                  <div className="err-banner">
                    <ShieldAlert size={14} />
                    <span>{wsError}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </main>
      )}

      {/* WAITING FOR OPPONENT SCREEN */}
      {screen === 'waiting' && (
        <main className="waiting-container">
          <div className="waiting-card">
            <Cpu size={36} className="text-cyan-400 mx-auto mb-3 animate-pulse" />
            <h2 className="text-xl font-bold">QUANTUM CHAMBER OPEN</h2>
            <p className="text-sm text-slate-400 mt-1">
              Share this room code with your rival twin:
            </p>
            <div className="room-code-display">{roomCode}</div>
            <p className="text-xs text-slate-500">
              Waiting for the other Bogdanoff to connect...
            </p>
            <button
              type="button"
              className="btn-secondary mt-5"
              onClick={handleBackToLobby}
            >
              Cancel
            </button>
          </div>
        </main>
      )}

      {/* PLAYING ARENA */}
      {screen === 'playing' && board && (
        <main className="arena-grid">
          {/* Left: Player 1 */}
          <PlayerCard
            player={player1}
            targetScore={maxBoggedPoints}
            isSelf
            isWinner={winner === player1.twin}
            isBogged={mode !== 'solo' && winner !== null && winner !== 'draw' && winner !== player1.twin}
            now={now}
          />

          {/* Center: Timer + Boggle Board + Lore Feed */}
          <div className="center-column">
            {isTimedMode && (() => {
              const exactRemainingMs =
                isCountingDown
                  ? durationSeconds * 1000
                  : winner
                    ? 0
                    : matchStartedAtRef.current
                      ? Math.max(0, matchStartedAtRef.current + durationSeconds * 1000 - now)
                      : remainingSeconds * 1000;
              const pctLeft = Math.max(0, Math.min(100, (exactRemainingMs / (durationSeconds * 1000)) * 100));
              const urgencyClass =
                !isCountingDown && remainingSeconds <= 15
                  ? 'timer-urgent'
                  : !isCountingDown && remainingSeconds <= 30
                    ? 'timer-warn'
                    : '';
              return (
                <div className={`timed-banner ${urgencyClass}`}>
                  <div className="timed-banner-top">
                    <span className="timed-banner-label">
                      {isCountingDown ? 'GET READY' : winner ? 'TIME UP' : 'TIME REMAINING'}
                    </span>
                    <span className="timed-banner-clock">{formatTime(remainingSeconds)}</span>
                  </div>
                  <div className="timed-bar-bg">
                    <div className="timed-bar-fill" style={{ width: `${pctLeft}%` }} />
                  </div>
                </div>
              );
            })()}
            <BoggleBoard
              tiles={board.tiles}
              size={board.size}
              disabled={winner !== null || isCountingDown}
              countdown={countdownValue}
              onSubmitWord={handleSubmitWord}
              feedback={feedback}
            />

            {/* Crab-17 & Quantum Lore Feed */}
            <div className="lore-feed-panel">
              <div className="lore-feed-header">
                <span>CRAB-17 // QUANTUM INTERCEPT LOG</span>
                <span className="text-[10px] text-slate-500">
                  Tip: CRAB-17 (2x), QTM (+3), &amp; Lore Words (+4)
                </span>
              </div>
              <div className="lore-feed-list">
                {loreFeed.map((ev) => (
                  <div key={ev.id} className={`lore-event tone-${ev.tone}`}>
                    <span className="lore-ev-title">[{ev.title}]</span>{' '}
                    <span className="lore-ev-msg">{ev.message}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right: Player 2 OR Solo Surgery Roadmap */}
          {player2 ? (
            <PlayerCard
              player={player2}
              targetScore={maxBoggedPoints}
              isOpponent
              isWinner={winner === player2.twin}
              isBogged={winner !== null && winner !== 'draw' && winner !== player2.twin}
              now={now}
            />
          ) : (
            <div className="player-card accent-grichka">
              <div className="player-card-header">
                <div>
                  <span className="player-name">Surgery Roadmap</span>
                  <div className="surgery-stage-label">
                    Solo Ascension Protocol
                  </div>
                </div>
                <span className="role-pill self">CRAB-17</span>
              </div>
              <div className="roadmap-list">
                {SURGERY_STAGES.map((st) => {
                  const unlocked =
                    player1.score / board.targetScore >= st.minProgress;
                  return (
                    <div
                      key={st.level}
                      className={`roadmap-item ${unlocked ? 'unlocked' : ''}`}
                    >
                      <div className="flex justify-between text-xs font-bold">
                        <span>
                          Stage {st.level}: {st.name}
                        </span>
                        <span className="font-mono">
                          {Math.round(st.minProgress * 100)}%
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {st.procedure}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </main>
      )}

      {/* Match Over Modal */}
      {screen === 'playing' && winner && board && (
        <MatchSummaryModal
          mode={mode}
          board={board}
          maxPoints={maxBoggedPoints}
          player1={player1}
          player2={player2}
          winner={winner}
          elapsedSeconds={isTimedMode ? durationSeconds : elapsedSeconds}
          onPlayAgain={handlePlayAgain}
          onBackToLobby={handleBackToLobby}
        />
      )}

      <footer className="byline-bar">
        <span>
          By{' '}
          <a
            href="https://www.johnmehler.io"
            target="_blank"
            rel="noopener noreferrer"
          >
            John Mehler
          </a>
        </span>
      </footer>
    </div>
  );
}
