import React from 'react';
import { Crown } from 'lucide-react';
import type { TwinId } from '../game/types';
import { getSurgeryStage } from '../game/lore';

interface BogdanoffAvatarProps {
  twin: TwinId;
  progress: number; // 0.0 to 1.0+
  isSurging?: boolean;
  onPhone?: boolean;
  isWinner?: boolean;
  isBogged?: boolean;
  compact?: boolean;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function getImageTier(progress: number): 0 | 1 | 2 | 3 {
  if (progress >= 0.85) return 3;
  if (progress >= 0.5) return 2;
  if (progress >= 0.2) return 1;
  return 0;
}

export const BogdanoffAvatar: React.FC<BogdanoffAvatarProps> = ({
  twin,
  progress,
  isSurging = false,
  onPhone = false,
  isWinner = false,
  isBogged = false,
  compact = false,
}) => {
  const p = clamp01(progress);
  const stage = getSurgeryStage(p);
  const tier = getImageTier(p);
  const src = `/avatars/${twin}-${tier}.jpg`;

  return (
    <div
      className={`bog-avatar-wrap ${compact ? 'compact' : ''} ${
        isSurging ? 'bog-surging' : ''
      } ${isWinner ? 'bog-winner' : ''} ${isBogged ? 'bog-rekt' : ''} ${
        onPhone ? 'bog-on-phone' : ''
      }`}
      style={compact ? { width: 116, height: 116 } : undefined}
    >
      <img
        src={src}
        alt={`${twin} Bogdanoff - ${stage.name}`}
        className={`bog-avatar-img tier-${tier}`}
        draggable={false}
      />

      {isWinner && (
        <div className="bog-crown-badge" title="Omega Bogdanoff">
          <Crown size={16} />
        </div>
      )}

      {isBogged && <div className="bog-rekt-stamp">BOGGED</div>}
    </div>
  );
};
