import { useState } from 'react';
import { Crown, Flame, Shield, Sparkles, Star, Swords } from 'lucide-react';

export interface AvatarPresetOption {
  id: string;
  label: string;
  gradientClass: string;
  iconColorClass: string;
}

export const AVATAR_PRESETS: AvatarPresetOption[] = [
  {
    id: 'preset:crown',
    label: 'Корона',
    gradientClass: 'from-amber-500/35 to-amber-700/20 border-amber-400/40',
    iconColorClass: 'text-amber-300',
  },
  {
    id: 'preset:knight',
    label: 'Дуэль',
    gradientClass: 'from-violet-600/40 to-purple-800/30 border-violet-400/45',
    iconColorClass: 'text-violet-200',
  },
  {
    id: 'preset:flame',
    label: 'Огонь',
    gradientClass: 'from-rose-500/35 to-orange-700/25 border-rose-400/45',
    iconColorClass: 'text-rose-300',
  },
  {
    id: 'preset:cyber',
    label: 'Кибер',
    gradientClass: 'from-cyan-500/35 to-blue-700/25 border-cyan-400/45',
    iconColorClass: 'text-cyan-300',
  },
  {
    id: 'preset:star',
    label: 'Звезда',
    gradientClass: 'from-emerald-500/35 to-teal-700/25 border-emerald-400/45',
    iconColorClass: 'text-emerald-300',
  },
  {
    id: 'preset:shield',
    label: 'Щит',
    gradientClass: 'from-indigo-500/35 to-slate-700/30 border-indigo-400/45',
    iconColorClass: 'text-indigo-200',
  },
];

function PresetIcon({
  presetId,
  className,
}: {
  presetId: string;
  className?: string;
}) {
  switch (presetId) {
    case 'preset:crown':
      return <Crown className={className} />;
    case 'preset:knight':
      return <Swords className={className} />;
    case 'preset:flame':
      return <Flame className={className} />;
    case 'preset:cyber':
      return <Sparkles className={className} />;
    case 'preset:star':
      return <Star className={className} />;
    case 'preset:shield':
      return <Shield className={className} />;
    default:
      return <Crown className={className} />;
  }
}

interface PlayerAvatarProps {
  displayName: string;
  avatarUrl: string | null | undefined;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  rounded?: 'full' | 'xl';
  ringClassName?: string;
  online?: boolean;
}

const SIZE_CLASSES: Record<
  NonNullable<PlayerAvatarProps['size']>,
  { box: string; text: string; icon: string; dot: string }
> = {
  xs: { box: 'h-7 w-7', text: 'text-[11px]', icon: 'h-3.5 w-3.5', dot: 'h-2 w-2' },
  sm: { box: 'h-9 w-9', text: 'text-xs', icon: 'h-4 w-4', dot: 'h-2.5 w-2.5' },
  md: { box: 'h-11 w-11', text: 'text-sm', icon: 'h-5 w-5', dot: 'h-3 w-3' },
  lg: { box: 'h-14 w-14', text: 'text-base', icon: 'h-6 w-6', dot: 'h-3 w-3' },
  xl: { box: 'h-16 w-16', text: 'text-xl', icon: 'h-7 w-7', dot: 'h-3.5 w-3.5' },
};

export function PlayerAvatar({
  displayName,
  avatarUrl,
  size = 'md',
  rounded = 'full',
  ringClassName = 'ring-1 ring-violet-400/45',
  online,
}: PlayerAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const cfg = SIZE_CLASSES[size];
  const radiusClass = rounded === 'full' ? 'rounded-full' : 'rounded-2xl';

  const initials = displayName
    .split(' ')
    .filter(Boolean)
    .map((p) => p.charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'PX';

  const preset = avatarUrl
    ? AVATAR_PRESETS.find((p) => p.id === avatarUrl)
    : undefined;

  return (
    <div className={`relative inline-flex shrink-0 ${cfg.box}`}>
      {preset ? (
        <div
          className={`flex h-full w-full items-center justify-center border bg-gradient-to-br ${preset.gradientClass} ${radiusClass} ${ringClassName}`}
        >
          <PresetIcon
            presetId={preset.id}
            className={`${cfg.icon} ${preset.iconColorClass}`}
          />
        </div>
      ) : avatarUrl && !imgFailed ? (
        <img
          src={avatarUrl}
          alt={displayName}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`h-full w-full object-cover ${radiusClass} ${ringClassName}`}
        />
      ) : (
        <div
          className={`flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-600/35 to-purple-800/40 font-display font-bold text-white ${cfg.text} ${radiusClass} ${ringClassName}`}
        >
          {initials}
        </div>
      )}

      {typeof online === 'boolean' && (
        <span
          aria-label={online ? 'В сети' : 'Не в сети'}
          className={`absolute -right-0.5 -bottom-0.5 rounded-full ring-2 ring-[#12131a] ${cfg.dot} ${
            online ? 'bg-emerald-400' : 'bg-slate-600'
          }`}
        />
      )}
    </div>
  );
}
