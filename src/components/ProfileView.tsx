import {
  Award,
  Check,
  Copy,
  Edit3,
  Flame,
  Gift,
  History,
  Lock,
  Share2,
  ShieldCheck,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  MatchRecord,
  ReferralCompetitionData,
  UserProfile,
} from '../shared/types';
import { AVATAR_PRESETS, PlayerAvatar } from './PlayerAvatar';
import { ReferralCompetitionCard } from './ReferralCompetitionCard';
import { UnoCardIcon } from '../games/uno/UnoCardView';
import {
  shareTelegramReferralLink,
  triggerHaptic,
} from '../services/telegram';

interface ProfileViewProps {
  profile: UserProfile;
  referralCompetition: ReferralCompetitionData | null;
  history: MatchRecord[];
  openEditInitially?: boolean;
  onClearOpenEditInitially?: () => void;
  onUpdateProfile: (updates: {
    displayName?: string;
    username?: string;
    bio?: string;
    avatarUrl?: string | null;
  }) => Promise<UserProfile>;
}

function formatMovesLabel(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} ход`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${n} хода`;
  }
  return `${n} ходов`;
}

export function ProfileView({
  profile,
  referralCompetition,
  history,
  openEditInitially = false,
  onClearOpenEditInitially,
  onUpdateProfile,
}: ProfileViewProps) {
  const [copiedId, setCopiedId] = useState(false);
  const [copiedReferral, setCopiedReferral] = useState(false);
  const [inviteHint, setInviteHint] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(openEditInitially);
  const [displayNameInput, setDisplayNameInput] = useState(profile.displayName);
  const [usernameInput, setUsernameInput] = useState(profile.username);
  const [bioInput, setBioInput] = useState(profile.bio ?? '');
  const [selectedAvatar, setSelectedAvatar] = useState<string | null>(
    profile.avatarUrl,
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (openEditInitially) {
      setDisplayNameInput(profile.displayName);
      setUsernameInput(profile.username);
      setBioInput(profile.bio ?? '');
      setSelectedAvatar(profile.avatarUrl);
      setSaveError(null);
      setEditOpen(true);
      onClearOpenEditInitially?.();
    }
  }, [
    openEditInitially,
    onClearOpenEditInitially,
    profile.avatarUrl,
    profile.bio,
    profile.displayName,
    profile.username,
  ]);

  const openEditModal = () => {
    triggerHaptic('selection');
    setDisplayNameInput(profile.displayName);
    setUsernameInput(profile.username);
    setBioInput(profile.bio ?? '');
    setSelectedAvatar(profile.avatarUrl);
    setSaveError(null);
    setEditOpen(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    triggerHaptic('move');
    setSaving(true);
    setSaveError(null);
    setSaveSuccess(null);
    try {
      await onUpdateProfile({
        displayName: displayNameInput,
        username: usernameInput,
        bio: bioInput,
        avatarUrl: selectedAvatar,
      });
      setEditOpen(false);
      setSaveSuccess('Профиль успешно обновлён');
      window.setTimeout(() => setSaveSuccess(null), 2500);
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Не удалось сохранить изменения',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCopyId = async () => {
    triggerHaptic('selection');
    try {
      await navigator.clipboard.writeText(profile.publicId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const referralUrl =
    profile.referralLink ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}/?startapp=${encodeURIComponent(profile.referralCode)}`
      : '');

  const handleCopyReferralLink = async () => {
    triggerHaptic('selection');
    if (!referralUrl) return;
    try {
      await navigator.clipboard.writeText(referralUrl);
      setCopiedReferral(true);
      setInviteHint('Персональная ссылка скопирована!');
      window.setTimeout(() => {
        setCopiedReferral(false);
        setInviteHint(null);
      }, 2200);
    } catch {
      // Ignore clipboard error
    }
  };

  const handleInviteFriends = async () => {
    triggerHaptic('move');
    if (!referralUrl) return;

    const openedTelegram = shareTelegramReferralLink(referralUrl);
    if (openedTelegram) return;

    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: 'PLAYX GAME',
          text: 'Присоединяйся ко мне в PLAYX GAME! Играй в шашки, зарабатывай очки и соревнуйся в рейтинге:',
          url: referralUrl,
        });
        return;
      } catch {
        // Fall back to clipboard copy
      }
    }

    await handleCopyReferralLink();
  };

  const referralStats = profile.referralStats ?? {
    totalInvited: 0,
    verifiedInvited: 0,
    recentInvites: [],
  };

  const achievements = profile.achievements ?? [];
  const unlockedCount = achievements.filter((a) => a.unlocked).length;

  return (
    <main
      className="mx-auto w-full max-w-5xl space-y-6 px-4 pt-5 sm:px-6"
      style={{ paddingBottom: 'calc(5.75rem + var(--safe-bottom))' }}
    >
      {/* Top Status & Edit Trigger */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-white">
            Профиль игрока
          </h1>
          <p className="text-xs text-slate-400">
            {profile.isTelegramVerified
              ? 'Аккаунт Telegram подтверждён'
              : 'Игровой профиль PLAYX GAME'}
          </p>
        </div>

        <button
          type="button"
          onClick={openEditModal}
          className="flex min-h-[42px] items-center gap-2 rounded-xl border border-violet-500/40 bg-violet-600/20 px-4 text-xs font-bold text-violet-200 transition-colors hover:bg-violet-600/30 active:scale-95"
        >
          <Edit3 className="h-3.5 w-3.5" />
          <span>Редактировать профиль</span>
        </button>
      </div>

      {saveSuccess && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-xs font-semibold text-emerald-300">
          {saveSuccess}
        </div>
      )}

      {/* Player Identity & Rating Card */}
      <section className="rounded-2xl border border-white/10 bg-[#12131a] p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
          <div className="flex items-center gap-4">
            <PlayerAvatar
              displayName={profile.displayName}
              avatarUrl={profile.avatarUrl}
              size="xl"
              rounded="xl"
              ringClassName="ring-2 ring-violet-500/60"
            />

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate font-display text-xl font-bold text-white sm:text-2xl">
                  {profile.displayName}
                </h2>
                {profile.isTelegramVerified && (
                  <ShieldCheck
                    className="h-5 w-5 shrink-0 text-violet-400"
                    aria-label="Подтверждён"
                  />
                )}
              </div>
              <p className="text-sm text-violet-300">@{profile.username}</p>

              {profile.bio && (
                <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-300">
                  {profile.bio}
                </p>
              )}

              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-400">
                <button
                  type="button"
                  onClick={handleCopyId}
                  className="inline-flex items-center gap-1.5 font-medium hover:text-white"
                >
                  <span className="font-mono-tabular">ID: {profile.publicId}</span>
                  {copiedId ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
                <span className="text-slate-600">·</span>
                <span className="font-mono-tabular font-semibold text-slate-300">
                  Место в мире:{' '}
                  {profile.globalRank > 0 ? `#${profile.globalRank}` : '— (только Telegram)'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3.5 rounded-2xl border border-violet-500/30 bg-violet-600/12 px-4 py-3.5">
            <Trophy className="h-7 w-7 text-amber-400" />
            <div>
              <p className="text-xs text-slate-300">Серверный рейтинг ELO</p>
              <p className="font-mono-tabular text-2xl font-extrabold text-white">
                {profile.rating}
              </p>
            </div>
          </div>
        </div>

        {/* Career Statistics Grid */}
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-white/8 bg-[#191b24] p-3.5">
            <p className="text-xs text-slate-400">Всего игр</p>
            <p className="font-mono-tabular mt-1 text-xl font-bold text-white">
              {profile.totalGames}
            </p>
          </div>
          <div className="rounded-xl border border-white/8 bg-[#191b24] p-3.5">
            <p className="text-xs text-slate-400">Победы</p>
            <p className="font-mono-tabular mt-1 text-xl font-bold text-emerald-400">
              {profile.wins}
            </p>
          </div>
          <div className="rounded-xl border border-white/8 bg-[#191b24] p-3.5">
            <p className="text-xs text-slate-400">Поражения</p>
            <p className="font-mono-tabular mt-1 text-xl font-bold text-rose-400">
              {profile.losses}
            </p>
          </div>
          <div className="rounded-xl border border-white/8 bg-[#191b24] p-3.5">
            <p className="text-xs text-slate-400">Ничьи</p>
            <p className="font-mono-tabular mt-1 text-xl font-bold text-slate-200">
              {profile.draws}
            </p>
          </div>
          <div className="rounded-xl border border-white/8 bg-[#191b24] p-3.5">
            <p className="text-xs text-slate-400">Процент побед</p>
            <p className="font-mono-tabular mt-1 text-xl font-bold text-violet-300">
              {profile.winRate}%
            </p>
          </div>
          <div className="rounded-xl border border-white/8 bg-[#191b24] p-3.5">
            <p className="text-xs text-slate-400">Лучшая серия</p>
            <p className="font-mono-tabular mt-1 flex items-center gap-1 text-xl font-bold text-amber-300">
              <Flame className="h-4 w-4 text-amber-400" />
              {profile.bestStreak}
            </p>
          </div>
        </div>
      </section>

      {/* UNO Statistics Card */}
      {(() => {
        const uno = profile.unoStats ?? {
          gamesPlayed: 0,
          wins: 0,
          losses: 0,
          winRate: 0,
          totalPoints: 0,
          unoRating: 1200,
          currentStreak: 0,
          bestStreak: 0,
          bestResultPoints: 0,
        };
        return (
          <section className="rounded-2xl border border-indigo-500/25 bg-[#12131a] p-5 sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <UnoCardIcon className="h-9 w-9" />
                <div>
                  <h2 className="font-display text-lg font-bold text-white">
                    Статистика UNO
                  </h2>
                  <p className="text-xs text-slate-400">
                    Карточные партии на 2–4 игрока · Официальный рейтинг UNO
                  </p>
                </div>
              </div>
              <div className="rounded-xl border border-indigo-400/30 bg-indigo-500/15 px-3.5 py-2 text-right">
                <p className="text-[11px] text-slate-300">Рейтинг UNO</p>
                <p className="font-mono-tabular text-xl font-extrabold text-amber-300">
                  {uno.unoRating}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-xl border border-white/8 bg-[#191b24] p-3.5">
                <p className="text-xs text-slate-400">Игр UNO</p>
                <p className="font-mono-tabular mt-1 text-xl font-bold text-white">
                  {uno.gamesPlayed}
                </p>
              </div>
              <div className="rounded-xl border border-white/8 bg-[#191b24] p-3.5">
                <p className="text-xs text-slate-400">Победы</p>
                <p className="font-mono-tabular mt-1 text-xl font-bold text-emerald-400">
                  {uno.wins}
                </p>
              </div>
              <div className="rounded-xl border border-white/8 bg-[#191b24] p-3.5">
                <p className="text-xs text-slate-400">Поражения</p>
                <p className="font-mono-tabular mt-1 text-xl font-bold text-rose-400">
                  {uno.losses}
                </p>
              </div>
              <div className="rounded-xl border border-white/8 bg-[#191b24] p-3.5">
                <p className="text-xs text-slate-400">Винрейт UNO</p>
                <p className="font-mono-tabular mt-1 text-xl font-bold text-violet-300">
                  {uno.winRate}%
                </p>
              </div>
              <div className="rounded-xl border border-white/8 bg-[#191b24] p-3.5">
                <p className="text-xs text-slate-400">Всего очков</p>
                <p className="font-mono-tabular mt-1 text-xl font-bold text-amber-300">
                  {uno.totalPoints}
                </p>
              </div>
              <div className="rounded-xl border border-white/8 bg-[#191b24] p-3.5">
                <p className="text-xs text-slate-400">Лучшая серия</p>
                <p className="font-mono-tabular mt-1 text-xl font-bold text-white">
                  {uno.bestStreak}
                  {uno.bestResultPoints > 0 && (
                    <span className="ml-1.5 text-xs font-semibold text-slate-400">
                      ({uno.bestResultPoints} оч.)
                    </span>
                  )}
                </p>
              </div>
            </div>
          </section>
        );
      })()}

      {/* Personal Friend Invitation & Referral Stats */}
      <section className="rounded-2xl border border-violet-500/25 bg-gradient-to-br from-[#161829] via-[#12131a] to-[#12131a] p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-violet-400/30 bg-violet-600/20 text-violet-300">
              <Gift className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-white">
                Приглашение друзей
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                Отправьте личную ссылку друзьям в Telegram. Каждый новый игрок учитывается в вашей статистике приглашений.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleInviteFriends}
            className="flex min-h-[46px] shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-5 text-xs font-extrabold tracking-wide text-white shadow-lg shadow-violet-950/60 transition-all hover:from-violet-500 hover:to-indigo-500 active:scale-[0.98]"
          >
            <Share2 className="h-4 w-4" />
            <span>ПРИГЛАСИТЬ ДРУЗЕЙ</span>
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-white/8 bg-[#181a24] p-3.5">
            <p className="text-xs text-slate-400">Приглашено друзей</p>
            <p className="font-mono-tabular mt-1 flex items-center gap-2 text-2xl font-extrabold text-white">
              <Users className="h-5 w-5 text-violet-400" />
              {referralStats.totalInvited}
            </p>
          </div>
          <div className="rounded-xl border border-white/8 bg-[#181a24] p-3.5">
            <p className="text-xs text-slate-400">Подтверждено в Telegram</p>
            <p className="font-mono-tabular mt-1 flex items-center gap-2 text-2xl font-extrabold text-emerald-400">
              <ShieldCheck className="h-5 w-5 text-emerald-400" />
              {referralStats.verifiedInvited}
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-white/10 bg-[#0b0c12] p-3">
          <p className="mb-1.5 text-[11px] font-semibold text-slate-400">
            Ваша персональная ссылка-приглашение
          </p>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={referralUrl}
              aria-label="Персональная реферальная ссылка"
              onFocus={(e) => e.currentTarget.select()}
              className="font-mono-tabular min-h-[40px] w-full rounded-lg border border-white/10 bg-[#141620] px-3 text-xs text-slate-200 focus:border-violet-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleCopyReferralLink}
              aria-label="Скопировать ссылку-приглашение"
              className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-[#1c1e2c] px-3 text-xs font-bold text-white transition-colors hover:bg-white/10"
            >
              {copiedReferral ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="hidden sm:inline text-emerald-300">Скопировано</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-slate-300" />
                  <span className="hidden sm:inline">Копировать</span>
                </>
              )}
            </button>
          </div>
          {inviteHint && (
            <p className="mt-2 text-xs font-semibold text-emerald-400">
              {inviteHint}
            </p>
          )}
        </div>

        {referralStats.recentInvites.length > 0 ? (
          <div className="mt-4">
            <p className="mb-2 text-xs font-semibold text-slate-300">
              Присоединились по вашей ссылке
            </p>
            <div className="divide-y divide-white/8 overflow-hidden rounded-xl border border-white/8 bg-[#171923]">
              {referralStats.recentInvites.map((inv, idx) => (
                <div
                  key={`${inv.username}-${inv.joinedAt}-${idx}`}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <PlayerAvatar
                      displayName={inv.displayName}
                      avatarUrl={inv.avatarUrl}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-white">
                        {inv.displayName}
                      </p>
                      <p className="truncate text-[11px] text-slate-400">
                        @{inv.username}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono-tabular shrink-0 text-[11px] text-slate-400">
                    {new Date(inv.joinedAt).toLocaleDateString('ru-RU')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="mt-3 text-xs text-slate-500">
            Пока никто не перешёл по вашей ссылке. Нажмите «ПРИГЛАСИТЬ ДРУЗЕЙ», чтобы отправить приглашение в Telegram.
          </p>
        )}
      </section>

      {/* Referral Competition & Prizes */}
      <ReferralCompetitionCard
        competition={referralCompetition}
        currentPlayerId={profile.playerId}
      />

      {/* Achievements */}
      <section className="rounded-2xl border border-white/10 bg-[#12131a] p-5 sm:p-6">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Award className="h-5 w-5 text-amber-400" />
            <h2 className="font-display text-lg font-bold text-white">
              Достижения
            </h2>
          </div>
          <span className="font-mono-tabular text-xs font-semibold text-slate-400">
            Открыто: {unlockedCount} / {achievements.length}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {achievements.map((ach) => {
            const pct = Math.min(
              100,
              Math.round((ach.progress / Math.max(1, ach.target)) * 100),
            );
            const tierColor =
              ach.tier === 'gold'
                ? 'text-amber-300'
                : ach.tier === 'silver'
                  ? 'text-slate-200'
                  : 'text-orange-300';

            return (
              <div
                key={ach.id}
                className={`rounded-xl border p-4 transition-colors ${
                  ach.unlocked
                    ? 'border-amber-400/35 bg-gradient-to-br from-amber-500/10 to-[#181a24]'
                    : 'border-white/8 bg-[#171923] opacity-80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {ach.unlocked ? (
                      <Award className={`h-4 w-4 shrink-0 ${tierColor}`} />
                    ) : (
                      <Lock className="h-4 w-4 shrink-0 text-slate-500" />
                    )}
                    <p className="text-sm font-bold text-white">{ach.title}</p>
                  </div>
                  <span className="font-mono-tabular text-[11px] font-bold text-slate-400">
                    {ach.progress}/{ach.target}
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  {ach.description}
                </p>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className={`h-full rounded-full ${
                      ach.unlocked ? 'bg-amber-400' : 'bg-violet-500'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Match History */}
      <section className="rounded-2xl border border-white/10 bg-[#12131a] p-5 sm:p-6">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-violet-400" />
            <h2 className="font-display text-lg font-bold text-white">
              История игр
            </h2>
          </div>
          <span className="font-mono-tabular text-xs text-slate-400">
            Последних матчей: {history.length}
          </span>
        </div>

        {history.length === 0 ? (
          <div className="rounded-xl border border-white/8 bg-[#191b24] p-8 text-center">
            <p className="text-sm font-medium text-slate-300">
              Завершённых матчей пока нет.
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Сыграйте рейтинговый онлайн-матч, вызовите друга или проверьте тактику против бота PLAYX, чтобы сохранить историю.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/8 overflow-hidden rounded-xl border border-white/8 bg-[#161822]">
            {history.map((m) => {
              const playedWhite = m.whitePlayerId === profile.playerId;
              const opponentName = playedWhite ? m.blackName : m.whiteName;
              const isDraw = m.winner === 'draw';
              const isWin =
                !isDraw &&
                ((playedWhite && m.winner === 'white') ||
                  (!playedWhite && m.winner === 'black'));

              const ratingDelta = playedWhite
                ? m.whiteRatingAfter - m.whiteRatingBefore
                : m.blackRatingAfter - m.blackRatingBefore;

              const modeLabel =
                m.mode === 'online_ranked'
                  ? 'Рейтинговый онлайн'
                  : m.mode === 'online_friend'
                    ? 'Матч с другом'
                    : 'Против бота';

              return (
                <div
                  key={m.id}
                  className="flex flex-col justify-between gap-2 px-4 py-3.5 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs font-bold ${
                          isDraw
                            ? 'text-slate-300'
                            : isWin
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                        }`}
                      >
                        {isDraw ? 'НИЧЬЯ' : isWin ? 'ПОБЕДА' : 'ПОРАЖЕНИЕ'}
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="truncate text-sm font-semibold text-white">
                        против {opponentName}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {modeLabel} · {m.winReason} · {formatMovesLabel(m.totalMoves)}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-4 sm:justify-end">
                    {ratingDelta !== 0 ? (
                      <span
                        className={`font-mono-tabular text-sm font-bold ${
                          ratingDelta > 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {ratingDelta > 0 ? `+${ratingDelta}` : ratingDelta} ELO
                      </span>
                    ) : (
                      <span className="font-mono-tabular text-xs text-slate-500">
                        Без рейтинга
                      </span>
                    )}
                    <span className="font-mono-tabular text-xs text-slate-500">
                      {new Date(m.createdAt).toLocaleDateString('ru-RU')}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Edit Profile Modal */}
      {editOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setEditOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-profile-title"
        >
          <div
            className="animate-modal-enter max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-white/15 bg-[#12131a] shadow-2xl sm:rounded-2xl"
            style={{ paddingBottom: 'var(--safe-bottom)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
              <h2
                id="edit-profile-title"
                className="font-display text-lg font-bold text-white"
              >
                Редактирование профиля
              </h2>
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                aria-label="Закрыть редактирование"
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl bg-white/5 text-slate-300 hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4 p-5">
              {/* Avatar Preset Picker */}
              <div>
                <span className="mb-2 block text-xs font-semibold text-slate-300">
                  Аватар игрока
                </span>
                <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-7">
                  <button
                    type="button"
                    onClick={() => setSelectedAvatar(null)}
                    className={`flex flex-col items-center gap-1 rounded-xl border p-2 text-[10px] font-semibold transition-all ${
                      selectedAvatar === null
                        ? 'border-violet-400 bg-violet-600/20 text-white'
                        : 'border-white/10 bg-[#181a24] text-slate-400'
                    }`}
                  >
                    <PlayerAvatar
                      displayName={displayNameInput || profile.displayName}
                      avatarUrl={null}
                      size="sm"
                    />
                    <span>Буквы</span>
                  </button>

                  {AVATAR_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setSelectedAvatar(preset.id)}
                      className={`flex flex-col items-center gap-1 rounded-xl border p-2 text-[10px] font-semibold transition-all ${
                        selectedAvatar === preset.id
                          ? 'border-violet-400 bg-violet-600/20 text-white'
                          : 'border-white/10 bg-[#181a24] text-slate-400'
                      }`}
                    >
                      <PlayerAvatar
                        displayName={displayNameInput || profile.displayName}
                        avatarUrl={preset.id}
                        size="sm"
                      />
                      <span className="truncate">{preset.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="edit-display-name"
                  className="mb-1.5 block text-xs font-semibold text-slate-300"
                >
                  Отображаемое имя
                </label>
                <input
                  id="edit-display-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={32}
                  value={displayNameInput}
                  onChange={(e) => setDisplayNameInput(e.target.value)}
                  className="min-h-[46px] w-full rounded-xl border border-white/10 bg-[#0b0c11] px-3.5 text-sm text-white focus:border-violet-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-username"
                  className="mb-1.5 block text-xs font-semibold text-slate-300"
                >
                  Никнейм (@username)
                </label>
                <input
                  id="edit-username"
                  type="text"
                  required
                  minLength={3}
                  maxLength={24}
                  value={usernameInput}
                  onChange={(e) =>
                    setUsernameInput(
                      e.target.value.replace(/[^a-zA-Z0-9_]/g, ''),
                    )
                  }
                  className="font-mono-tabular min-h-[46px] w-full rounded-xl border border-white/10 bg-[#0b0c11] px-3.5 text-sm text-white focus:border-violet-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  3–24 латинских символа, цифры или знак _
                </p>
              </div>

              <div>
                <label
                  htmlFor="edit-bio"
                  className="mb-1.5 block text-xs font-semibold text-slate-300"
                >
                  О себе
                </label>
                <textarea
                  id="edit-bio"
                  rows={2}
                  maxLength={140}
                  value={bioInput}
                  onChange={(e) => setBioInput(e.target.value)}
                  placeholder="Любимая стратегия или статус..."
                  className="w-full rounded-xl border border-white/10 bg-[#0b0c11] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                />
              </div>

              {saveError && (
                <p className="text-xs font-semibold text-rose-400" role="alert">
                  {saveError}
                </p>
              )}

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditOpen(false)}
                  className="min-h-[48px] flex-1 rounded-xl border border-white/10 bg-[#1a1c26] text-sm font-semibold text-slate-200 hover:bg-white/10"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[48px] flex-1 rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-500 disabled:opacity-50"
                >
                  {saving ? 'Сохранение...' : 'Сохранить'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
