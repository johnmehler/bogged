export type GameMode = 'solo' | 'ai' | 'online';
export type Difficulty = 'retail' | 'quantum' | 'crab17';
export type RaceLength = 'quick' | 'standard' | 'quantum';
export type BoardSize = 4 | 5;
export type TwinId = 'igor' | 'grichka';
export type MatchWinner = TwinId | 'draw';

export const RACE_DURATION_SECONDS: Record<RaceLength, number> = {
  quick: 60,
  standard: 120,
  quantum: 180,
};

export type TileSpecial = 'crab17' | 'quantum' | null;

export interface BoardTile {
  index: number;
  row: number;
  col: number;
  letter: string; // 'A'-'Z' or 'QU'
  special: TileSpecial;
}

export interface SolvedWord {
  word: string;
  basePoints: number;
  maxPossiblePoints: number;
  path: number[]; // tile indices
  isLoreWord: boolean;
}

export interface BoardData {
  size: BoardSize;
  tiles: BoardTile[];
  validWords: Map<string, SolvedWord>;
  totalAvailablePoints: number;
  targetScore: number;
  raceLength: RaceLength;
}

export interface FoundWord {
  word: string;
  points: number;
  basePoints: number;
  bonuses: string[]; // e.g., ['CRAB-17 2x', 'QUANTUM +3', 'LORE +4']
  path: number[];
  timestamp: number;
  by: TwinId;
}

export interface LoreEvent {
  id: string;
  title: string;
  message: string;
  tone: 'cyan' | 'emerald' | 'crimson' | 'gold';
  timestamp: number;
}

export interface SurgeryStage {
  level: number;
  minProgress: number; // 0.0 to 1.0
  name: string;
  subtitle: string;
  procedure: string;
}

export interface PlayerState {
  twin: TwinId;
  name: string;
  score: number;
  words: FoundWord[];
  lastSurgeAt: number;
  onPhoneUntil: number;
}
