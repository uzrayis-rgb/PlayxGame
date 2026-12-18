import { useEffect, useState } from 'react';
import {
  Award,
  Calendar,
  Crown,
  Globe,
  Loader2,
  Medal,
  RefreshCw,
  Swords,
  Trophy,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  LeaderboardCategory,
  LeaderboardEntry,
  LeaderboardResponse,
  UnoLeaderboardResponse,
} from '../shared/types';
import { UnoCardIcon } from '../games/uno/UnoCardView';
import { PlayerAvatar } from './PlayerAvatar';
import { triggerHaptic } from '../services/telegram';

interface LeaderboardViewProps {
  currentPlayerId?: string;
  leaderboardByCategory: Partial<Record<LeaderboardCategory, LeaderboardResponse>>;
  loading: boolean;
  error: string | null;
  unoLeaderboard: UnoLeaderboardResponse | null;
  unoLoading: boolean;
  unoError: string | null;
  wsConnected: boolean;
  onFetchLeaderboard: (category: LeaderboardCategory) => void;
  onFetchUnoLeaderboard: () => void;
  onChallengeFriend: (playerId: string) => void;
  onOpenFriendsSearch: () => void;
}

const CATEGORIES: Array<{
  id: LeaderboardCategory;
  label: string;
  Icon: typeof Globe;
}> = [
  { id: 'global', label: 'Глобальный', Icon: Globe },
  { id: 'friends', label: 'Друзья', Icon: Users },
  { id: 'weekly', label: 'Недельный', Icon: Calendar },
];

const PODIUM_STYLES = [
  {
    place: 1,
    title: 'Золото',
    cardClass:
      'border-amber-400/50 bg-gradient-to-b from-amber-500/20 via-[#1a1612] to-[#12131a]',
    badgeClass: 'bg-amber-400 text-stone-950',
    accentText: 'text-amber-300',
    ringClass: 'ring-2 ring-amber-400/80',
    Icon: Crown,
  },
  {
    place: 2,
    title: 'Серебро',
    cardClass:
      'border-slate-300/40 bg-gradient-to-b from-slate-300/15 via-[#171922] to-[#12131a]',
    badgeClass: 'bg-slate-200 text-slate-950',
    accentText: 'text-slate-200',
    ringClass: 'ring-2 ring-slate-300/70',
    Icon: Medal,
  },
  {
    place: 3,
    title: 'Бронза',
    cardClass:
      'border-amber-700/45 bg-gradient-to-b from-orange-700/18 via-[#191412] to-[#12131a]',
    badgeClass: 'bg-amber-700 text-amber-50',
    accentText: 'text-amber-400',
    ringClass: 'ring-2 ring-amber-600/70',
    Icon: Award,
  },
];

export function LeaderboardView({
  currentPlayerId,
  leaderboardByCategory,
  loading,
  error,
  unoLeaderboard,
  unoLoading,
  unoError,
  wsConnected,
  onFetchLeaderboard,
  onFetchUnoLeaderboard,
  onChallengeFriend,
  onOpenFriendsSearch,
}: LeaderboardViewProps) {
  const [discipline, setDiscipline] = useState<'checkers' | 'uno'>('checkers');
  const [category, setCategory] = useState<LeaderboardCategory>('global');

  useEffect(() => {
    if (discipline === 'uno') {
      onFetchUnoLeaderboard();
    } else {
      onFetchLeaderboard(category);
    }
  }, [discipline, category, onFetchLeaderboard, onFetchUnoLeaderboard]);

  const data = leaderboardByCategory[category];
  const entries = data?.entries ?? [];
  const currentUser = data?.currentUser ?? null;
  const top3 = entries.slice(0, 3);
  const currentUserInList = currentUser
    ? entries.some((e) => e.playerId === currentUser.playerId)
    : false;

  const renderMetric = (entry: LeaderboardEntry) => {
    if (category === 'weekly') {
      return (
        <div className="text-right">
          <p className="font-mono-tabular text-sm font-extrabold text-violet-300">
            {entry.weeklyPoints ?? 0} очк.
          </p>
          <p className="font-mono-tabular text-[11px] text-slate-400">
            {entry.rating} ELO · {entry.weeklyWins ?? 0} поб./нед.
          </p>
        </div>
      );
    }
    return (
      <div className="text-right">
        <p className="font-mono-tabular text-sm font-extrabold text-amber-300">
          {entry.rating} ELO
        </p>
        <p className="font-mono-tabular text-[11px] text-slate-400">
          {entry.wins} поб. · {entry.winRate}%
        </p>
      </div>
    );
  };

  return (
    <main
      className="mx-auto w-full max-w-5xl space-y-5 px-4 pt-5 sm:px-6"
      style={{ paddingBottom: 'calc(5.75rem + var(--safe-bottom))' }}
    >
      {/* Header + Refresh */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-white">
            Рейтинг игроков
          </h1>
          <p className="text-xs text-slate-400">
            Официальные таблицы лидеров PLAYX GAME
          </p>
        </div>

        <button
          type="button"
          disabled={discipline === 'uno' ? unoLoading : loading}
          onClick={() => {
            triggerHaptic('selection');
            if (discipline === 'uno') {
              onFetchUnoLeaderboard();
            } else {
              onFetchLeaderboard(category);
            }
          }}
          aria-label="Обновить рейтинг"
          className="flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/10 bg-[#12131a] px-3 text-xs font-semibold text-slate-300 transition-colors hover:border-violet-500/40 hover:text-white disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${
              (discipline === 'uno' ? unoLoading : loading) ? 'animate-spin' : ''
            }`}
          />
          <span className="hidden sm:inline">Обновить</span>
        </button>
      </div>

      {/* Discipline Switcher (Шашки | UNO) */}
      <div
        role="tablist"
        aria-label="Выбор игры для рейтинга"
        className="grid grid-cols-2 gap-1.5 rounded-2xl border border-white/10 bg-[#12131a] p-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={discipline === 'checkers'}
          onClick={() => {
            triggerHaptic('selection');
            setDiscipline('checkers');
          }}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 text-xs font-bold transition-all sm:text-sm ${
            discipline === 'checkers'
              ? 'bg-violet-600 text-white shadow-md shadow-violet-950/60'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Trophy className="h-4 w-4 shrink-0" />
          <span>Шашки</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={discipline === 'uno'}
          onClick={() => {
            triggerHaptic('selection');
            setDiscipline('uno');
          }}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 text-xs font-bold transition-all sm:text-sm ${
            discipline === 'uno'
              ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-md shadow-violet-950/60'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <UnoCardIcon className="h-5 w-5" />
          <span>UNO</span>
        </button>
      </div>

      {discipline === 'uno' ? (
        <>
          {unoError && (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-xs font-semibold text-rose-300">
              <span>{unoError}</span>
              <button
                type="button"
                onClick={onFetchUnoLeaderboard}
                className="rounded-lg bg-rose-500/25 px-3 py-1.5 text-white hover:bg-rose-500/40"
              >
                Повторить
              </button>
            </div>
          )}

          {unoLoading && !unoLeaderboard ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#12131a] py-16 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-violet-400" />
              <p className="mt-3 text-xs font-medium text-slate-400">
                Загрузка рейтинга UNO...
              </p>
            </div>
          ) : (
            (() => {
              const unoEntries = unoLeaderboard?.entries ?? [];
              const myUno = unoLeaderboard?.currentUser ?? null;
              const unoTop3 = unoEntries.slice(0, 3);
              return (
                <>
                  {myUno && (
                    <section
                      aria-label="Ваша позиция в UNO"
                      className="rounded-2xl border border-indigo-500/40 bg-gradient-to-r from-indigo-600/20 via-[#151725] to-[#12131a] p-4"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="font-mono-tabular flex h-10 min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-indigo-600 px-2 text-sm font-extrabold text-white">
                            #{myUno.rank}
                          </div>
                          <PlayerAvatar
                            displayName={myUno.displayName}
                            avatarUrl={myUno.avatarUrl}
                            size="md"
                            online={myUno.online}
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-white">
                              {myUno.displayName}{' '}
                              <span className="text-xs font-semibold text-violet-300">
                                (Вы)
                              </span>
                            </p>
                            <p className="font-mono-tabular truncate text-xs text-slate-300">
                              @{myUno.username} · {myUno.wins} поб. · {myUno.winRate}%
                            </p>
                          </div>
                        </div>
                        <div className="text-right">
                          <p className="font-mono-tabular text-sm font-extrabold text-amber-300">
                            {myUno.unoRating} UNO
                          </p>
                          <p className="font-mono-tabular text-[11px] text-slate-400">
                            {myUno.totalPoints} очк.
                          </p>
                        </div>
                      </div>
                    </section>
                  )}

                  {unoTop3.length > 0 && (
                    <section aria-label="Тройка лидеров UNO">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        {[0, 1, 2].map((idx) => {
                          const style = PODIUM_STYLES[idx];
                          const entry = unoTop3[idx];
                          const Icon = style.Icon;
                          if (!entry) {
                            return (
                              <div
                                key={`uno_empty_${idx}`}
                                className={`flex flex-col items-center justify-center rounded-2xl border p-5 text-center opacity-60 ${style.cardClass}`}
                              >
                                <Icon className={`h-6 w-6 ${style.accentText}`} />
                                <p className="mt-2 text-xs font-bold text-slate-300">
                                  {idx + 1} место · {style.title}
                                </p>
                                <p className="mt-0.5 text-[11px] text-slate-500">
                                  Место свободно
                                </p>
                              </div>
                            );
                          }
                          const isMe = entry.playerId === currentPlayerId;
                          return (
                            <div
                              key={entry.playerId}
                              className={`flex flex-col justify-between rounded-2xl border p-4 ${style.cardClass} ${
                                isMe ? 'ring-1 ring-violet-400' : ''
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span
                                  className={`font-mono-tabular inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-extrabold ${style.badgeClass}`}
                                >
                                  <Icon className="h-3.5 w-3.5" />
                                  <span>#{entry.rank} · {style.title}</span>
                                </span>
                                <span
                                  className={`text-[11px] font-semibold ${
                                    entry.online ? 'text-emerald-400' : 'text-slate-500'
                                  }`}
                                >
                                  {entry.online ? 'В сети' : 'Офлайн'}
                                </span>
                              </div>
                              <div className="mt-4 flex items-center gap-3">
                                <PlayerAvatar
                                  displayName={entry.displayName}
                                  avatarUrl={entry.avatarUrl}
                                  size="lg"
                                  ringClassName={style.ringClass}
                                  online={entry.online}
                                />
                                <div className="min-w-0">
                                  <p className="truncate font-display text-base font-bold text-white">
                                    {entry.displayName}
                                  </p>
                                  <p className="truncate text-xs text-slate-300">
                                    @{entry.username}
                                  </p>
                                </div>
                              </div>
                              <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3">
                                <div>
                                  <p className="text-[11px] text-slate-400">Рейтинг UNO</p>
                                  <p
                                    className={`font-mono-tabular text-lg font-extrabold ${style.accentText}`}
                                  >
                                    {entry.unoRating}
                                  </p>
                                </div>
                                <div className="text-right">
                                  <p className="text-[11px] text-slate-400">Очки и победы</p>
                                  <p className="font-mono-tabular text-xs font-bold text-white">
                                    {entry.wins} поб. · {entry.totalPoints} очк.
                                  </p>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  <section className="rounded-2xl border border-white/10 bg-[#12131a]">
                    <div className="flex items-center justify-between border-b border-white/8 px-4 py-3.5 sm:px-5">
                      <div className="flex items-center gap-2">
                        <UnoCardIcon className="h-5 w-5" />
                        <h2 className="font-display text-sm font-bold text-white sm:text-base">
                          Топ-100 игроков UNO
                        </h2>
                      </div>
                      <span className="font-mono-tabular text-xs text-slate-400">
                        Игроков: {unoEntries.length}
                      </span>
                    </div>

                    {unoEntries.length === 0 ? (
                      <p className="px-4 py-10 text-center text-sm text-slate-400">
                        Сыграйте первую партию в UNO, чтобы занять место в таблице лидеров! В рейтинге участвуют только реальные игроки.
                      </p>
                    ) : (
                      <div className="divide-y divide-white/8">
                        {unoEntries.map((entry) => {
                          const isMe = entry.playerId === currentPlayerId;
                          return (
                            <div
                              key={entry.playerId}
                              className={`flex items-center justify-between gap-3 px-4 py-3 sm:px-5 ${
                                isMe ? 'bg-indigo-600/12' : ''
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <span className="font-mono-tabular flex h-8 min-w-[36px] shrink-0 items-center justify-center rounded-lg bg-[#1b1d28] px-1.5 text-xs font-extrabold text-slate-300">
                                  #{entry.rank}
                                </span>
                                <PlayerAvatar
                                  displayName={entry.displayName}
                                  avatarUrl={entry.avatarUrl}
                                  size="sm"
                                  online={entry.online}
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <p className="truncate text-sm font-bold text-white">
                                      {entry.displayName}
                                    </p>
                                    {isMe && (
                                      <span className="text-xs font-bold text-violet-400">
                                        (Вы)
                                      </span>
                                    )}
                                  </div>
                                  <p className="font-mono-tabular truncate text-xs text-slate-400">
                                    @{entry.username} · {entry.wins} поб. · {entry.winRate}%
                                  </p>
                                </div>
                              </div>
                              <div className="text-right">
                                <p className="font-mono-tabular text-sm font-extrabold text-amber-300">
                                  {entry.unoRating} UNO
                                </p>
                                <p className="font-mono-tabular text-[11px] text-slate-400">
                                  {entry.totalPoints} очк. · серия {entry.bestStreak}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </>
              );
            })()
          )}
        </>
      ) : (
        <>
          {/* Checkers Category Switcher */}
          <div
            role="tablist"
            aria-label="Категория рейтинга"
            className="grid grid-cols-3 gap-1.5 rounded-2xl border border-white/10 bg-[#12131a] p-1.5"
          >
            {CATEGORIES.map(({ id, label, Icon }) => {
              const active = category === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    triggerHaptic('selection');
                    setCategory(id);
                  }}
                  className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold transition-all sm:text-sm ${
                    active
                      ? 'bg-violet-600 text-white shadow-md shadow-violet-950/60'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

      {/* Error State */}
      {error && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-xs font-semibold text-rose-300">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => onFetchLeaderboard(category)}
            className="rounded-lg bg-rose-500/25 px-3 py-1.5 text-white hover:bg-rose-500/40"
          >
            Повторить
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && !data ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#12131a] py-16 text-center">
          <Loader2 className="h-7 w-7 animate-spin text-violet-400" />
          <p className="mt-3 text-xs font-medium text-slate-400">
            Загрузка таблицы лидеров...
          </p>
        </div>
      ) : (
        <>
          {/* Current User Position Highlight (especially prominent if outside Top 100 or anytime) */}
          {currentUser && (
            <section
              aria-label="Ваша позиция в рейтинге"
              className="rounded-2xl border border-violet-500/40 bg-gradient-to-r from-violet-600/20 via-[#151725] to-[#12131a] p-4"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="font-mono-tabular flex h-10 min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-violet-600 px-2 text-sm font-extrabold text-white">
                    #{currentUser.rank}
                  </div>
                  <PlayerAvatar
                    displayName={currentUser.displayName}
                    avatarUrl={currentUser.avatarUrl}
                    size="md"
                    online={currentUser.online}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-white">
                      {currentUser.displayName}{' '}
                      <span className="text-xs font-semibold text-violet-300">
                        (Вы)
                      </span>
                    </p>
                    <p className="font-mono-tabular truncate text-xs text-slate-300">
                      @{currentUser.username} · {currentUser.wins} поб. ·{' '}
                      {currentUser.winRate}% побед
                    </p>
                  </div>
                </div>
                {renderMetric(currentUser)}
              </div>
              {!currentUserInList && (
                <p className="mt-2 text-[11px] text-violet-200/80">
                  Вы сейчас за пределами Топ-100 — продолжайте побеждать, чтобы подняться выше!
                </p>
              )}
            </section>
          )}

          {/* Top 3 Podium */}
          {top3.length > 0 && (
            <section aria-label="Тройка лидеров">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {[0, 1, 2].map((idx) => {
                  const style = PODIUM_STYLES[idx];
                  const entry = top3[idx];
                  const Icon = style.Icon;
                  if (!entry) {
                    return (
                      <div
                        key={idx}
                        className={`flex flex-col items-center justify-center rounded-2xl border p-5 text-center opacity-60 ${style.cardClass}`}
                      >
                        <Icon className={`h-6 w-6 ${style.accentText}`} />
                        <p className="mt-2 text-xs font-bold text-slate-300">
                          {idx + 1} место · {style.title}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          Место свободно
                        </p>
                      </div>
                    );
                  }

                  const isMe = entry.playerId === currentPlayerId;
                  return (
                    <div
                      key={entry.playerId}
                      className={`flex flex-col justify-between rounded-2xl border p-4 ${style.cardClass} ${
                        isMe ? 'ring-1 ring-violet-400' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={`font-mono-tabular inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-extrabold ${style.badgeClass}`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                          <span>#{entry.rank} · {style.title}</span>
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            entry.online ? 'text-emerald-400' : 'text-slate-500'
                          }`}
                        >
                          {entry.online ? 'В сети' : 'Офлайн'}
                        </span>
                      </div>

                      <div className="mt-4 flex items-center gap-3">
                        <PlayerAvatar
                          displayName={entry.displayName}
                          avatarUrl={entry.avatarUrl}
                          size="lg"
                          ringClassName={style.ringClass}
                          online={entry.online}
                        />
                        <div className="min-w-0">
                          <p className="truncate font-display text-base font-bold text-white">
                            {entry.displayName}
                          </p>
                          <p className="truncate text-xs text-slate-300">
                            @{entry.username}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3">
                        <div>
                          <p className="text-[11px] text-slate-400">
                            {category === 'weekly' ? 'Очки недели' : 'Рейтинг ELO'}
                          </p>
                          <p
                            className={`font-mono-tabular text-lg font-extrabold ${style.accentText}`}
                          >
                            {category === 'weekly'
                              ? entry.weeklyPoints ?? 0
                              : entry.rating}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-[11px] text-slate-400">Статистика</p>
                          <p className="font-mono-tabular text-xs font-bold text-white">
                            {entry.wins} поб. · {entry.winRate}%
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Empty CTA for Friends Leaderboard */}
          {category === 'friends' && entries.length <= 1 && (
            <div className="flex flex-col items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#12131a] p-5 text-center sm:flex-row sm:text-left">
              <div>
                <p className="text-sm font-bold text-white">
                  Сравните свой рейтинг с друзьями
                </p>
                <p className="mt-0.5 text-xs text-slate-400">
                  Добавьте друзей по никнейму или ID, чтобы соревноваться в закрытой таблице лидеров.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  onOpenFriendsSearch();
                }}
                className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white hover:bg-violet-500"
              >
                <UserPlus className="h-4 w-4" />
                <span>Найти друзей</span>
              </button>
            </div>
          )}

          {/* Full Ranking List */}
          <section aria-label="Полный список игроков" className="rounded-2xl border border-white/10 bg-[#12131a]">
            <div className="flex items-center justify-between border-b border-white/8 px-4 py-3.5 sm:px-5">
              <div className="flex items-center gap-2">
                <Trophy className="h-4 w-4 text-violet-400" />
                <h2 className="font-display text-sm font-bold text-white sm:text-base">
                  {category === 'global'
                    ? 'Топ-100 мира'
                    : category === 'friends'
                      ? 'Рейтинг среди друзей'
                      : 'Лучшие за последние 7 дней'}
                </h2>
              </div>
              <span className="font-mono-tabular text-xs text-slate-400">
                Игроков: {entries.length}
              </span>
            </div>

            {entries.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-slate-400">
                В рейтинге отображаются только реальные подтверждённые игроки Telegram.
              </p>
            ) : (
              <div className="divide-y divide-white/8">
                {entries.map((entry) => {
                  const isMe = entry.playerId === currentPlayerId;
                  const rankBadgeClass =
                    entry.rank === 1
                      ? 'bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/40'
                      : entry.rank === 2
                        ? 'bg-slate-300/20 text-slate-200 ring-1 ring-slate-300/40'
                        : entry.rank === 3
                          ? 'bg-orange-600/20 text-amber-400 ring-1 ring-amber-600/40'
                          : 'bg-[#1b1d28] text-slate-300';

                  return (
                    <div
                      key={entry.playerId}
                      className={`flex items-center justify-between gap-3 px-4 py-3 sm:px-5 ${
                        isMe ? 'bg-violet-600/12' : ''
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={`font-mono-tabular flex h-8 min-w-[36px] shrink-0 items-center justify-center rounded-lg px-1.5 text-xs font-extrabold ${rankBadgeClass}`}
                        >
                          #{entry.rank}
                        </span>

                        <PlayerAvatar
                          displayName={entry.displayName}
                          avatarUrl={entry.avatarUrl}
                          size="sm"
                          online={entry.online}
                        />

                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-sm font-bold text-white">
                              {entry.displayName}
                            </p>
                            {isMe && (
                              <span className="text-xs font-bold text-violet-400">
                                (Вы)
                              </span>
                            )}
                          </div>
                          <p className="font-mono-tabular truncate text-xs text-slate-400">
                            @{entry.username} · {entry.wins} поб. · {entry.winRate}%
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-3">
                        {renderMetric(entry)}
                        {category === 'friends' && !isMe && (
                          <button
                            type="button"
                            disabled={!wsConnected}
                            onClick={() => {
                              triggerHaptic('move');
                              onChallengeFriend(entry.playerId);
                            }}
                            title="Вызвать на партию в шашки"
                            className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-violet-600/25 px-3 text-xs font-bold text-violet-200 ring-1 ring-violet-500/40 hover:bg-violet-600 hover:text-white disabled:opacity-45"
                          >
                            <Swords className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">Вызвать</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
        </>
      )}
    </main>
  );
}
