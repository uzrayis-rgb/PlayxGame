import { useEffect, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Gift,
  Loader2,
  Search,
  Share2,
  Swords,
  Trash2,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  FriendInfo,
  FriendRequestInfo,
  PlayerSearchResult,
  ReferralCompetitionData,
  UserProfile,
} from '../shared/types';
import { PlayerAvatar } from './PlayerAvatar';
import { ReferralCompetitionCard } from './ReferralCompetitionCard';
import {
  shareTelegramReferralLink,
  triggerHaptic,
} from '../services/telegram';

interface FriendsViewProps {
  profile: UserProfile | null;
  referralCompetition: ReferralCompetitionData | null;
  friends: FriendInfo[];
  incomingRequests: FriendRequestInfo[];
  outgoingRequests: FriendRequestInfo[];
  loading: boolean;
  error: string | null;
  wsConnected: boolean;
  onRefreshFriends: () => void;
  onSearchPlayers: (query: string) => Promise<PlayerSearchResult[]>;
  onSendFriendRequest: (targetPlayerId: string) => Promise<void>;
  onRespondFriendRequest: (requestId: string, accept: boolean) => Promise<void>;
  onRemoveFriend: (friendId: string) => Promise<void>;
  onChallengeFriend: (targetPlayerId: string) => void;
}

export function FriendsView({
  profile,
  referralCompetition,
  friends,
  incomingRequests,
  outgoingRequests,
  loading,
  error,
  wsConnected,
  onRefreshFriends,
  onSearchPlayers,
  onSendFriendRequest,
  onRespondFriendRequest,
  onRemoveFriend,
  onChallengeFriend,
}: FriendsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PlayerSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<'list' | 'ranking'>('list');
  const [copiedInvite, setCopiedInvite] = useState(false);

  useEffect(() => {
    onRefreshFriends();
  }, [onRefreshFriends]);

  // Debounced live search when query changes
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length === 0) {
      setSearchResults([]);
      setHasSearched(false);
      return;
    }

    const timer = window.setTimeout(async () => {
      setSearching(true);
      setActionError(null);
      try {
        const res = await onSearchPlayers(trimmed);
        setSearchResults(res);
        setHasSearched(true);
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : 'Ошибка поиска игроков',
        );
      } finally {
        setSearching(false);
      }
    }, 280);

    return () => window.clearTimeout(timer);
  }, [searchQuery, onSearchPlayers]);

  const handleManualSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    if (!trimmed) return;
    triggerHaptic('selection');
    setSearching(true);
    setActionError(null);
    try {
      const res = await onSearchPlayers(trimmed);
      setSearchResults(res);
      setHasSearched(true);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Ошибка поиска игроков',
      );
    } finally {
      setSearching(false);
    }
  };

  const handleSendRequest = async (player: PlayerSearchResult) => {
    triggerHaptic('move');
    setBusyId(player.playerId);
    setActionError(null);
    setActionSuccess(null);
    try {
      await onSendFriendRequest(player.playerId);
      setSearchResults((prev) =>
        prev.map((item) =>
          item.playerId === player.playerId
            ? { ...item, relationship: 'outgoing_pending' }
            : item,
        ),
      );
      setActionSuccess(`Заявка отправлена игроку ${player.displayName}`);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Не удалось отправить заявку',
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRespond = async (requestId: string, accept: boolean) => {
    triggerHaptic('move');
    setBusyId(requestId);
    setActionError(null);
    setActionSuccess(null);
    try {
      await onRespondFriendRequest(requestId, accept);
      setActionSuccess(
        accept ? 'Игрок добавлен в друзья!' : 'Заявка отклонена.',
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Не удалось обработать заявку',
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmRemove = async (friendId: string) => {
    triggerHaptic('selection');
    setBusyId(friendId);
    setActionError(null);
    try {
      await onRemoveFriend(friendId);
      setConfirmRemoveId(null);
      setActionSuccess('Друг удалён из списка.');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Не удалось удалить друга',
      );
    } finally {
      setBusyId(null);
    }
  };

  // Friends Leaderboard combined list (friends + current user sorted by rating)
  const friendsRanking = (() => {
    const combined: Array<{
      playerId: string;
      displayName: string;
      username: string;
      avatarUrl: string | null;
      rating: number;
      wins: number;
      winRate: number;
      online: boolean;
      isMe: boolean;
    }> = friends.map((f) => ({
      playerId: f.playerId,
      displayName: f.displayName,
      username: f.username,
      avatarUrl: f.avatarUrl,
      rating: f.rating,
      wins: f.wins,
      winRate: f.winRate,
      online: f.online,
      isMe: false,
    }));

    if (profile) {
      combined.push({
        playerId: profile.playerId,
        displayName: profile.displayName,
        username: profile.username,
        avatarUrl: profile.avatarUrl,
        rating: profile.rating,
        wins: profile.wins,
        winRate: profile.winRate,
        online: wsConnected,
        isMe: true,
      });
    }

    return combined.sort((a, b) => {
      if (b.rating !== a.rating) return b.rating - a.rating;
      return b.wins - a.wins;
    });
  })();

  const onlineCount = friends.filter((f) => f.online).length;

  return (
    <main
      className="mx-auto w-full max-w-5xl space-y-5 px-4 pt-5 sm:px-6"
      style={{ paddingBottom: 'calc(5.75rem + var(--safe-bottom))' }}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-white">
            Друзья и дуэли
          </h1>
          <p className="text-xs text-slate-400">
            Друзей: {friends.length} · В сети: {onlineCount}
            {profile ? ` · Ваш ID: ${profile.publicId}` : ''}
          </p>
        </div>

        <div className="flex rounded-xl border border-white/10 bg-[#12131a] p-1">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              setSubTab('list');
            }}
            className={`flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors ${
              subTab === 'list'
                ? 'bg-violet-600 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>Список</span>
          </button>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              setSubTab('ranking');
            }}
            className={`flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors ${
              subTab === 'ranking'
                ? 'bg-violet-600 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Trophy className="h-3.5 w-3.5" />
            <span>Рейтинг друзей</span>
          </button>
        </div>
      </div>

      {/* Personal Friend Referral Banner */}
      {profile && (
        <section
          aria-label="Приглашение друзей"
          className="rounded-2xl border border-violet-500/30 bg-gradient-to-r from-[#17192c] via-[#131522] to-[#12131a] p-4 sm:p-5"
        >
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-600/20 text-violet-300 ring-1 ring-violet-400/30">
                <Gift className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-base font-bold text-white">
                  Приглашай друзей в PLAYX GAME
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  По вашей личной ссылке приглашено друзей:{' '}
                  <span className="font-mono-tabular font-bold text-white">
                    {profile.referralStats?.totalInvited ?? 0}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  triggerHaptic('move');
                  const url =
                    profile.referralLink ||
                    `${window.location.origin}/?startapp=${encodeURIComponent(profile.referralCode)}`;
                  if (shareTelegramReferralLink(url)) return;
                  if (typeof navigator !== 'undefined' && navigator.share) {
                    try {
                      await navigator.share({
                        title: 'PLAYX GAME',
                        text: 'Присоединяйся ко мне в PLAYX GAME!',
                        url,
                      });
                      return;
                    } catch {
                      // Fall back to copy
                    }
                  }
                  try {
                    await navigator.clipboard.writeText(url);
                    setCopiedInvite(true);
                    setActionSuccess('Персональная ссылка скопирована!');
                    window.setTimeout(() => setCopiedInvite(false), 2000);
                  } catch {
                    // Ignore
                  }
                }}
                className="flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-4 text-xs font-extrabold text-white shadow-md shadow-violet-950/60 hover:from-violet-500 hover:to-indigo-500 sm:flex-initial"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span>ПРИГЛАСИТЬ ДРУЗЕЙ</span>
              </button>

              <button
                type="button"
                aria-label="Скопировать ссылку-приглашение"
                onClick={async () => {
                  triggerHaptic('selection');
                  const url =
                    profile.referralLink ||
                    `${window.location.origin}/?startapp=${encodeURIComponent(profile.referralCode)}`;
                  try {
                    await navigator.clipboard.writeText(url);
                    setCopiedInvite(true);
                    setActionSuccess('Персональная ссылка скопирована!');
                    window.setTimeout(() => setCopiedInvite(false), 2000);
                  } catch {
                    // Ignore
                  }
                }}
                className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#1a1c28] px-3 text-xs font-semibold text-slate-200 hover:bg-white/10"
              >
                {copiedInvite ? (
                  <Check className="h-4 w-4 text-emerald-400" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Referral Competition & Admin Prizes */}
      <ReferralCompetitionCard
        competition={referralCompetition}
        currentPlayerId={profile?.playerId}
      />

      {/* Search Bar */}
      <section aria-label="Поиск игроков" className="rounded-2xl border border-white/10 bg-[#12131a] p-4">
        <form onSubmit={handleManualSearch} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по @никнейму, имени или ID (напр. PX-123456)"
              aria-label="Поиск игрока по имени или ID"
              className="min-h-[46px] w-full rounded-xl border border-white/10 bg-[#0b0c11] pr-9 pl-10 text-sm text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Очистить поиск"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={searching || !searchQuery.trim()}
            className="flex min-h-[46px] shrink-0 items-center justify-center rounded-xl bg-violet-600 px-4 text-xs font-bold text-white hover:bg-violet-500 disabled:opacity-45"
          >
            {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Найти'}
          </button>
        </form>

        {/* Search Results */}
        {hasSearched && (
          <div className="mt-4 space-y-2 border-t border-white/8 pt-3.5">
            <p className="text-xs font-semibold text-slate-400">
              Результаты поиска ({searchResults.length})
            </p>
            {searchResults.length === 0 ? (
              <p className="py-3 text-center text-xs text-slate-400">
                Игроки по вашему запросу не найдены. Проверьте никнейм или ID.
              </p>
            ) : (
              <div className="space-y-2">
                {searchResults.map((user) => (
                  <div
                    key={user.playerId}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-white/8 bg-[#181a24] p-3 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <PlayerAvatar
                        displayName={user.displayName}
                        avatarUrl={user.avatarUrl}
                        size="md"
                        online={user.online}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-white">
                          {user.displayName}
                        </p>
                        <p className="font-mono-tabular truncate text-xs text-slate-400">
                          @{user.username} · {user.publicId} · {user.rating} ELO (#
                          {user.globalRank})
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0">
                      {user.relationship === 'friend' ? (
                        <span className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-500/15 px-3 text-xs font-bold text-emerald-300">
                          <UserCheck className="h-3.5 w-3.5" />
                          <span>В друзьях</span>
                        </span>
                      ) : user.relationship === 'outgoing_pending' ? (
                        <span className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-white/5 px-3 text-xs font-semibold text-slate-300">
                          <Clock className="h-3.5 w-3.5" />
                          <span>Заявка отправлена</span>
                        </span>
                      ) : user.relationship === 'incoming_pending' ? (
                        <span className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-amber-500/15 px-3 text-xs font-bold text-amber-300">
                          Входящая заявка
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === user.playerId}
                          onClick={() => handleSendRequest(user)}
                          className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-3.5 text-xs font-bold text-white hover:bg-violet-500 disabled:opacity-50 sm:w-auto"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          <span>Добавить в друзья</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Feedback Alerts */}
      {(actionError || error) && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-xs font-semibold text-rose-300"
        >
          {actionError || error}
        </div>
      )}
      {actionSuccess && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-xs font-semibold text-emerald-300">
          {actionSuccess}
        </div>
      )}

      {/* Pending Friend Requests */}
      {(incomingRequests.length > 0 || outgoingRequests.length > 0) && (
        <section
          aria-label="Заявки в друзья"
          className="rounded-2xl border border-violet-500/30 bg-[#12131a] p-4 sm:p-5"
        >
          <h2 className="mb-3 font-display text-base font-bold text-white">
            Заявки в друзья
          </h2>

          {incomingRequests.length > 0 && (
            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-violet-300">
                Входящие ({incomingRequests.length})
              </p>
              {incomingRequests.map((req) => (
                <div
                  key={req.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-white/10 bg-[#181a24] p-3 sm:flex-row sm:items-center"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <PlayerAvatar
                      displayName={req.fromDisplayName}
                      avatarUrl={req.fromAvatarUrl}
                      size="md"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-white">
                        {req.fromDisplayName}
                      </p>
                      <p className="font-mono-tabular truncate text-xs text-slate-400">
                        @{req.fromUsername} · {req.fromPublicId} · {req.fromRating} ELO
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      disabled={busyId === req.id}
                      onClick={() => handleRespond(req.id, true)}
                      className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50 sm:flex-initial"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>Принять</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === req.id}
                      onClick={() => handleRespond(req.id, false)}
                      className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#232635] px-3.5 text-xs font-semibold text-slate-200 hover:bg-rose-600/30 disabled:opacity-50 sm:flex-initial"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Отклонить</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {outgoingRequests.length > 0 && (
            <div className={incomingRequests.length > 0 ? 'mt-4 space-y-2' : 'space-y-2'}>
              <p className="text-xs font-semibold text-slate-400">
                Отправленные ({outgoingRequests.length})
              </p>
              {outgoingRequests.map((req) => (
                <div
                  key={req.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#181a24] px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <PlayerAvatar
                      displayName={req.toDisplayName}
                      avatarUrl={req.toAvatarUrl}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-white">
                        {req.toDisplayName}
                      </p>
                      <p className="font-mono-tabular truncate text-[11px] text-slate-400">
                        @{req.toUsername} · {req.toRating} ELO
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
                    <Clock className="h-3.5 w-3.5" />
                    <span>Ожидание</span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Main Sub-View: Friends List OR Friends Leaderboard */}
      {subTab === 'list' ? (
        <section
          aria-label="Список друзей"
          className="rounded-2xl border border-white/10 bg-[#12131a] p-4 sm:p-5"
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-white sm:text-lg">
              Ваши друзья
            </h2>
            {loading && <Loader2 className="h-4 w-4 animate-spin text-violet-400" />}
          </div>

          {friends.length === 0 ? (
            <div className="rounded-xl border border-white/8 bg-[#181a24] p-8 text-center">
              <Users className="mx-auto h-8 w-8 text-slate-500" />
              <p className="mt-3 text-sm font-semibold text-slate-200">
                У вас пока нет добавленных друзей
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Введите никнейм или ID игрока в поиске выше, чтобы отправить заявку и играть вместе.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {friends.map((friend) => {
                const confirming = confirmRemoveId === friend.playerId;
                return (
                  <div
                    key={friend.playerId}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-white/8 bg-[#181a24] p-3.5 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <PlayerAvatar
                        displayName={friend.displayName}
                        avatarUrl={friend.avatarUrl}
                        size="md"
                        online={friend.online}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-bold text-white">
                            {friend.displayName}
                          </p>
                          <span
                            className={`text-[11px] font-semibold ${
                              friend.online ? 'text-emerald-400' : 'text-slate-500'
                            }`}
                          >
                            {friend.online ? 'В сети' : 'Не в сети'}
                          </span>
                        </div>
                        <p className="font-mono-tabular truncate text-xs text-slate-400">
                          @{friend.username} · {friend.rating} ELO · Место #
                          {friend.globalRank} · {friend.wins} поб.
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {confirming ? (
                        <>
                          <button
                            type="button"
                            disabled={busyId === friend.playerId}
                            onClick={() => handleConfirmRemove(friend.playerId)}
                            className="min-h-[40px] rounded-xl bg-rose-600 px-3 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-50"
                          >
                            Удалить?
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveId(null)}
                            className="min-h-[40px] rounded-xl bg-[#242736] px-3 text-xs font-semibold text-slate-200 hover:bg-white/10"
                          >
                            Отмена
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={!wsConnected}
                            onClick={() => {
                              triggerHaptic('move');
                              onChallengeFriend(friend.playerId);
                            }}
                            className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-3.5 text-xs font-bold text-white hover:bg-violet-500 disabled:opacity-50 sm:flex-initial"
                          >
                            <Swords className="h-3.5 w-3.5" />
                            <span>Вызвать в шашки</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveId(friend.playerId)}
                            aria-label={`Удалить ${friend.displayName} из друзей`}
                            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-white/10 bg-[#222534] text-slate-400 transition-colors hover:border-rose-500/40 hover:text-rose-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <section
          aria-label="Рейтинг друзей"
          className="rounded-2xl border border-white/10 bg-[#12131a]"
        >
          <div className="flex items-center justify-between border-b border-white/8 px-4 py-3.5 sm:px-5">
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 text-amber-400" />
              <h2 className="font-display text-base font-bold text-white">
                Рейтинг среди друзей
              </h2>
            </div>
            <span className="font-mono-tabular text-xs text-slate-400">
              Участников: {friendsRanking.length}
            </span>
          </div>

          <div className="divide-y divide-white/8">
            {friendsRanking.map((item, idx) => (
              <div
                key={item.playerId}
                className={`flex items-center justify-between gap-3 px-4 py-3 sm:px-5 ${
                  item.isMe ? 'bg-violet-600/12' : ''
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`font-mono-tabular flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold ${
                      idx === 0
                        ? 'bg-amber-400 text-stone-950'
                        : idx === 1
                          ? 'bg-slate-200 text-slate-950'
                          : idx === 2
                            ? 'bg-amber-700 text-amber-50'
                            : 'bg-[#1b1d28] text-slate-300'
                    }`}
                  >
                    #{idx + 1}
                  </span>
                  <PlayerAvatar
                    displayName={item.displayName}
                    avatarUrl={item.avatarUrl}
                    size="sm"
                    online={item.online}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-white">
                      {item.displayName}{' '}
                      {item.isMe && (
                        <span className="text-xs font-bold text-violet-400">
                          (Вы)
                        </span>
                      )}
                    </p>
                    <p className="font-mono-tabular truncate text-xs text-slate-400">
                      {item.wins} поб. · {item.winRate}% побед
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-3">
                  <span className="font-mono-tabular text-sm font-extrabold text-amber-300">
                    {item.rating} ELO
                  </span>
                  {!item.isMe && (
                    <button
                      type="button"
                      disabled={!wsConnected}
                      onClick={() => {
                        triggerHaptic('move');
                        onChallengeFriend(item.playerId);
                      }}
                      className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-violet-600/25 px-3 text-xs font-bold text-violet-200 ring-1 ring-violet-500/40 hover:bg-violet-600 hover:text-white disabled:opacity-45"
                    >
                      <Swords className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Вызвать</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
