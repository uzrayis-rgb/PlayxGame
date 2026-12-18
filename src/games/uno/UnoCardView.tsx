import { memo } from 'react';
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
  }
> = {
  red: {
    bg: 'from-[#ef4444] via-[#dc2626] to-[#991b1b]',
    ring: 'border-white/95',
  },
  blue: {
    bg: 'from-[#38bdf8] via-[#2563eb] to-[#1e3a8a]',
    ring: 'border-white/95',
  },
  green: {
    bg: 'from-[#34d399] via-[#16a34a] to-[#14532d]',
    ring: 'border-white/95',
  },
  yellow: {
    bg: 'from-[#fde047] via-[#facc15] to-[#ca8a04]',
    ring: 'border-white/95',
  },
  wild: {
    bg: 'from-[#1e293b] via-[#0f172a] to-[#020617]',
    ring: 'border-white/95',
  },
};

export const UNO_COLOR_DOT_CLASS: Record<UnoColor, string> = {
  red: 'bg-[#ef4444] shadow-red-500/50',
  blue: 'bg-[#3b82f6] shadow-blue-500/50',
  green: 'bg-[#22c55e] shadow-emerald-500/50',
  yellow: 'bg-[#facc15] shadow-amber-400/50',
};

export const UNO_COLOR_BORDER_GLOW: Record<UnoColor, string> = {
  red: 'ring-red-400/60 shadow-red-950/50',
  blue: 'ring-sky-400/60 shadow-blue-950/50',
  green: 'ring-emerald-400/60 shadow-emerald-950/50',
  yellow: 'ring-amber-300/70 shadow-amber-950/50',
};

export const UNO_COLOR_RING_HEX: Record<UnoColor, string> = {
  red: '#ef4444',
  blue: '#3b82f6',
  green: '#22c55e',
  yellow: '#facc15',
};

export type CardSize = 'xs' | 'sm' | 'md' | 'lg';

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
    box: 'h-[72px] w-[50px] sm:h-20 sm:w-14 rounded-xl p-1.5',
    corner: 'text-[10px]',
    centerText: 'text-base sm:text-lg',
    icon: 'h-4 w-4 sm:h-5 sm:w-5',
  },
  md: {
    box: 'h-[108px] w-[74px] sm:h-[124px] sm:w-[86px] rounded-2xl p-2',
    corner: 'text-[11px] sm:text-xs',
    centerText: 'text-2xl sm:text-3xl',
    icon: 'h-6 w-6 sm:h-7 sm:w-7',
  },
  lg: {
    box: 'h-[118px] w-[82px] sm:h-[136px] sm:w-[96px] rounded-2xl p-2.5',
    corner: 'text-xs sm:text-sm',
    centerText: 'text-3xl sm:text-4xl',
    icon: 'h-7 w-7 sm:h-8 sm:w-8',
  },
};

export const UnoCardBack = memo(function UnoCardBack({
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
      className={`relative flex select-none items-center justify-center overflow-hidden border-[2.5px] border-white/95 bg-gradient-to-br from-[#172038] via-[#0e1528] to-[#080d1a] shadow-[0_8px_20px_rgba(0,0,0,0.45)] ${s.box} ${className}`}
    >
      <div className="flex h-[74%] w-[86%] -rotate-12 items-center justify-center rounded-[999px] bg-gradient-to-br from-rose-600 to-red-800 shadow-inner ring-1 ring-white/30">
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
        <span className="font-mono-tabular absolute right-1 bottom-1 rounded-md bg-black/80 px-1.5 py-0.5 text-[10px] font-extrabold text-white ring-1 ring-white/15">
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
        aria-label="Взять карту из колоды"
        className="group relative transition-transform duration-150 hover:-translate-y-1 active:scale-95 disabled:cursor-default disabled:hover:translate-y-0"
      >
        {inner}
      </button>
    );
  }
  return inner;
});

function WildWheel({ size }: { size: CardSize }) {
  const wheelSize =
    size === 'xs'
      ? 'h-4 w-4'
      : size === 'sm'
        ? 'h-7 w-7'
        : size === 'md'
          ? 'h-9 w-9 sm:h-11 sm:w-11'
          : 'h-11 w-11 sm:h-12 sm:w-12';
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

export const UnoCardView = memo(function UnoCardView({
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
      className={`relative flex flex-col justify-between overflow-hidden border-[2.5px] bg-gradient-to-br shadow-[0_10px_22px_rgba(0,0,0,0.45)] select-none transition-transform duration-150 ${palette.bg} ${palette.ring} ${s.box} ${
        playable
          ? 'ring-2 ring-amber-200/90 shadow-[0_0_22px_rgba(255,255,255,0.28)]'
          : ''
      } ${dimmed ? 'brightness-75 saturate-75' : ''} ${className}`}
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
          className={`flex h-[64%] w-[88%] -rotate-12 items-center justify-center rounded-[999px] border border-white/55 shadow-inner ${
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
        className={`group shrink-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 active:scale-95 disabled:cursor-default ${
          playable ? '-translate-y-1.5 cursor-pointer' : ''
        }`}
      >
        {cardInner}
      </button>
    );
  }

  return cardInner;
});
