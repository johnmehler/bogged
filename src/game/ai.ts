import wordFreqList from './wordFreq.json';
import type { BoardData, BoardSize, Difficulty, SolvedWord } from './types';
import { LORE_BONUS_WORDS } from './lore';

export interface AIWordCandidate {
  solved: SolvedWord;
  frequency: number;
  friction: number;
}

export interface AIDifficultyConfig {
  /** Exponent alpha in P(find) proportional to freq^alpha */
  alpha: number;
  /** Penalty multiplier for geometric path friction in discovery weight */
  frictionWeightPenalty: number;
  /** Visual search delay range in ms between unrelated root words */
  searchDelayMs: [number, number];
  /** Typing/swiping delay range in ms between burst variants */
  burstDelayMs: [number, number];
  /** Maximum morphological variants queued per root word */
  maxBurstSize: number;
  /** Whether dynamic rubber-banding is active for this tier */
  rubberBanding: boolean;
  /** Max fractional slowdown when AI leads, and speedup when AI trails */
  rubberBandSlowMax: number;
  rubberBandFastMax: number;
  /** Initial grace period (ms) before the AI spots its first word */
  initialDelayMs: [number, number];
}

export const AI_DIFFICULTY_CONFIGS: Record<Difficulty, AIDifficultyConfig> = {
  retail: {
    alpha: 1.45,
    frictionWeightPenalty: 0.45,
    searchDelayMs: [6500, 12000],
    burstDelayMs: [1000, 1500],
    maxBurstSize: 2,
    rubberBanding: true,
    rubberBandSlowMax: 0.35,
    rubberBandFastMax: 0.2,
    initialDelayMs: [3500, 5500],
  },
  quantum: {
    alpha: 0.85,
    frictionWeightPenalty: 0.28,
    searchDelayMs: [4500, 9000],
    burstDelayMs: [850, 1350],
    maxBurstSize: 3,
    rubberBanding: true,
    rubberBandSlowMax: 0.2,
    rubberBandFastMax: 0.15,
    initialDelayMs: [2500, 4200],
  },
  crab17: {
    alpha: 0.42,
    frictionWeightPenalty: 0.12,
    searchDelayMs: [3400, 6800],
    burstDelayMs: [800, 1150],
    maxBurstSize: 4,
    rubberBanding: false,
    rubberBandSlowMax: 0,
    rubberBandFastMax: 0,
    initialDelayMs: [1800, 3000],
  },
};

let cachedFreqMap: Map<string, number> | null = null;

/**
 * Returns a Zipf-smoothed relative frequency in (0, 1] for any uppercase word.
 * Top 15,000 common English words come from wordFreq.json; rarer TWL06 words
 * receive a small tail frequency.
 */
export function getWordFrequency(word: string): number {
  if (!cachedFreqMap) {
    cachedFreqMap = new Map<string, number>();
    for (let i = 0; i < wordFreqList.length; i++) {
      // Smoothed Zipf distribution: 1 / (rank + 10)
      cachedFreqMap.set(wordFreqList[i], 1 / (i + 10));
    }
  }

  const upper = word.toUpperCase();
  const known = cachedFreqMap.get(upper);
  if (known !== undefined) return known;

  if (LORE_BONUS_WORDS.has(upper)) {
    return 1 / 4500;
  }

  // Tail frequency for obscure dictionary words
  return 1 / 30000;
}

function segmentsCross(
  r1: number,
  c1: number,
  r2: number,
  c2: number,
  r3: number,
  c3: number,
  r4: number,
  c4: number
): boolean {
  // On a grid, adjacent-tile segments only cross if they form the two
  // diagonals of the exact same 1x1 cell.
  const isDiag1 = Math.abs(r2 - r1) === 1 && Math.abs(c2 - c1) === 1;
  const isDiag2 = Math.abs(r4 - r3) === 1 && Math.abs(c4 - c3) === 1;
  if (!isDiag1 || !isDiag2) return false;

  const minR1 = Math.min(r1, r2);
  const minC1 = Math.min(c1, c2);
  const minR2 = Math.min(r3, r4);
  const minC2 = Math.min(c3, c4);
  if (minR1 !== minR2 || minC1 !== minC2) return false;

  // Same 1x1 cell: they cross if their endpoints are distinct
  return !(
    (r1 === r3 && c1 === c3 && r2 === r4 && c2 === c4) ||
    (r1 === r4 && c1 === c4 && r2 === r3 && c2 === c3)
  );
}

/**
 * Computes a visual friction score for a word's path on the board.
 * Straight orthogonal lines have near-zero friction; diagonal steps,
 * sharp reversals, and self-crossing diagonals add friction.
 */
export function computePathFriction(path: number[], size: BoardSize): number {
  if (path.length < 2) return 0;

  let friction = 0;
  const coords = path.map((idx) => ({
    r: Math.floor(idx / size),
    c: idx % size,
  }));

  let prevDr = 0;
  let prevDc = 0;

  for (let i = 1; i < coords.length; i++) {
    const dr = coords[i].r - coords[i - 1].r;
    const dc = coords[i].c - coords[i - 1].c;

    // Diagonal movement costs more visual tracking than orthogonal
    if (dr !== 0 && dc !== 0) {
      friction += 0.35;
    }

    if (i >= 2) {
      const lenPrev = Math.hypot(prevDr, prevDc);
      const lenCurr = Math.hypot(dr, dc);
      const cosTheta = (prevDr * dr + prevDc * dc) / (lenPrev * lenCurr);

      if (cosTheta > 0.9) {
        // Straight line
        friction += 0;
      } else if (cosTheta > 0.4) {
        // Gentle 45-degree turn
        friction += 0.25;
      } else if (cosTheta > -0.2) {
        // 90-degree turn
        friction += 0.6;
      } else {
        // Sharp 135-180 degree reversal
        friction += 1.4;
      }
    }

    // Check for crossing any earlier segment
    for (let j = 1; j < i - 1; j++) {
      if (
        segmentsCross(
          coords[j - 1].r,
          coords[j - 1].c,
          coords[j].r,
          coords[j].c,
          coords[i - 1].r,
          coords[i - 1].c,
          coords[i].r,
          coords[i].c
        )
      ) {
        friction += 1.8;
      }
    }

    prevDr = dr;
    prevDc = dc;
  }

  return Number(friction.toFixed(2));
}

export function buildAICandidates(board: BoardData): AIWordCandidate[] {
  const candidates: AIWordCandidate[] = [];
  for (const solved of board.validWords.values()) {
    candidates.push({
      solved,
      frequency: getWordFrequency(solved.word),
      friction: computePathFriction(solved.path, board.size),
    });
  }
  return candidates;
}

/**
 * Samples a root word using P(find) proportional to freq^alpha,
 * penalized by geometric path friction.
 */
export function sampleRootCandidate(
  pool: AIWordCandidate[],
  config: AIDifficultyConfig,
  rng: () => number = Math.random
): AIWordCandidate | null {
  if (pool.length === 0) return null;

  const weights = new Float64Array(pool.length);
  let totalWeight = 0;

  for (let i = 0; i < pool.length; i++) {
    const c = pool[i];
    const freqTerm = Math.pow(c.frequency, config.alpha);
    const frictionDivisor = 1 + c.friction * config.frictionWeightPenalty;
    const w = freqTerm / frictionDivisor;
    weights[i] = w;
    totalWeight += w;
  }

  if (totalWeight <= 0) {
    return pool[Math.floor(rng() * pool.length)];
  }

  let threshold = rng() * totalWeight;
  for (let i = 0; i < pool.length; i++) {
    threshold -= weights[i];
    if (threshold <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

function isMorphologicalVariant(root: string, candidate: string): boolean {
  if (root === candidate) return false;

  // Direct containment (e.g. RATE -> RATES, RATED, CRATE, GRATE)
  if (candidate.includes(root) || root.includes(candidate)) {
    return Math.abs(candidate.length - root.length) <= 3;
  }

  // Shared 4+ letter stem (e.g. MAKE -> MAKER, CARE -> CARED)
  const minLen = Math.min(root.length, candidate.length);
  if (minLen >= 4) {
    let shared = 0;
    while (shared < minLen && root[shared] === candidate[shared]) {
      shared++;
    }
    if (shared >= Math.max(4, minLen - 1)) {
      return Math.abs(candidate.length - root.length) <= 2;
    }
  }

  return false;
}

/**
 * Finds morphological variants of a spotted root word to queue in a burst.
 */
export function findBurstVariants(
  root: AIWordCandidate,
  pool: AIWordCandidate[],
  config: AIDifficultyConfig,
  rng: () => number = Math.random
): AIWordCandidate[] {
  if (config.maxBurstSize <= 0) return [];

  const variants = pool.filter(
    (c) => c.solved.word !== root.solved.word && isMorphologicalVariant(root.solved.word, c.solved.word)
  );

  if (variants.length === 0) return [];

  // Prefer higher-frequency, lower-friction variants
  variants.sort((a, b) => {
    const scoreA = Math.pow(a.frequency, config.alpha) / (1 + a.friction * 0.25);
    const scoreB = Math.pow(b.frequency, config.alpha) / (1 + b.friction * 0.25);
    return scoreB - scoreA;
  });

  // Randomize burst count up to maxBurstSize so clusters feel natural
  const targetCount = Math.min(
    variants.length,
    1 + Math.floor(rng() * config.maxBurstSize)
  );
  return variants.slice(0, targetCount);
}

/**
 * Computes the next delay in ms for either a burst variant or a visual search,
 * factoring in path friction and optional dynamic rubber-banding.
 */
export function computeNextDelayMs(params: {
  isBurst: boolean;
  candidate: AIWordCandidate;
  config: AIDifficultyConfig;
  aiScore: number;
  playerScore: number;
  targetScore: number;
  rng?: () => number;
}): number {
  const {
    isBurst,
    candidate,
    config,
    aiScore,
    playerScore,
    targetScore,
    rng = Math.random,
  } = params;

  if (isBurst) {
    const [minB, maxB] = config.burstDelayMs;
    const base = minB + rng() * (maxB - minB);
    // Slight extra swipe time for longer/high-friction paths
    const pathAdjust = Math.min(350, candidate.friction * 60);
    return Math.round(base + pathAdjust);
  }

  const [minS, maxS] = config.searchDelayMs;
  let delay = minS + rng() * (maxS - minS);

  // Harder-to-spot paths take a bit more attention time
  delay += Math.min(1800, candidate.friction * 240);

  if (config.rubberBanding && targetScore > 0) {
    const leadRatio = Math.max(-1, Math.min(1, (aiScore - playerScore) / targetScore));
    if (leadRatio > 0) {
      delay *= 1 + leadRatio * config.rubberBandSlowMax;
    } else if (leadRatio < 0) {
      delay *= 1 + leadRatio * config.rubberBandFastMax;
    }
  }

  return Math.round(Math.max(2200, delay));
}
