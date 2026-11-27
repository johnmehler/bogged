import React from 'react';
import { Lock, PhoneCall, Sparkles } from 'lucide-react';
import type { PlayerState } from '../game/types';
import { getSurgeryStage } from '../game/lore';
import { BogdanoffAvatar } from './BogdanoffAvatar';

interface PlayerCardProps {
  player: PlayerState;
  targetScore: number;
  isSelf?: boolean;
  isOpponent?: boolean;
  isWinner?: boolean;
  isBogged?: boolean;
  now: number;
}

export const PlayerCard: React.FC<PlayerCardProps> = ({
  player,
  targetScore,
  isSelf = false,
  isOpponent = false,
  isWinner = false,
  isBogged = false,
  now,
}) => {
  const progress = targetScore > 0 ? Math.min(1, player.score / targetScore) : 0;
  const pct = Math.round(progress * 100);
  const stage = getSurgeryStage(progress);
  const isSurging = now - player.lastSurgeAt < 900;
  const onPhone = now < player.onPhoneUntil;

  const isIgor = player.twin === 'igor';
  const accentClass = isIgor ? 'accent-igor' : 'accent-grichka';

  return (
    <div className={`player-card ${accentClass} ${isWinner ? 'card-winner' : ''}`}>
      <div className="player-card-header">
        <div>
          <div className="flex items-center gap-2">
            <span className="player-name">{player.name}</span>
            {isSelf && <span className="role-pill self">YOU</span>}
            {isOpponent && <span className="role-pill opp">RIVAL</span>}
          </div>
          <div className="surgery-stage-label">
            Stage {stage.level}: <strong>{stage.name}</strong>
          </div>
        </div>
        <div className="score-readout">
          <span className="score-num">{player.score}</span>
          <span className="score-target">/ {targetScore}</span>
        </div>
      </div>

      {/* Morphing Bogdanoff Portrait */}
      <div className="avatar-stage">
        <BogdanoffAvatar
          twin={player.twin}
          progress={progress}
          isSurging={isSurging}
          onPhone={onPhone}
          isWinner={isWinner}
          isBogged={isBogged}
        />
        {onPhone && (
          <div className="phone-toast">
            <PhoneCall size={12} />
            <span>&ldquo;Dump it.&rdquo;</span>
          </div>
        )}
        {isSurging && (
          <div className="surge-toast">
            <Sparkles size={12} />
            <span>SURGERY +</span>
          </div>
        )}
      </div>

      {/* Surgery Progress Bar */}
      <div className="surgery-progress-wrap">
        <div className="flex justify-between text-[11px] text-slate-400 mb-1">
          <span>{stage.subtitle}</span>
          <span>{pct}% SURGERY</span>
        </div>
        <div className="surgery-bar-bg">
          <div
            className="surgery-bar-fill"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="surgery-proc-text">{stage.procedure}</p>
      </div>

      {/* Word List */}
      <div className="recent-words-box">
        <div className="text-[11px] uppercase tracking-wider text-slate-400 mb-2 flex justify-between">
          <span>Injected Words ({player.words.length})</span>
          <span>Best: {player.words.reduce((m, w) => Math.max(m, w.points), 0)} pts</span>
        </div>

        {isOpponent ? (
          <div className="encrypted-box">
            <Lock size={14} className="text-amber-400 shrink-0" />
            <span>
              Rival&apos;s word list encrypted by <strong>CRAB-17</strong> protocol.
            </span>
          </div>
        ) : (
          <div className="recent-words-list">
            {player.words.length === 0 ? (
              <span className="text-xs text-slate-600 italic">No procedures yet...</span>
            ) : (
              [...player.words]
                .sort((a, b) => a.word.localeCompare(b.word))
                .map((w) => (
                  <span
                    key={w.word}
                    className={`word-chip ${w.bonuses.length > 0 ? 'word-chip-lore' : ''}`}
                    title={w.bonuses.join(' • ') || `${w.points} pts`}
                  >
                    {w.word} <b>+{w.points}</b>
                  </span>
                ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
