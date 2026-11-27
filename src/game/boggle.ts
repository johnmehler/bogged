import words from './twl06.json';
import type {
  BoardData,
  BoardSize,
  BoardTile,
  RaceLength,
  SolvedWord,
  TileSpecial,
} from './types';
import { LORE_BONUS_WORDS } from './lore';

// Classic 4x4 Boggle dice
const DICE_4X4 = [
  'AAEEGN', 'ABBJOO', 'ACHOPS', 'AFFKPS',
  'AOOTTW', 'CIMOTU', 'DEILRX', 'DELRVY',
  'DISTTY', 'EEGHNW', 'EEINSU', 'EHRTVW',
  'EIOSST', 'ELRTTY', 'HIMNUQ', 'HLNNRZ',
];

// 5x5 Big Boggle dice
const DICE_5X5 = [
  'AAAFRS', 'AAEEEE', 'AAFIRS', 'ADENNN', 'AEEEEM',
  'AEEGMU', 'AEGMNN', 'AFIRSY', 'BJKQXZ', 'CCNSTW',
  'CEIILT', 'CEILPT', 'CEIPST', 'DDLNOR', 'DHHLOR',
  'DHHNOT', 'DHLNOR', 'EIIITT', 'EMOTTT', 'ENSSSU',
  'FIPRSY', 'GORRVW', 'HIPRRY', 'NOOTUW', 'OOOTTU',
];

interface TrieNode {
  children: Record<string, TrieNode>;
  isWord: boolean;
}

let cachedTrie: TrieNode | null = null;
let cachedWordSet: Set<string> | null = null;

export function getDictionary(): { trie: TrieNode; wordSet: Set<string> } {
  if (cachedTrie && cachedWordSet) {
    return { trie: cachedTrie, wordSet: cachedWordSet };
  }

  const root: TrieNode = { children: Object.create(null), isWord: false };
  const wordSet = new Set<string>();

  for (let i = 0; i < words.length; i++) {
    const raw = words[i];
    if (raw.length < 4 || raw.length > 16) continue;
    // Only pure lowercase a-z words
    let valid = true;
    for (let j = 0; j < raw.length; j++) {
      const code = raw.charCodeAt(j);
      if (code < 97 || code > 122) {
        valid = false;
        break;
      }
    }
    if (!valid) continue;

    const upper = raw.toUpperCase();
    wordSet.add(upper);

    let node = root;
    for (let j = 0; j < upper.length; j++) {
      const ch = upper[j];
      let next = node.children[ch];
      if (!next) {
        next = { children: Object.create(null), isWord: false };
        node.children[ch] = next;
      }
      node = next;
    }
    node.isWord = true;
  }

  // Ensure key Bogged lore words are always recognized even if not in standard dictionary
  for (const loreWord of LORE_BONUS_WORDS) {
      if (loreWord.length >= 4 && !wordSet.has(loreWord)) {
        wordSet.add(loreWord);
        let node = root;
        for (let j = 0; j < loreWord.length; j++) {
          const ch = loreWord[j];
          let next = node.children[ch];
          if (!next) {
            next = { children: Object.create(null), isWord: false };
            node.children[ch] = next;
          }
          node = next;
        }
        node.isWord = true;
      }
    }

    cachedTrie = root;
    cachedWordSet = wordSet;
    return { trie: root, wordSet };
  }

  export function getBaseWordPoints(word: string): number {
    const len = word.length;
    if (len < 4) return 0;
    if (len === 4) return 1;
    if (len === 5) return 2;
    if (len === 6) return 3;
    if (len === 7) return 5;
    return 11;
  }

  export function scoreWordOnBoard(
    word: string,
    path: number[],
    tiles: BoardTile[]
  ): { points: number; basePoints: number; bonuses: string[]; isLoreWord: boolean } {
    const basePoints = getBaseWordPoints(word);
    let points = basePoints;
    const bonuses: string[] = [];

    let hasCrab = false;
    let hasQuantum = false;

    for (const idx of path) {
      const special = tiles[idx]?.special;
      if (special === 'crab17') hasCrab = true;
      if (special === 'quantum') hasQuantum = true;
    }

    if (hasCrab) {
      points *= 2;
      bonuses.push('CRAB-17 2x');
    }
    if (hasQuantum) {
      points += 3;
      bonuses.push('QUANTUM +3');
    }

    const isLoreWord = LORE_BONUS_WORDS.has(word);
    if (isLoreWord) {
      points += 4;
      bonuses.push('LORE +4');
    }

    return { points, basePoints, bonuses, isLoreWord };
  }

  function shuffle<T>(arr: T[]): T[] {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  export function solveBoard(tiles: BoardTile[], size: BoardSize): Map<string, SolvedWord> {
    const { trie } = getDictionary();
    const found = new Map<string, SolvedWord>();
    const visited = new Uint8Array(tiles.length);

    const dfs = (
      idx: number,
      node: TrieNode,
      currentWord: string,
      path: number[]
    ) => {
      const tile = tiles[idx];
      const letters = tile.letter; // e.g. 'A' or 'QU'

      let currNode: TrieNode | undefined = node;
      for (let k = 0; k < letters.length; k++) {
        currNode = currNode.children[letters[k]];
        if (!currNode) return;
      }

      const nextWord = currentWord + letters;
      path.push(idx);
      visited[idx] = 1;

        if (currNode.isWord && nextWord.length >= 4) {
          const { points, basePoints, isLoreWord } = scoreWordOnBoard(nextWord, path, tiles);
          const existing = found.get(nextWord);
          if (!existing || points > existing.maxPossiblePoints) {
            found.set(nextWord, {
              word: nextWord,
              basePoints,
              maxPossiblePoints: points,
              path: [...path],
              isLoreWord,
            });
          }
        }

        const r = tile.row;
        const c = tile.col;
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const nr = r + dr;
            const nc = c + dc;
            if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
              const nIdx = nr * size + nc;
              if (!visited[nIdx]) {
                dfs(nIdx, currNode, nextWord, path);
              }
            }
          }
        }

        visited[idx] = 0;
        path.pop();
      };

      for (let i = 0; i < tiles.length; i++) {
        dfs(i, trie, '', []);
      }

      return found;
    }

    export function calculateTargetScore(
      totalAvailablePoints: number,
      raceLength: RaceLength
    ): number {
      const ratio =
        raceLength === 'quick' ? 0.18 : raceLength === 'standard' ? 0.32 : 0.48;
      const minFloor =
      raceLength === 'quick' ? 14 : raceLength === 'standard' ? 24 : 38;
      const raw = Math.round(totalAvailablePoints * ratio);
      return Math.max(minFloor, Math.min(raw, Math.max(minFloor, totalAvailablePoints - 5)));
    }

    export function createTilesFromLetters(
      letters: string[],
      size: BoardSize,
      crabIndex: number,
      quantumIndex: number
    ): BoardTile[] {
      return letters.map((letter, index) => {
        let special: TileSpecial = null;
        if (index === crabIndex) special = 'crab17';
        else if (index === quantumIndex) special = 'quantum';

        return {
          index,
          row: Math.floor(index / size),
          col: index % size,
          letter,
          special,
        };
      });
    }

    export function generateBoard(size: BoardSize = 4, raceLength: RaceLength = 'standard'): BoardData {
      const dice = size === 4 ? DICE_4X4 : DICE_5X5;

      for (let attempt = 0; attempt < 15; attempt++) {
        const rolledDice = shuffle(dice);
        const letters = rolledDice.map((die) => {
          const ch = die[Math.floor(Math.random() * die.length)];
          return ch === 'Q' ? 'QU' : ch;
        });

        const totalTiles = size * size;
        const crabIndex = Math.floor(Math.random() * totalTiles);
        let quantumIndex = Math.floor(Math.random() * totalTiles);
        while (quantumIndex === crabIndex) {
          quantumIndex = Math.floor(Math.random() * totalTiles);
        }

        const tiles = createTilesFromLetters(letters, size, crabIndex, quantumIndex);
        const validWords = solveBoard(tiles, size);

        let totalAvailablePoints = 0;
        validWords.forEach((w) => {
          totalAvailablePoints += w.basePoints;
        });

        // Ensure the board is rich enough to be fun
          if (totalAvailablePoints >= (size === 4 ? 30 : 65) || attempt === 14) {
            const targetScore = calculateTargetScore(totalAvailablePoints, raceLength);
            return {
              size,
              tiles,
              validWords,
              totalAvailablePoints,
              targetScore,
              raceLength,
            };
          }
        }

        // Unreachable fallback
        throw new Error('Failed to generate board');
      }

      export function buildBoardFromPayload(
        letters: string[],
        size: BoardSize,
        crabIndex: number,
        quantumIndex: number,
        raceLength: RaceLength
      ): BoardData {
        const tiles = createTilesFromLetters(letters, size, crabIndex, quantumIndex);
        const validWords = solveBoard(tiles, size);
        let totalAvailablePoints = 0;
        validWords.forEach((w) => {
          totalAvailablePoints += w.basePoints;
        });
        const targetScore = calculateTargetScore(totalAvailablePoints, raceLength);
        return {
          size,
          tiles,
          validWords,
          totalAvailablePoints,
          targetScore,
          raceLength,
        };
      }

      export function isAdjacent(a: number, b: number, size: BoardSize): boolean {
        if (a === b) return false;
        const r1 = Math.floor(a / size);
        const c1 = a % size;
        const r2 = Math.floor(b / size);
        const c2 = b % size;
        return Math.abs(r1 - r2) <= 1 && Math.abs(c1 - c2) <= 1;
      }

      /**
       * Finds a valid board path for a typed string (e.g. from keyboard input).
       * Handles 'QU' tiles seamlessly.
       */
      export function findPathForTypedInput(
        input: string,
        tiles: BoardTile[],
        size: BoardSize
      ): number[] | null {
        const target = input.toUpperCase().trim();
        if (!target) return null;

        const visited = new Uint8Array(tiles.length);

        const dfs = (idx: number, pos: number, path: number[]): number[] | null => {
          const letter = tiles[idx].letter;
          let nextPos: number;

          if (target.startsWith(letter, pos)) {
            nextPos = pos + letter.length;
          } else if (
            target.length - pos < letter.length &&
            letter.startsWith(target.slice(pos))
          ) {
            // Partial match at end of typed input (e.g. user typed 'Q' for a 'QU' tile)
            nextPos = target.length;
          } else {
            return null;
          }

          path.push(idx);
          if (nextPos === target.length) {
            return [...path];
          }

          visited[idx] = 1;
          const r = tiles[idx].row;
          const c = tiles[idx].col;

          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              if (dr === 0 && dc === 0) continue;
              const nr = r + dr;
              const nc = c + dc;
              if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
                const nIdx = nr * size + nc;
                if (!visited[nIdx]) {
                  const res = dfs(nIdx, nextPos, path);
                  if (res) return res;
                }
              }
            }
          }

          visited[idx] = 0;
          path.pop();
          return null;
        };

        for (let i = 0; i < tiles.length; i++) {
          const res = dfs(i, 0, []);
          if (res) return res;
        }
        return null;
      }
