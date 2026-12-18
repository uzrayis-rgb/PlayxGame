import { Ban, RefreshCw } from 'lucide-react';
import type { UnoCard, UnoCardColor, UnoColor } from '../../shared/unoEngine';

interface UnoCardIconProps {
  className?: string;
}

/**
 * Colorful layered mini UNO deck icon for PlayX menus and headers.
 */
export function UnoCardIcon({ className = 'h-9 w-9' }: UnoCardIconProps) {
  return (
    <div className={`relative inline-flex shrink-0 items-center justify-center ${className}`}>
      <span
        className="absolute inset-0 -translate-x-1 -rotate-12 rounded-md border border-white/25 bg-gradient-to-br from-blue-500 to-blue-700 shadow-sm"
        aria-hidden="true"
      />
      <span
        className="absolute inset-0 translate-x-1 rotate-12 rounded-md border border-white/25 bg-gradient-to-br from-amber-400 to-amber-600 shadow-sm"
        aria-hidden="true"
      />
      <span className="relative flex h-full w-full items-center justify-center rounded-md border-2 border-white bg-gradient-to-br from-rose-500 via-red-600 to-red-800 shadow-md">
        <span className="-rotate-12 font-display text-[9px] font-black tracking-tighter text-amber-300 drop-shadow">
          UNO
        </span>
      </span>
    </div>
  );
}

const CARD_COLOR_STYLES: Record<
  UnoCardColor,
  {
    bg: string;
    ring: string;
    badgeText: string;
  }
> = {
  red: {
    bg: 'from-rose-500 via-red-600 to-red-800',
    ring: 'border-rose-200/80',
    badgeText: 'text-red-700',
  },
  blue: {
    bg: 'from-sky-500 via-blue-600 to-blue-800',
    ring: 'border-sky-200/80',
    badgeText: 'text-blue-700',
  },
  green: {
    bg: 'from-emerald-500 via-green-600 to-green-800',
    ring: 'border-emerald-200/80',
    badgeText: 'text-green-700',
  },
  yellow: {
    bg: 'from-amber-300 via-yellow-400 to-amber-600',
    ring: 'border-amber-100/90',
    badgeText: 'text-amber-700',
  },
  wild: {
    bg: 'from-slate-800 via-zinc-900 to-black',
    ring: 'border-violet-300/60',
    badgeText: 'text-slate-900',
  },
};

export const UNO_COLOR_DOT_CLASS: Record<UnoColor, string> = {
  red: 'bg-red-500 shadow-red-500/50',
  blue: 'bg-blue-500 shadow-blue-500/50',
  green: 'bg-emerald-500 shadow-emerald-500/50',
  yellow: 'bg-amber-400 shadow-amber-400/50',
};

export const UNO_COLOR_BORDER_GLOW: Record<UnoColor, string> = {
  red: 'border-red-500/50 shadow-red-950/50',
  blue: 'border-blue-500/50 shadow-blue-950/50',
  green: 'border-emerald-500/50 shadow-emerald-950/50',
  yellow: 'border-amber-400/50 shadow-amber-950/50',
};

type CardSize = 'xs' | 'sm' | 'md' | 'lg';

const SIZE_CLASSES: Record<
  CardSize,
  {
    box: string;
    corner: string;
    centerText: string;
    icon: string;
  }
> = {
  xs: {
    box: 'h-10 w-7 rounded-md p-0.5',
    corner: 'text-[8px]',
    centerText: 'text-xs',
    icon: 'h-3 w-3',
  },
  sm: {
    box: 'h-20 w-14 rounded-xl p-1.5',
    corner: 'text-[10px]',
    centerText: 'text-lg',
    icon: 'h-5 w-5',
  },
  md: {
    box: 'h-28 w-[76px] sm:h-32 sm:w-[88px] rounded-2xl p-2',
    corner: 'text-[11px] sm:text-xs',
    centerText: 'text-2xl sm:text-3xl',
    icon: 'h-6 w-6 sm:h-7 sm:w-7',
  },
  lg: {
    box: 'h-32 w-[88px] sm:h-36 sm:w-[98px] rounded-2xl p-2.5',
    corner: 'text-xs sm:text-sm',
    centerText: 'text-3xl sm:text-4xl',
    icon: 'h-7 w-7 sm:h-8 sm:w-8',
  },
};

export function UnoCardBack({
  size = 'md',
  className = '',
  onClick,
  disabled = false,
  label,
}: {
  size?: CardSize;
  className?: string;
  onClick?: () => void;
  disabled?: boolean;
  label?: string;
}) {
  const s = SIZE_CLASSES[size];
  const inner = (
    <div
      className={`relative flex select-none items-center justify-center overflow-hidden border-2 border-white/85 bg-gradient-to-br from-[#1b1c2a] via-[#10111a] to-[#08080c] shadow-lg ${s.box} ${className}`}
    >
      <div className="flex h-[74%] w-[86%] -rotate-12 items-center justify-center rounded-[999px] bg-gradient-to-br from-rose-600 to-red-800 shadow-inner ring-1 ring-white/25">
        <span
          className={`font-display font-black tracking-tight text-amber-300 drop-shadow ${
            size === 'xs'
              ? 'text-[6px]'
              : size === 'sm'
                ? 'text-[10px]'
                : 'text-sm sm:text-base'
          }`}
        >
          UNO
        </span>
      </div>
      {label && (
        <span className="font-mono-tabular absolute right-1 bottom-1 rounded bg-black/75 px-1 text-[9px] font-extrabold text-white">
          {label}
        </span>
      )}
    </div>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className="group relative transition-transform duration-150 hover:-translate-y-1 active:scale-95 disabled:cursor-default disabled:hover:translate-y-0"
      >
        {inner}
      </button>
    );
  }
  return inner;
}

function WildWheel({ size }: { size: CardSize }) {
  const wheelSize =
    size === 'xs'
      ? 'h-4 w-4'
      : size === 'sm'
        ? 'h-7 w-7'
        : size === 'md'
          ? 'h-10 w-10 sm:h-11 sm:w-11'
          : 'h-12 w-12';
  return (
    <div
      className={`grid ${wheelSize} rotate-12 grid-cols-2 grid-rows-2 overflow-hidden rounded-full border-2 border-white shadow-md`}
    >
      <span className="bg-red-500" />
      <span className="bg-blue-500" />
      <span className="bg-amber-400" />
      <span className="bg-emerald-500" />
    </div>
  );
}

interface UnoCardViewProps {
  card: UnoCard;
  size?: CardSize;
  playable?: boolean;
  dimmed?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  className?: string;
}

export function UnoCardView({
  card,
  size = 'md',
  playable = false,
  dimmed = false,
  disabled = false,
  onClick,
  className = '',
}: UnoCardViewProps) {
  const palette = CARD_COLOR_STYLES[card.color];
  const s = SIZE_CLASSES[size];

  const cornerSymbol =
    card.value === 'skip'
      ? '⊘'
      : card.value === 'reverse'
        ? '⇄'
        : card.value === 'draw2'
          ? '+2'
          : card.value === 'wild'
            ? 'W'
            : card.value === 'wild4'
              ? '+4'
              : card.value;

  const isYellow = card.color === 'yellow';
  const cornerTextClass = isYellow ? 'text-slate-950' : 'text-white';

  const cardInner = (
    <div
      className={`relative flex flex-col justify-between overflow-hidden border-2 bg-gradient-to-br shadow-xl select-none transition-transform duration-150 ${palette.bg} ${palette.ring} ${s.box} ${
        playable
          ? 'ring-2 ring-white shadow-white/25 hover:-translate-y-2.5'
          : ''
      } ${dimmed ? 'opacity-45 saturate-75' : ''} ${className}`}
    >
      {/* Top-left index */}
      <span
        className={`font-display leading-none font-black tracking-tight ${cornerTextClass} ${s.corner}`}
      >
        {cornerSymbol}
      </span>

      {/* Classic angled oval center */}
      <div className="my-auto flex items-center justify-center">
        <div
          className={`flex h-[64%] w-[88%] -rotate-12 items-center justify-center rounded-[999px] border border-white/50 shadow-inner ${
            card.color === 'wild'
              ? 'bg-black/45'
              : isYellow
                ? 'bg-white/35'
                : 'bg-black/20'
          }`}
        >
          {card.value === 'skip' ? (
            <Ban className={`${s.icon} ${cornerTextClass} drop-shadow`} strokeWidth={2.7} />
          ) : card.value === 'reverse' ? (
            <RefreshCw
              className={`${s.icon} ${cornerTextClass} drop-shadow`}
              strokeWidth={2.6}
            />
          ) : card.value === 'wild' ? (
            <WildWheel size={size} />
          ) : card.value === 'wild4' ? (
            <div className="flex flex-col items-center">
              <WildWheel size={size === 'lg' ? 'sm' : 'xs'} />
              <span className="font-display -mt-1 text-sm font-black text-white drop-shadow sm:text-base">
                +4
              </span>
            </div>
          ) : (
            <span
              className={`font-display font-black tracking-tight drop-shadow ${cornerTextClass} ${s.centerText}`}
            >
              {card.value === 'draw2' ? '+2' : card.value}
            </span>
          )}
        </div>
      </div>

      {/* Bottom-right inverted index */}
      <span
        className={`font-display self-end rotate-180 leading-none font-black tracking-tight ${cornerTextClass} ${s.corner}`}
      >
        {cornerSymbol}
      </span>
    </div>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={`Карта ${card.color} ${card.value}`}
        className={`group shrink-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 active:scale-95 disabled:cursor-default ${
          playable ? '-translate-y-1.5 cursor-pointer' : ''
        }`}
      >
        {cardInner}
      </button>
    );
  }

  return cardInner;
}
