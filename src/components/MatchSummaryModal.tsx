import React from 'react';
import { Award, RefreshCw, Skull, Terminal } from 'lucide-react';
import type { BoardData, GameMode, PlayerState, TwinId } from '../game/types';
import { BogdanoffAvatar } from './BogdanoffAvatar';

interface MatchSummaryModalProps {
  mode: GameMode;
  board: BoardData;
  player1: PlayerState;
  player2: PlayerState | null;
  winner: TwinId | null;
  elapsedSeconds: number;
  onPlayAgain: () => void;
  onBackToLobby: () => void;
}

export const MatchSummaryModal: React.FC<MatchSummaryModalProps> = ({
  mode,
  board,
  player1,
  player2,
  winner,
  elapsedSeconds,
  onPlayAgain,
  onBackToLobby,
}) => {
  const foundSet = new Set<string>([
    ...player1.words.map((w) => w.word),
    ...(player2 ? player2.words.map((w) => w.word) : []),
  ]);

  const missedHighValue = Array.from(board.validWords.values())
    .filter((w) => !foundSet.has(w.word))
    .sort((a, b) => b.maxPossiblePoints - a.maxPossiblePoints || b.word.length - a.word.length)
    .slice(0, 16);

  const p1Won = winner === player1.twin;
  const mins = Math.floor(elapsedSeconds / 60);
  const secs = elapsedSeconds % 60;
  const timeStr = `${mins}:${secs.toString().padStart(2, '0')}`;

  return (
    <div className="modal-backdrop">
      <div className="summary-modal">
        <div className="summary-header">
          {mode === 'solo' ? (
            <div className="flex items-center gap-3 text-emerald-400">
              <Award size={28} />
              <div>
                <h2 className="text-2xl font-bold tracking-tight">
                  OMEGA BOGDANOFF ACHIEVED
                </h2>
                <p className="text-xs text-slate-400">
                  Target {board.targetScore} pts reached in {timeStr} •{' '}
                  {board.totalAvailablePoints} total base pts were on the board
                </p>
              </div>
            </div>
          ) : p1Won ? (
            <div className="flex items-center gap-3 text-emerald-400">
              <Award size={28} />
              <div>
                <h2 className="text-2xl font-bold tracking-tight">
                  YOU BOGGED {player2?.name.toUpperCase()}!
                </h2>
                <p className="text-xs text-slate-400">
                  Maximum surgery reached in {timeStr} • Crab-17 protocol complete
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3 text-rose-400">
              <Skull size={28} />
              <div>
                <h2 className="text-2xl font-bold tracking-tight">
                  GET BOGGED! {player2?.name.toUpperCase()} DUMPED YOU
                </h2>
                <p className="text-xs text-slate-400">
                  Rival reached {board.targetScore} pts in {timeStr} • Vitalik hung up
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Twin Comparison */}
        <div className="summary-twins">
          <div className="summary-twin-box">
            <BogdanoffAvatar
              twin={player1.twin}
              progress={player1.score / board.targetScore}
              isWinner={winner === player1.twin}
              isBogged={mode !== 'solo' && winner !== null && winner !== player1.twin}
              compact
            />
            <div className="text-sm font-bold mt-2">{player1.name}</div>
            <div className="text-xs text-emerald-400 font-mono">
              {player1.score} pts ({player1.words.length} words)
            </div>
          </div>

          {player2 && (
            <div className="summary-twin-box">
              <BogdanoffAvatar
                twin={player2.twin}
                progress={player2.score / board.targetScore}
                isWinner={winner === player2.twin}
                isBogged={winner !== null && winner !== player2.twin}
                compact
              />
              <div className="text-sm font-bold mt-2">{player2.name}</div>
              <div className="text-xs text-cyan-400 font-mono">
                {player2.score} pts ({player2.words.length} words)
              </div>
            </div>
          )}
        </div>

        {/* Board Quantum Audit: Missed High-Value Words */}
        <div className="summary-missed">
          <div className="flex items-center justify-between text-xs text-slate-300 mb-2">
            <span className="flex items-center gap-1.5 font-semibold">
              <Terminal size={14} className="text-cyan-400" />
              QUANTUM BOARD AUDIT ({board.validWords.size} valid words / {board.totalAvailablePoints} base pts available)
            </span>
            <span className="text-slate-400">Top Missed Words</span>
          </div>
          <div className="missed-grid">
            {missedHighValue.map((w) => (
              <div key={w.word} className="missed-chip">
                <span>{w.word}</span>
                <span className="text-amber-300 font-mono">
                  {w.maxPossiblePoints}p
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="summary-actions">
          <button type="button" className="btn-secondary" onClick={onBackToLobby}>
            Return to Terminal
          </button>
          <button type="button" className="btn-primary" onClick={onPlayAgain}>
            <RefreshCw size={15} />
            <span>New Board &amp; Race Again</span>
          </button>
        </div>
      </div>
    </div>
  );
};
