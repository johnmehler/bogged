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
import type {
  BoardData,
  BoardSize,
  Difficulty,
  FoundWord,
  GameMode,
  LoreEvent,
  PlayerState,
  RaceLength,
  TwinId,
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

const WS_URL = 'ws://localhost:8081';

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

  // Online room state
  const [joinCode, setJoinCode] = useState('');
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [wsError, setWsError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  // Active game state
  const [board, setBoard] = useState<BoardData | null>(null);
  const [player1, setPlayer1] = useState<PlayerState>(createInitialPlayer('igor'));
  const [player2, setPlayer2] = useState<PlayerState | null>(null);
  const [winner, setWinner] = useState<TwinId | null>(null);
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

  // Ticker for animations & elapsed timer
  useEffect(() => {
    if (screen !== 'playing') return;
    const animTimer = window.setInterval(() => setNow(Date.now()), 250);
    const secTimer = window.setInterval(() => {
      setElapsedSeconds((s) => (winner ? s : s + 1));
    }, 1000);
    return () => {
      clearInterval(animTimer);
      clearInterval(secTimer);
    };
  }, [screen, winner]);

  const toggleMute = () => {
    sound.muted = !muted;
    setMuted(!muted);
  };

  const cleanupWs = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setRoomCode(null);
  }, []);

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
    },
    [boardSize, raceLength, myTwin, cleanupWs]
  );

  // Online Room Creation
  const handleCreateOnlineRoom = () => {
    setWsError(null);
    cleanupWs();

    const newBoard = generateBoard(boardSize, raceLength);
    const crabIndex = newBoard.tiles.findIndex((t) => t.special === 'crab17');
    const quantumIndex = newBoard.tiles.findIndex((t) => t.special === 'quantum');

    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'create_room',
          twin: myTwin,
          size: newBoard.size,
          raceLength,
          letters: newBoard.tiles.map((t) => t.letter),
          crabIndex,
          quantumIndex,
          targetScore: newBoard.targetScore,
        })
      );
    };

    ws.onerror = () => {
      setWsError('Could not connect to Quantum Relay (ws://localhost:8081).');
    };

    ws.onmessage = (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.type === 'room_created') {
        setBoard(newBoard);
        setRoomCode(msg.roomId);
        setPlayer1(createInitialPlayer(myTwin));
        const oppTwin: TwinId = myTwin === 'igor' ? 'grichka' : 'igor';
        setPlayer2(createInitialPlayer(oppTwin));
        setWinner(null);
        setElapsedSeconds(0);
        setScreen('waiting');
      } else if (msg.type === 'opponent_joined') {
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
        setElapsedSeconds(0);
      } else if (msg.type === 'opponent_left') {
        pushLore('CONNECTION LOST', 'Your rival twin disconnected.', 'crimson');
      }
    };
  };

  const handleJoinOnlineRoom = () => {
    const code = joinCode.trim().toUpperCase();
    if (!code) {
      setWsError('Enter a room code first.');
      return;
    }
    setWsError(null);
    cleanupWs();

    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'join_room', roomId: code }));
    };

    ws.onerror = () => {
      setWsError('Could not connect to Quantum Relay (ws://localhost:8081).');
    };

    ws.onmessage = (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.type === 'error') {
        setWsError(msg.message);
        cleanupWs();
      } else if (msg.type === 'room_joined') {
        const assignedTwin: TwinId = msg.twin;
        const oppTwin: TwinId = assignedTwin === 'igor' ? 'grichka' : 'igor';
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
        setElapsedSeconds(0);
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
        setElapsedSeconds(0);
      } else if (msg.type === 'opponent_left') {
        pushLore('CONNECTION LOST', 'Your rival twin disconnected.', 'crimson');
      }
    };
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

  useEffect(() => {
    if (screen !== 'playing' || mode !== 'ai' || !board || winner) return;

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

          if (nextAiScore >= board.targetScore) {
            setWinner(prev.twin);
            sound.bogged();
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

        if (nextAiScore < board.targetScore) {
          const nextCandidate = isNextBurst ? burstQueue[0] : candidate;
          const nextDelay = computeNextDelayMs({
            isBurst: isNextBurst,
            candidate: nextCandidate ?? candidate,
            config,
            aiScore: nextAiScore,
            playerScore: player1ScoreRef.current,
            targetScore: board.targetScore,
          });
          scheduleStep(nextDelay);
        }
      }, delayMs);
    };

    const [initMin, initMax] = config.initialDelayMs;
    const initialDelay = Math.round(initMin + Math.random() * (initMax - initMin));
    scheduleStep(initialDelay);

    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    };
  }, [screen, mode, board, winner, difficulty, aiCandidates, pushLore]);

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

        const t = Date.now();
        const prevStage = getSurgeryStage(player1.score / board.targetScore);
        const nextScore = player1.score + points;
        const nextStage = getSurgeryStage(nextScore / board.targetScore);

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

        // Send over WebSocket if online
        if (mode === 'online' && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'submit_word',
              word,
              points,
              bonuses,
            })
          );
        }

        if (nextScore >= board.targetScore) {
          setWinner(player1.twin);
          sound.victory();
        }
      },
      [board, winner, player1, mode, pushLore]
  );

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
          {screen === 'playing' && board && (
            <>
              <div className="hud-pill">
                <span className="text-slate-400">TARGET:</span>
                <strong className="text-emerald-400">{board.targetScore} pts</strong>
                <span className="text-slate-500 text-xs">
                  ({board.totalAvailablePoints} avail)
                </span>
              </div>
              <div className="hud-pill font-mono">{formatTime(elapsedSeconds)}</div>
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
                <label className="config-label">Target</label>
                <div className="seg-row">
                  <button
                    type="button"
                    className={`seg-btn ${raceLength === 'quick' ? 'active' : ''}`}
                    onClick={() => setRaceLength('quick')}
                  >
                    Quick
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${raceLength === 'standard' ? 'active' : ''}`}
                    onClick={() => setRaceLength('standard')}
                  >
                    Standard
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${raceLength === 'quantum' ? 'active' : ''}`}
                    onClick={() => setRaceLength('quantum')}
                  >
                    Long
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
              Waiting for the other Bogdanoff to connect on {WS_URL}...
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
            targetScore={board.targetScore}
            isSelf
            isWinner={winner === player1.twin}
            isBogged={mode !== 'solo' && winner !== null && winner !== player1.twin}
            now={now}
          />

          {/* Center: Boggle Board + Lore Feed */}
          <div className="center-column">
            <BoggleBoard
              tiles={board.tiles}
              size={board.size}
              disabled={winner !== null}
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
              targetScore={board.targetScore}
              isOpponent
              isWinner={winner === player2.twin}
              isBogged={winner !== null && winner !== player2.twin}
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
          player1={player1}
          player2={player2}
          winner={winner}
          elapsedSeconds={elapsedSeconds}
          onPlayAgain={handlePlayAgain}
          onBackToLobby={handleBackToLobby}
        />
      )}
    </div>
  );
}
