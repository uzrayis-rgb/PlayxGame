import { Award, ChevronRight, Crown, Medal } from 'lucide-react';
import type { LeaderboardEntry } from '../shared/types';
import { PlayerAvatar } from './PlayerAvatar';
import { triggerHaptic } from '../services/telegram';

interface TopLeaderboardProps {
  entries: LeaderboardEntry[];
  currentPlayerId?: string;
  onOpenFullLeaderboard?: () => void;
}

const RANK_STYLES = [
  {
    label: '1 место',
    cardClass:
      'border-amber-400/45 bg-gradient-to-br from-amber-500/18 via-[#191614] to-[#12131a]',
    badgeClass: 'bg-amber-400 text-stone-950',
    ratingClass: 'text-amber-300',
    ringClass: 'ring-2 ring-amber-400/70',
    Icon: Crown,
  },
  {
    label: '2 место',
    cardClass:
      'border-slate-300/35 bg-gradient-to-br from-slate-300/14 via-[#161820] to-[#12131a]',
    badgeClass: 'bg-slate-200 text-slate-950',
    ratingClass: 'text-slate-200',
    ringClass: 'ring-2 ring-slate-300/60',
    Icon: Medal,
  },
  {
    label: '3 место',
    cardClass:
      'border-amber-700/45 bg-gradient-to-br from-orange-700/16 via-[#191413] to-[#12131a]',
    badgeClass: 'bg-amber-700 text-amber-50',
    ratingClass: 'text-amber-400',
    ringClass: 'ring-2 ring-amber-600/60',
    Icon: Award,
  },
];

export function TopLeaderboard({
  entries,
  currentPlayerId,
  onOpenFullLeaderboard,
}: TopLeaderboardProps) {
  return (
    <section aria-label="Глобальный рейтинг ТОП-3">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-bold tracking-tight text-white sm:text-xl">
            Глобальный рейтинг · ТОП-3
          </h2>
          <p className="text-xs text-slate-400">Живой серверный рейтинг ELO</p>
        </div>

        {onOpenFullLeaderboard && (
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              onOpenFullLeaderboard();
            }}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-white/10 bg-[#14161f] px-3 text-xs font-semibold text-violet-300 transition-colors hover:border-violet-500/40 hover:text-white active:scale-95"
          >
            <span>Весь рейтинг</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((idx) => {
          const style = RANK_STYLES[idx];
          const entry = entries[idx];
          const Icon = style.Icon;
          const isMe = entry && entry.playerId === currentPlayerId;

          if (!entry) {
            return (
              <div
                key={idx}
                className={`flex items-center justify-between rounded-2xl border p-4 opacity-70 ${style.cardClass}`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-display text-sm font-bold ${style.badgeClass}`}
                  >
                    #{idx + 1}
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-300">
                      Свободное место
                    </p>
                    <p className="text-xs text-slate-500">
                      Сыграйте рейтинговый матч
                    </p>
                  </div>
                </div>
                <Icon className={`h-5 w-5 ${style.ratingClass}`} />
              </div>
            );
          }

          return (
            <div
              key={entry.playerId}
              className={`flex items-center justify-between gap-3 rounded-2xl border p-4 transition-colors ${style.cardClass} ${
                isMe ? 'ring-1 ring-violet-500/70' : ''
              }`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="relative shrink-0">
                  <PlayerAvatar
                    displayName={entry.displayName}
                    avatarUrl={entry.avatarUrl}
                    size="md"
                    ringClassName={style.ringClass}
                  />
                  <span
                    className={`absolute -right-1 -bottom-1 flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-extrabold shadow ${style.badgeClass}`}
                  >
                    {idx + 1}
                  </span>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-sm font-bold text-white">
                      @{entry.username}
                    </p>
                    {isMe && (
                      <span className="text-[11px] font-semibold text-violet-400">
                        (Вы)
                      </span>
                    )}
                  </div>
                  <p className="font-mono-tabular text-xs text-slate-400">
                    {entry.wins} поб. · {entry.winRate}%
                  </p>
                </div>
              </div>

              <div className="shrink-0 text-right">
                <div className="flex items-center justify-end gap-1">
                  <Icon className={`h-4 w-4 ${style.ratingClass}`} />
                  <span
                    className={`font-mono-tabular text-base font-extrabold ${style.ratingClass}`}
                  >
                    {entry.rating}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">ELO</p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
