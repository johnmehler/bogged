import { generateBoard, scoreWordOnBoard } from '../src/game/boggle';
import {
  AI_DIFFICULTY_CONFIGS,
  buildAICandidates,
  computeNextDelayMs,
  findBurstVariants,
  sampleRootCandidate,
  type AIWordCandidate,
} from '../src/game/ai';
import type { BoardSize, Difficulty, RaceLength } from '../src/game/types';

interface SimResult {
  timeToWinSec: number;
  wordsFound: number;
  pointsScored: number;
  avgWordLen: number;
  burstRatio: number;
}

function simulateMatch(
  difficulty: Difficulty,
  boardSize: BoardSize = 4,
  raceLength: RaceLength = 'standard',
  simulatedPlayerPpm = 22
): SimResult {
  const board = generateBoard(boardSize, raceLength);
  const config = AI_DIFFICULTY_CONFIGS[difficulty];
  const candidates = buildAICandidates(board);
  const used = new Set<string>();
  const burstQueue: AIWordCandidate[] = [];

  const [initMin, initMax] = config.initialDelayMs;
  let elapsedMs = initMin + Math.random() * (initMax - initMin);
  let aiScore = 0;
  let wordsFound = 0;
  let burstWords = 0;
  let totalChars = 0;

  while (aiScore < board.targetScore && elapsedMs < 300_000) {
    let candidate: AIWordCandidate | null = null;
    let fromBurst = false;

    while (burstQueue.length > 0) {
      const next = burstQueue.shift()!;
      if (!used.has(next.solved.word)) {
        candidate = next;
        fromBurst = true;
        break;
      }
    }

    if (!candidate) {
      const pool = candidates.filter((c) => !used.has(c.solved.word));
      candidate = sampleRootCandidate(pool, config);
      if (!candidate) break;

      const remaining = pool.filter((c) => c.solved.word !== candidate!.solved.word);
      const variants = findBurstVariants(candidate, remaining, config);
      burstQueue.push(...variants);
    }

    used.add(candidate.solved.word);
    const scored = scoreWordOnBoard(
      candidate.solved.word,
      candidate.solved.path,
      board.tiles
    );
    aiScore += scored.points;
    wordsFound++;
    if (fromBurst) burstWords++;
    totalChars += candidate.solved.word.length;

    if (aiScore >= board.targetScore) break;

    const isNextBurst = burstQueue.length > 0;
    const nextCandidate = isNextBurst ? burstQueue[0] : candidate;
    const playerScore = (elapsedMs / 60_000) * simulatedPlayerPpm;

    elapsedMs += computeNextDelayMs({
      isBurst: isNextBurst,
      candidate: nextCandidate ?? candidate,
      config,
      aiScore,
      playerScore,
      targetScore: board.targetScore,
    });
  }

  return {
    timeToWinSec: elapsedMs / 1000,
    wordsFound,
    pointsScored: aiScore,
    avgWordLen: wordsFound > 0 ? totalChars / wordsFound : 0,
    burstRatio: wordsFound > 0 ? burstWords / wordsFound : 0,
  };
}

const TRIALS = 40;
const difficulties: Difficulty[] = ['retail', 'quantum', 'crab17'];

console.log(`Running AI benchmark (${TRIALS} 4x4 standard boards per tier)...\n`);
console.log(
  'Tier      | Avg Time | Avg Words | Avg PPM | Avg Len | Burst %'
);
console.log(
  '----------|----------|-----------|---------|---------|--------'
);

for (const diff of difficulties) {
  let sumTime = 0;
  let sumWords = 0;
  let sumPts = 0;
  let sumLen = 0;
  let sumBurst = 0;

  for (let i = 0; i < TRIALS; i++) {
    const res = simulateMatch(diff, 4, 'standard');
    sumTime += res.timeToWinSec;
    sumWords += res.wordsFound;
    sumPts += res.pointsScored;
    sumLen += res.avgWordLen;
    sumBurst += res.burstRatio;
  }

  const avgTime = sumTime / TRIALS;
  const avgWords = sumWords / TRIALS;
  const avgPpm = (sumPts / sumTime) * 60;
  const avgLen = sumLen / TRIALS;
  const avgBurst = (sumBurst / TRIALS) * 100;

  console.log(
    `${diff.padEnd(9)} | ${avgTime.toFixed(1).padStart(6)}s  | ${avgWords
      .toFixed(1)
      .padStart(9)} | ${avgPpm.toFixed(1).padStart(7)} | ${avgLen
      .toFixed(2)
      .padStart(7)} | ${avgBurst.toFixed(0).padStart(5)}%`
  );
}
