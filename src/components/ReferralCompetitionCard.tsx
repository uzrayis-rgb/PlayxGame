import { Trophy, Users } from 'lucide-react';
import type { ReferralCompetitionData } from '../shared/types';
import { PlayerAvatar } from './PlayerAvatar';

interface ReferralCompetitionCardProps {
  competition: ReferralCompetitionData | null;
  currentPlayerId?: string;
}

export function ReferralCompetitionCard({
  competition,
  currentPlayerId,
}: ReferralCompetitionCardProps) {
  const prizes = competition?.prizes;
  const leaders = competition?.leaders ?? [];

  const prizeRows = [
    {
      medal: '🥇',
      place: '1-е место',
      value: prizes?.firstPrize?.trim() ?? '',
      rowStyle:
        'border-amber-500/35 bg-gradient-to-r from-amber-500/15 via-[#181a24] to-[#141620]',
      labelStyle: 'text-amber-300',
    },
    {
      medal: '🥈',
      place: '2-е место',
      value: prizes?.secondPrize?.trim() ?? '',
      rowStyle:
        'border-slate-400/30 bg-gradient-to-r from-slate-400/12 via-[#181a24] to-[#141620]',
      labelStyle: 'text-slate-200',
    },
    {
      medal: '🥉',
      place: '3-е место',
      value: prizes?.thirdPrize?.trim() ?? '',
      rowStyle:
        'border-orange-500/30 bg-gradient-to-r from-orange-500/12 via-[#181a24] to-[#141620]',
      labelStyle: 'text-orange-300',
    },
  ];

  return (
    <section
      aria-label="Конкурс приглашений и призы"
      className="rounded-2xl border border-amber-500/25 bg-[#12131a] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/35 bg-amber-500/15 text-amber-300">
            <Trophy className="h-4 w-4" />
          </div>
          <div>
            <h3 className="font-display text-base font-bold text-white">
              Конкурс приглашений и призы
            </h3>
            <p className="text-xs text-slate-400">
              Приглашайте друзей по личной ссылке и занимайте призовые места
            </p>
          </div>
        </div>
      </div>

      {/* Призы, заданные администратором */}
      <div className="mt-4 space-y-2.5">
        {prizeRows.map((row) => (
          <div
            key={row.place}
            className={`flex flex-col gap-1 rounded-xl border px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3 ${row.rowStyle}`}
          >
            <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
              <span className="shrink-0 text-lg leading-none" aria-hidden="true">
                {row.medal}
              </span>
              <p className="min-w-0 text-sm leading-snug text-white">
                <span className={`font-extrabold ${row.labelStyle}`}>
                  {row.place}
                </span>
                <span className="text-slate-400"> — </span>
                {row.value ? (
                  <span className="font-semibold text-white">{row.value}</span>
                ) : (
                  <span className="text-xs font-normal text-slate-500">
                    Приз пока не указан администратором
                  </span>
                )}
              </p>
            </div>
          </div>
        ))}
      </div>

      {/* Рейтинг участников конкурса */}
      <div className="mt-4 border-t border-white/8 pt-4">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-300">
            <Users className="h-3.5 w-3.5 text-violet-400" />
            <span>Лидеры по приглашениям</span>
          </div>
          {leaders.length > 0 && (
            <span className="font-mono-tabular text-[11px] text-slate-400">
              Топ-{leaders.length}
            </span>
          )}
        </div>

        {leaders.length === 0 ? (
          <p className="rounded-xl border border-white/8 bg-[#161822] px-3.5 py-3 text-xs text-slate-400">
            Пока нет участников с приглашёнными друзьями. Отправьте свою ссылку и возглавьте список!
          </p>
        ) : (
          <div className="divide-y divide-white/8 overflow-hidden rounded-xl border border-white/8 bg-[#161822]">
            {leaders.slice(0, 5).map((leader) => {
              const isSelf = currentPlayerId === leader.playerId;
              const medal =
                leader.rank === 1
                  ? '🥇'
                  : leader.rank === 2
                    ? '🥈'
                    : leader.rank === 3
                      ? '🥉'
                      : `#${leader.rank}`;
              return (
                <div
                  key={leader.playerId}
                  className={`flex items-center justify-between gap-3 px-3.5 py-2.5 ${
                    isSelf ? 'bg-violet-600/15' : ''
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="font-mono-tabular w-6 shrink-0 text-center text-xs font-extrabold text-amber-300">
                      {medal}
                    </span>
                    <PlayerAvatar
                      displayName={leader.displayName}
                      avatarUrl={leader.avatarUrl}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-white">
                        {leader.displayName}
                        {isSelf && (
                          <span className="ml-1.5 text-[10px] font-semibold text-violet-300">
                            (Вы)
                          </span>
                        )}
                      </p>
                      <p className="truncate text-[11px] text-slate-400">
                        @{leader.username}
                      </p>
                    </div>
                  </div>

                  <span className="font-mono-tabular shrink-0 rounded-lg border border-white/10 bg-[#10121a] px-2.5 py-1 text-xs font-bold text-emerald-300">
                    {leader.invitedCount} пригл.
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
