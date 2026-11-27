import React, { useEffect, useRef, useState } from 'react';
import { RotateCw, Send, Trash2 } from 'lucide-react';
import type { BoardSize, BoardTile } from '../game/types';
import { findPathForTypedInput, isAdjacent } from '../game/boggle';
import { sound } from '../game/sound';

interface BoggleBoardProps {
  tiles: BoardTile[];
  size: BoardSize;
  disabled: boolean;
  countdown?: number;
  onSubmitWord: (word: string, path: number[]) => void;
  feedback: { text: string; type: 'ok' | 'err' | 'lore' } | null;
}

export const BoggleBoard: React.FC<BoggleBoardProps> = ({
  tiles,
  size,
  disabled,
  countdown = 0,
  onSubmitWord,
  feedback,
}) => {
  const [selectedPath, setSelectedPath] = useState<number[]>([]);
  const [typedText, setTypedText] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [rotation, setRotation] = useState(0); // 0, 90, 180, 270
  const gridRef = useRef<HTMLDivElement>(null);
  const dragMovedRef = useRef(false);

  const activeWord = selectedPath.map((idx) => tiles[idx]?.letter ?? '').join('');

  const clearSelection = () => {
    setSelectedPath([]);
    setTypedText('');
    setIsDragging(false);
  };

  const submitCurrent = () => {
    if (disabled || selectedPath.length === 0) return;
    const word = selectedPath.map((idx) => tiles[idx].letter).join('');
    onSubmitWord(word, selectedPath);
    clearSelection();
  };

  // Keyboard typing support: type letters directly to trace a path on the board!
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (disabled) return;
      if (
        document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement
      ) {
        return;
      }

      if (e.key === 'Enter') {
        e.preventDefault();
        if (selectedPath.length > 0) {
          const word = selectedPath.map((idx) => tiles[idx].letter).join('');
          onSubmitWord(word, selectedPath);
          setSelectedPath([]);
          setTypedText('');
        }
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        clearSelection();
        return;
      }

      if (e.key === 'Backspace') {
        e.preventDefault();
        const nextTyped = typedText.slice(0, -1);
        setTypedText(nextTyped);
        if (!nextTyped) {
          setSelectedPath([]);
        } else {
          const path = findPathForTypedInput(nextTyped, tiles, size);
          if (path) setSelectedPath(path);
        }
        return;
      }

      if (/^[a-zA-Z]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const ch = e.key.toUpperCase();
        let nextTyped = typedText + ch;
        let path = findPathForTypedInput(nextTyped, tiles, size);

        // If user typed 'Q' (matching a 'QU' tile) and then typed a non-'U' letter,
        // automatically include the 'U' from the 'QU' tile so both Q-U-I-T and Q-I-T work.
        if (!path && typedText.endsWith('Q') && ch !== 'U') {
          const withU = typedText + 'U' + ch;
          const pathWithU = findPathForTypedInput(withU, tiles, size);
          if (pathWithU) {
            nextTyped = withU;
            path = pathWithU;
          }
        }

        if (path) {
          setTypedText(nextTyped);
          setSelectedPath(path);
          sound.tileSelect(path.length);
        } else {
          // Visual shake/error sound if letter cannot continue any path
          sound.wordRejected();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [disabled, typedText, selectedPath, tiles, size, onSubmitWord]);

  // Global mouseup/pointerup to end drag (only auto-submit if user actually dragged across tiles)
  useEffect(() => {
    const handleUp = () => {
      if (isDragging) {
        const wasSwipeDrag = dragMovedRef.current;
        dragMovedRef.current = false;
        setIsDragging(false);
        if (wasSwipeDrag) {
          const word = selectedPath.map((idx) => tiles[idx].letter).join('');
          if (word.length >= 4) {
            onSubmitWord(word, selectedPath);
            setSelectedPath([]);
            setTypedText('');
          }
        }
      }
    };
    const handleCancel = () => {
      dragMovedRef.current = false;
      setIsDragging(false);
    };
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleCancel);
    return () => {
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleCancel);
    };
  }, [isDragging, selectedPath, tiles, onSubmitWord]);

  const handleTilePointerDown = (idx: number) => {
    if (disabled) return;
    setTypedText('');
    dragMovedRef.current = false;

    // Clicking the last tile submits the word if >= 4 letters
    if (
      activeWord.length >= 4 &&
      selectedPath[selectedPath.length - 1] === idx
    ) {
      submitCurrent();
      return;
    }

    // Clicking an already-selected tile (second to last) steps back
    if (
      selectedPath.length >= 2 &&
      selectedPath[selectedPath.length - 2] === idx
    ) {
      setSelectedPath((prev) => prev.slice(0, -1));
      return;
    }

    // Clicking an adjacent tile extends the path
    if (
      selectedPath.length > 0 &&
      !selectedPath.includes(idx) &&
      isAdjacent(selectedPath[selectedPath.length - 1], idx, size)
    ) {
      const next = [...selectedPath, idx];
      setSelectedPath(next);
      sound.tileSelect(next.length);
      setIsDragging(true);
      return;
    }

    // Otherwise start a fresh selection & drag
    setSelectedPath([idx]);
    sound.tileSelect(1);
    setIsDragging(true);
  };

  const handleTilePointerEnter = (idx: number) => {
    if (disabled || !isDragging) return;
    if (selectedPath.length === 0) return;

    // Backtrack if dragging back onto second-to-last tile
    if (
      selectedPath.length >= 2 &&
      selectedPath[selectedPath.length - 2] === idx
    ) {
      dragMovedRef.current = true;
      setSelectedPath((prev) => prev.slice(0, -1));
      return;
    }

    if (selectedPath.includes(idx)) return;

    const last = selectedPath[selectedPath.length - 1];
    if (isAdjacent(last, idx, size)) {
      dragMovedRef.current = true;
      const next = [...selectedPath, idx];
      setSelectedPath(next);
      sound.tileSelect(next.length);
    }
  };

  // Compute SVG center coordinates for the path line (in 0..100% viewBox)
  const getTileCenter = (idx: number) => {
    const r = Math.floor(idx / size);
    const c = idx % size;
    const step = 100 / size;
    return {
      x: c * step + step / 2,
      y: r * step + step / 2,
    };
  };

  const pathPoints = selectedPath
    .map((idx) => {
      const { x, y } = getTileCenter(idx);
      return `${x},${y}`;
    })
    .join(' ');

  return (
    <div className="boggle-panel">
      {/* Word Preview & Feedback Bar */}
      <div className="word-preview-bar">
        <div className="word-preview-text">
          {activeWord ? (
            <span className="tracking-widest font-bold text-emerald-300">
              {activeWord}
            </span>
          ) : feedback ? (
            <span
              className={
                feedback.type === 'ok'
                  ? 'text-emerald-400'
                  : feedback.type === 'lore'
                    ? 'text-amber-300'
                    : 'text-rose-400'
              }
            >
              {feedback.text}
            </span>
          ) : (
            <span className="text-slate-500 text-sm">
              Drag, click, or type letters...
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            title="Rotate Board 90°"
          >
            <RotateCw size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={clearSelection}
            disabled={selectedPath.length === 0}
            title="Clear (Esc)"
          >
            <Trash2 size={15} />
          </button>
          <button
            type="button"
            className="submit-word-btn"
            onClick={submitCurrent}
            disabled={disabled || activeWord.length < 4}
            title="Submit Word (Enter)"
          >
            <Send size={14} />
            <span>SUBMIT</span>
          </button>
        </div>
      </div>

      {/* Interactive Grid (wrapped so countdown stays upright even if board is rotated) */}
      <div className="boggle-grid-wrap">
        {countdown > 0 && (
          <div className="board-countdown-overlay" aria-live="polite">
            <div key={countdown} className="board-countdown-badge">
              <span className="board-countdown-label">SCAN BOARD — STARTING IN</span>
              <span className="board-countdown-num">{countdown}</span>
            </div>
          </div>
        )}
        <div
          ref={gridRef}
          className={`boggle-grid-shell size-${size}`}
          style={{ transform: `rotate(${rotation}deg)` }}
        >
        {/* SVG Path Connector Overlay */}
        {selectedPath.length > 1 && (
          <svg
            className="boggle-path-svg"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            <polyline
              points={pathPoints}
              fill="none"
              stroke="#10b981"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0.75"
            />
          </svg>
        )}

        <div
          className="boggle-grid"
          style={{
            gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))`,
          }}
        >
          {tiles.map((tile) => {
            const orderIdx = selectedPath.indexOf(tile.index);
            const isSelected = orderIdx !== -1;
            const isLast =
              selectedPath.length > 0 &&
              selectedPath[selectedPath.length - 1] === tile.index;

            return (
              <button
                key={tile.index}
                type="button"
                disabled={disabled}
                onPointerDown={() => handleTilePointerDown(tile.index)}
                onPointerEnter={() => handleTilePointerEnter(tile.index)}
                style={{ transform: `rotate(-${rotation}deg)` }}
                className={`boggle-tile ${isSelected ? 'selected' : ''} ${isLast ? 'last-selected' : ''
                  } ${tile.special === 'crab17' ? 'tile-crab17' : ''} ${tile.special === 'quantum' ? 'tile-quantum' : ''
                  }`}
              >
                <span className="tile-letter">{tile.letter}</span>
                {tile.special === 'crab17' && (
                  <span className="tile-badge crab">CRAB-17 2x</span>
                )}
                {tile.special === 'quantum' && (
                  <span className="tile-badge quantum">QTM +3</span>
                )}
                {isSelected && (
                  <span className="tile-order">{orderIdx + 1}</span>
                )}
              </button>
            );
          })}
        </div>
        </div>
      </div>
    </div>
  );
};
