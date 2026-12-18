import { useState } from 'react';
import {
  BookOpen,
  Bot,
  ChevronDown,
  ChevronRight,
  Clock,
  Crown,
  Globe,
  KeyRound,
  Play,
  PlusCircle,
  Shield,
  Swords,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  CheckersDifficulty,
  CheckersPlayMode,
  FriendInfo,
  LeaderboardEntry,
  UserProfile,
} from '../shared/types';
import {
  PLATFORM_GAMES,
  type PlatformGameDefinition,
} from '../platform/gameRegistry';
import { PlayerAvatar } from './PlayerAvatar';
import { TopLeaderboard } from './TopLeaderboard';
import { MafiaGuideModal } from './MafiaGuideModal';
import { HiddenWordGuideModal } from './HiddenWordGuideModal';
import { UnoCardIcon } from '../games/uno/UnoCardView';
import { triggerHaptic } from '../services/telegram';
import type { MainTabId } from './BottomNav';

interface HomeScreenProps {
  sessionToken: string | null;
  profile: UserProfile | null;
  leaderboard: LeaderboardEntry[];
  friends: FriendInfo[];
  pendingRequestsCount: number;
  onlinePlayers: number;
  wsConnected: boolean;
  roomError: string | null;
  onClearRoomError: () => void;
  onJoinMatchmaking: () => void;
  onCreatePrivateRoom: () => void;
  onJoinPrivateRoom: (roomCode: string) => void;
  onChallengeFriend: (targetPlayerId: string) => void;
  onStartLocalOrBot: (mode: 'bot' | 'local', difficulty: CheckersDifficulty) => void;
  onOpenUnoLobby: () => void;
  onNavigateTab: (tab: MainTabId) => void;
}

export function GameCover({ game }: { game: PlatformGameDefinition }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className="flex h-full w-full items-center justify-center"
        style={{
          background: `linear-gradient(135deg, ${game.accentHex}28, #12131a)`,
        }}
      >
        <span className="font-display text-lg font-bold tracking-tight text-white/70">
          {game.title}
        </span>
      </div>
    );
  }

  return (
    <img
      src={game.coverImage}
      alt={game.title}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
    />
  );
}

export function HomeScreen({
  sessionToken,
  profile,
  leaderboard,
  friends,
  pendingRequestsCount,
  onlinePlayers,
  wsConnected,
  roomError,
  onClearRoomError,
  onJoinMatchmaking,
  onCreatePrivateRoom,
  onJoinPrivateRoom,
  onChallengeFriend,
  onStartLocalOrBot,
  onOpenUnoLobby,
  onNavigateTab,
}: HomeScreenProps) {
  const [selectedMode, setSelectedMode] =
    useState<CheckersPlayMode>('online_ranked');
  const [difficulty, setDifficulty] = useState<CheckersDifficulty>('medium');
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [rulesExpanded, setRulesExpanded] = useState(false);
  const [comingSoonGame, setComingSoonGame] =
    useState<PlatformGameDefinition | null>(null);
  const [mafiaModalOpen, setMafiaModalOpen] = useState(false);
  const [hiddenWordModalOpen, setHiddenWordModalOpen] = useState(false);

  const checkersGame = PLATFORM_GAMES.find((g) => g.id === 'checkers')!;
  const otherGames = PLATFORM_GAMES.filter((g) => g.id !== 'checkers');
  const onlineFriends = friends.filter((f) => f.online);
  const previewFriends = (onlineFriends.length > 0 ? onlineFriends : friends).slice(0, 3);

  const handleSelectMode = (mode: CheckersPlayMode) => {
    triggerHaptic('selection');
    onClearRoomError();
    setSelectedMode(mode);
  };

  const handlePrimaryPlay = () => {
    triggerHaptic('move');
    if (selectedMode === 'online_ranked') {
      onJoinMatchmaking();
    } else if (selectedMode === 'online_friend') {
      if (roomCodeInput.trim().length >= 4) {
        onJoinPrivateRoom(roomCodeInput.trim());
      } else {
        onCreatePrivateRoom();
      }
    } else if (selectedMode === 'bot') {
      onStartLocalOrBot('bot', difficulty);
    } else {
      onStartLocalOrBot('local', 'medium');
    }
  };

  return (
    <main
      className="mx-auto w-full max-w-6xl space-y-6 px-4 pt-4 sm:space-y-7 sm:px-6 sm:pt-6"
      style={{ paddingBottom: 'calc(5.75rem + var(--safe-bottom))' }}
    >
      {/* 1. ГЕРОЙ: ИГРАТЬ В ШАШКИ */}
      <section aria-label="Играть в шашки">
        <div className="overflow-hidden rounded-3xl border border-white/10 bg-[#12131a] shadow-2xl shadow-black/50">
          <div className="grid grid-cols-1 lg:grid-cols-12 lg:items-stretch">
            {/* Cover Artwork */}
            <div className="relative aspect-[16/9] overflow-hidden lg:col-span-5 lg:aspect-auto lg:min-h-[320px]">
              <GameCover game={checkersGame} />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#12131a] via-black/35 to-transparent lg:bg-gradient-to-r lg:from-transparent lg:via-[#12131a]/30 lg:to-[#12131a]" />
              <div className="absolute top-3.5 left-3.5 flex items-center gap-2 rounded-lg bg-black/65 px-3 py-1.5 backdrop-blur-md ring-1 ring-white/15">
                <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
                <span className="font-mono-tabular text-xs font-semibold text-white">
                  {onlinePlayers} онлайн
                </span>
              </div>
              <div className="absolute bottom-3.5 left-4 right-4 lg:hidden">
                <p className="text-[11px] font-semibold tracking-wider text-violet-300 uppercase">
                  Главная арена · PLAYX GAME
                </p>
                <h1 className="font-display text-2xl font-extrabold text-white">
                  {checkersGame.title}
                </h1>
              </div>
            </div>

            {/* Interactive Play Controls */}
            <div className="flex flex-col justify-between p-4 sm:p-6 lg:col-span-7">
              <div>
                <div className="hidden items-start justify-between gap-4 lg:flex">
                  <div>
                    <p className="text-xs font-semibold tracking-wider text-violet-400 uppercase">
                      Главная арена · PLAYX GAME
                    </p>
                    <h1 className="font-display mt-1 text-3xl font-extrabold tracking-tight text-white">
                      {checkersGame.title}
                    </h1>
                  </div>
                  <div className="text-right text-xs text-slate-400">
                    <p className="font-semibold text-slate-200">
                      {checkersGame.tagline}
                    </p>
                    <p className="mt-0.5">
                      {checkersGame.playersLabel} · {checkersGame.durationLabel}
                    </p>
                  </div>
                </div>

                <p className="mt-1 text-xs leading-relaxed text-slate-400 sm:text-sm lg:mt-2">
                  {checkersGame.description}
                </p>

                {/* Mode Switcher */}
                <div className="mt-4">
                  <span className="mb-2 block text-xs font-semibold text-slate-400">
                    Выберите режим игры
                  </span>
                  <div
                    className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/8 bg-[#0b0c11] p-1.5 sm:grid-cols-4"
                    role="tablist"
                    aria-label="Режим игры в шашки"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={selectedMode === 'online_ranked'}
                      onClick={() => handleSelectMode('online_ranked')}
                      className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold whitespace-nowrap transition-all ${
                        selectedMode === 'online_ranked'
                          ? 'bg-violet-600 text-white shadow-sm shadow-violet-950/60'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Globe className="h-3.5 w-3.5 shrink-0" />
                      <span>Рейтинговый матч</span>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={selectedMode === 'online_friend'}
                      onClick={() => handleSelectMode('online_friend')}
                      className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold whitespace-nowrap transition-all ${
                        selectedMode === 'online_friend'
                          ? 'bg-violet-600 text-white shadow-sm shadow-violet-950/60'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <KeyRound className="h-3.5 w-3.5 shrink-0" />
                      <span>С другом</span>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={selectedMode === 'bot'}
                      onClick={() => handleSelectMode('bot')}
                      className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold whitespace-nowrap transition-all ${
                        selectedMode === 'bot'
                          ? 'bg-violet-600 text-white shadow-sm shadow-violet-950/60'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Bot className="h-3.5 w-3.5 shrink-0" />
                      <span>Против бота</span>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={selectedMode === 'local'}
                      onClick={() => handleSelectMode('local')}
                      className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold whitespace-nowrap transition-all ${
                        selectedMode === 'local'
                          ? 'bg-violet-600 text-white shadow-sm shadow-violet-950/60'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Users className="h-3.5 w-3.5 shrink-0" />
                      <span>На одном экране</span>
                    </button>
                  </div>
                </div>

                {/* Mode-Specific Controls */}
                {selectedMode === 'online_ranked' && (
                  <div className="mt-3.5 rounded-xl border border-white/8 bg-[#191b24] p-3 text-xs leading-relaxed text-slate-300">
                    Автоматический подбор живого соперника. Серверная проверка ходов, таймер 5:00 + 3 сек. и официальное обновление рейтинга ELO.
                  </div>
                )}

                {selectedMode === 'online_friend' && (
                  <div className="mt-3.5 space-y-2">
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('move');
                          onCreatePrivateRoom();
                        }}
                        disabled={!wsConnected}
                        className="flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl border border-violet-500/40 bg-violet-600/20 px-4 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-600/30 active:scale-[0.98] disabled:opacity-50"
                      >
                        <PlusCircle className="h-4 w-4 shrink-0" />
                        <span>Создать комнату</span>
                      </button>

                      <div className="flex flex-1 gap-2">
                        <input
                          type="text"
                          value={roomCodeInput}
                          onChange={(e) => {
                            onClearRoomError();
                            setRoomCodeInput(
                              e.target.value
                                .toUpperCase()
                                .replace(/[^A-Z0-9]/g, '')
                                .slice(0, 6),
                            );
                          }}
                          placeholder="Код (напр. PX4A9K)"
                          aria-label="Код приватной комнаты"
                          className="font-mono-tabular min-h-[46px] min-w-0 flex-1 rounded-xl border border-white/10 bg-[#0b0c11] px-3 text-xs font-semibold tracking-wider text-white placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={roomCodeInput.trim().length < 4 || !wsConnected}
                          onClick={() => {
                            triggerHaptic('move');
                            onJoinPrivateRoom(roomCodeInput.trim());
                          }}
                          className="min-h-[46px] shrink-0 rounded-xl bg-[#222533] px-4 text-xs font-semibold text-white transition-colors hover:bg-violet-600 disabled:opacity-45"
                        >
                          Войти
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {selectedMode === 'bot' && (
                  <div className="mt-3.5">
                    <span className="mb-1.5 block text-xs font-medium text-slate-400">
                      Сложность бота (серверная проверка)
                    </span>
                    <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/8 bg-[#0b0c11] p-1">
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          setDifficulty('easy');
                        }}
                        className={`min-h-[44px] rounded-lg text-xs font-semibold transition-all ${
                          difficulty === 'easy'
                            ? 'bg-[#232636] text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Обычный бот
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          setDifficulty('medium');
                        }}
                        className={`min-h-[44px] rounded-lg text-xs font-semibold transition-all ${
                          difficulty === 'medium'
                            ? 'bg-[#232636] text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Мастер-бот
                      </button>
                    </div>
                  </div>
                )}

                {selectedMode === 'local' && (
                  <div className="mt-3.5 rounded-xl border border-white/8 bg-[#191b24] p-3 text-xs leading-relaxed text-slate-300">
                    Игра для двоих на одном устройстве с официальными правилами шашек, историей ходов и учётом времени.
                  </div>
                )}

                {roomError && (
                  <p className="mt-3 text-xs font-semibold text-rose-400" role="alert">
                    {roomError}
                  </p>
                )}
              </div>

              {/* Primary Play Checkers CTA */}
              {selectedMode !== 'online_friend' && (
                <div className="mt-5">
                  <button
                    type="button"
                    onClick={handlePrimaryPlay}
                    disabled={selectedMode === 'online_ranked' && !wsConnected}
                    className="flex min-h-[50px] w-full items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-violet-600 to-purple-600 px-6 text-sm font-bold text-white shadow-lg shadow-violet-950/60 transition-all hover:from-violet-500 hover:to-purple-500 active:scale-[0.98] disabled:opacity-50"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    <span>
                      {selectedMode === 'online_ranked'
                        ? 'ИГРАТЬ В ШАШКИ ОНЛАЙН'
                        : selectedMode === 'bot'
                          ? `ИГРАТЬ ПРОТИВ ${difficulty === 'easy' ? 'ОБЫЧНОГО БОТА' : 'МАСТЕР-БОТА'}`
                          : 'ИГРАТЬ НА ОДНОМ ЭКРАНЕ'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 2. КРАТКИЙ ПРОФИЛЬ + ДРУЗЬЯ ОНЛАЙН (2-колоночный дашборд на ПК) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Profile Summary Card */}
        <section aria-label="Профиль игрока" className="lg:col-span-6">
          <div className="flex h-full flex-col justify-between gap-4 rounded-2xl border border-white/10 bg-[#12131a] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3.5">
                <PlayerAvatar
                  displayName={profile?.displayName ?? 'Игрок'}
                  avatarUrl={profile?.avatarUrl}
                  size="lg"
                  rounded="xl"
                  online={wsConnected}
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="truncate font-display text-base font-bold text-white sm:text-lg">
                      {profile?.displayName ?? 'Игрок'}
                    </h2>
                    <span className="font-mono-tabular shrink-0 text-xs font-semibold text-violet-300">
                      {profile && profile.globalRank > 0
                        ? `#${profile.globalRank}`
                        : '—'}
                    </span>
                  </div>
                  <p className="truncate text-xs text-slate-400">
                    @{profile?.username ?? 'player'} ·{' '}
                    <span className="font-mono-tabular">{profile?.publicId ?? 'PX-000000'}</span>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  onNavigateTab('profile');
                }}
                className="flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl border border-white/10 bg-[#191b24] px-3 text-xs font-semibold text-white transition-colors hover:border-violet-500/50 active:scale-95"
              >
                <span>Профиль</span>
                <ChevronRight className="h-3.5 w-3.5 text-violet-400" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5 border-t border-white/8 pt-3.5">
              <div className="rounded-xl bg-[#181a24] px-3 py-2.5">
                <p className="text-[11px] text-slate-400">Рейтинг ELO</p>
                <p className="font-mono-tabular mt-0.5 text-base font-extrabold text-amber-300">
                  {profile?.rating ?? 1200}
                </p>
              </div>
              <div className="rounded-xl bg-[#181a24] px-3 py-2.5">
                <p className="text-[11px] text-slate-400">Победы</p>
                <p className="font-mono-tabular mt-0.5 text-base font-extrabold text-emerald-400">
                  {profile?.wins ?? 0}
                </p>
              </div>
              <div className="rounded-xl bg-[#181a24] px-3 py-2.5">
                <p className="text-[11px] text-slate-400">Винрейт</p>
                <p className="font-mono-tabular mt-0.5 text-base font-extrabold text-violet-300">
                  {profile?.winRate ?? 0}%
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Friends Preview Card */}
        <section aria-label="Друзья онлайн" className="lg:col-span-6">
          <div className="flex h-full flex-col justify-between gap-3 rounded-2xl border border-white/10 bg-[#12131a] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-white sm:text-lg">
                  Друзья{' '}
                  <span className="font-mono-tabular text-xs font-semibold text-emerald-400">
                    · {onlineFriends.length} в сети
                  </span>
                </h2>
                <p className="text-xs text-slate-400">
                  Всего друзей: {friends.length}
                  {pendingRequestsCount > 0 ? ` · Новых заявок: ${pendingRequestsCount}` : ''}
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  onNavigateTab('friends');
                }}
                className="flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl border border-white/10 bg-[#191b24] px-3 text-xs font-semibold text-violet-300 transition-colors hover:border-violet-500/40 hover:text-white active:scale-95"
              >
                <span>Все друзья</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {previewFriends.length === 0 ? (
              <div className="flex flex-1 items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#181a24] px-4 py-3.5">
                <div>
                  <p className="text-xs font-semibold text-slate-200">
                    Список друзей пока пуст
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Найдите соперников по никнейму или ID и вызывайте на дуэль в шашки.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    onNavigateTab('friends');
                  }}
                  className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-violet-600 px-3 text-xs font-bold text-white hover:bg-violet-500"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Найти</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {previewFriends.map((friend) => (
                  <div
                    key={friend.playerId}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#181a24] px-3 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <PlayerAvatar
                        displayName={friend.displayName}
                        avatarUrl={friend.avatarUrl}
                        size="sm"
                        online={friend.online}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-white">
                          {friend.displayName}
                        </p>
                        <p className="font-mono-tabular text-[11px] text-slate-400">
                          {friend.rating} ELO · #{friend.globalRank}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={!wsConnected}
                      onClick={() => {
                        triggerHaptic('move');
                        onChallengeFriend(friend.playerId);
                      }}
                      className="flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg bg-violet-600/25 px-3 text-xs font-semibold text-violet-200 ring-1 ring-violet-500/40 transition-colors hover:bg-violet-600 hover:text-white disabled:opacity-50"
                    >
                      <Swords className="h-3.5 w-3.5" />
                      <span>Вызвать</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 3. ПРЕВЬЮ ГЛОБАЛЬНОГО РЕЙТИНГА (ТОП-3) */}
      <TopLeaderboard
        entries={leaderboard}
        currentPlayerId={profile?.playerId}
        onOpenFullLeaderboard={() => onNavigateTab('ranking')}
      />

      {/* 4. РАЗДЕЛ ИГРЫ */}
      <section aria-label="Игры">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="font-display text-lg font-bold tracking-tight text-white sm:text-xl">
              Игры платформы
            </h2>
            <p className="text-xs text-slate-400">
              Модульная арена PLAYX GAME
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              onNavigateTab('games');
            }}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-white/10 bg-[#14161f] px-3 text-xs font-semibold text-violet-300 transition-colors hover:border-violet-500/40 hover:text-white"
          >
            <span>Все игры</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {/* Active Checkers Card */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic('move');
              onJoinMatchmaking();
            }}
            className="group flex flex-col overflow-hidden rounded-2xl border border-violet-500/35 bg-[#12131a] text-left transition-transform active:scale-[0.99]"
          >
            <div className="relative aspect-[16/9] w-full overflow-hidden">
              <GameCover game={checkersGame} />
              <div className="absolute inset-0 bg-gradient-to-t from-[#12131a] via-black/25 to-transparent" />
              <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-white">
                <span className="font-display text-lg font-bold">
                  {checkersGame.title}
                </span>
                <span className="text-xs font-semibold text-violet-300">
                  ИГРАТЬ
                </span>
              </div>
            </div>
            <div className="flex flex-1 flex-col justify-between p-4">
              <p className="text-xs leading-relaxed text-slate-400">
                {checkersGame.description}
              </p>
              <div className="mt-3 flex items-center justify-between border-t border-white/8 pt-3 text-xs">
                <span className="text-slate-400">
                  {checkersGame.playersLabel} · {checkersGame.durationLabel}
                </span>
                <span className="inline-flex items-center gap-0.5 font-semibold text-violet-400">
                  В матч <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </div>
          </button>

          {/* Mafia, Hidden Word, UNO & Expansion Modules */}
          {otherGames.map((game) => {
            const isPlayable = game.status === 'playable';
            const isUno = game.id === 'uno';
            return (
              <button
                key={game.id}
                type="button"
                onClick={() => {
                  triggerHaptic('tap');
                  if (game.id === 'uno') {
                    onOpenUnoLobby();
                  } else if (game.id === 'mafia') {
                    setMafiaModalOpen(true);
                  } else if (game.id === 'hidden_word') {
                    setHiddenWordModalOpen(true);
                  } else {
                    setComingSoonGame(game);
                  }
                }}
                className={`group flex flex-col overflow-hidden rounded-2xl border bg-[#12131a] text-left transition-transform active:scale-[0.99] ${
                  isUno
                    ? 'border-indigo-400/50 hover:border-violet-400'
                    : isPlayable
                      ? 'border-violet-500/35 hover:border-violet-400/60'
                      : 'border-white/10 hover:border-white/20'
                }`}
              >
                <div className="relative aspect-[16/9] w-full overflow-hidden">
                  <GameCover game={game} />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#12131a] via-black/30 to-transparent" />
                  {isUno && (
                    <div className="absolute top-3 left-3">
                      <UnoCardIcon className="h-9 w-9 drop-shadow-lg" />
                    </div>
                  )}
                  <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-white">
                    <span className="font-display text-lg font-bold">
                      {game.title}
                    </span>
                    {isUno ? (
                      <span className="text-xs font-extrabold text-amber-300">
                        ИГРАТЬ · 2–4
                      </span>
                    ) : isPlayable ? (
                      <span className="text-xs font-semibold text-violet-300">
                        В ГРУППЕ
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-xs font-medium text-slate-300">
                        <Clock className="h-3.5 w-3.5" />
                        <span>Скоро</span>
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex flex-1 flex-col justify-between p-4">
                  <p className="text-xs leading-relaxed text-slate-400">
                    {game.description}
                  </p>
                  <div className="mt-3 flex items-center justify-between border-t border-white/8 pt-3 text-xs">
                    <span className="text-slate-400">
                      {game.playersLabel} · {game.durationLabel}
                    </span>
                    <span
                      className={`inline-flex items-center gap-0.5 font-semibold ${
                        isPlayable ? 'text-violet-400' : 'text-slate-300'
                      }`}
                    >
                      {isUno ? 'Играть' : isPlayable ? 'Запустить' : 'Подробнее'}{' '}
                      <ChevronRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 5. ПРАВИЛА ИГРЫ */}
      <section
        aria-label="Правила игры в шашки"
        className="rounded-2xl border border-white/10 bg-[#12131a]"
      >
        <button
          type="button"
          onClick={() => {
            triggerHaptic('selection');
            setRulesExpanded((v) => !v);
          }}
          className="flex min-h-[56px] w-full items-center justify-between px-5 py-4 text-left"
          aria-expanded={rulesExpanded}
        >
          <div className="flex items-center gap-2.5">
            <BookOpen className="h-5 w-5 text-violet-400" />
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Правила игры в шашки
              </h2>
              <p className="text-xs text-slate-400">
                Обязательный бой, дальнобойные дамки, таймеры и рейтинг ELO
              </p>
            </div>
          </div>
          <ChevronDown
            className={`h-5 w-5 text-slate-400 transition-transform ${
              rulesExpanded ? 'rotate-180' : ''
            }`}
          />
        </button>

        {rulesExpanded && (
          <div className="grid grid-cols-1 gap-4 border-t border-white/8 p-5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-white/8 bg-[#191b24] p-4">
              <div className="mb-2 flex items-center gap-2 text-xs font-bold text-white">
                <Swords className="h-4 w-4 text-rose-400" />
                <span>Обязательный бой</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                Если на вашем ходу возможно взятие, вы обязаны бить. Простые шашки бьют вперёд и назад, поддерживаются серии взятий.
              </p>
            </div>

            <div className="rounded-xl border border-white/8 bg-[#191b24] p-4">
              <div className="mb-2 flex items-center gap-2 text-xs font-bold text-white">
                <Crown className="h-4 w-4 text-amber-400" />
                <span>Дальнобойная дамка</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                Дойдя до последней горизонтали, шашка становится дамкой и может скользить и бить по диагонали на любое число клеток.
              </p>
            </div>

            <div className="rounded-xl border border-white/8 bg-[#191b24] p-4">
              <div className="mb-2 flex items-center gap-2 text-xs font-bold text-white">
                <Clock className="h-4 w-4 text-violet-400" />
                <span>Таймеры 5:00 + 3 сек.</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                Онлайн-матчи проходят по серверным часам на 5 минут с добавлением 3 секунд за каждый завершённый ход.
              </p>
            </div>

            <div className="rounded-xl border border-white/8 bg-[#191b24] p-4">
              <div className="mb-2 flex items-center gap-2 text-xs font-bold text-white">
                <Shield className="h-4 w-4 text-emerald-400" />
                <span>Честный рейтинг ELO</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                Каждый ход проверяется на сервере PLAYX GAME, а рейтинг ELO обновляется автоматически после рейтинговых партий.
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Coming Soon Expansion Game Modal */}
      {comingSoonGame && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setComingSoonGame(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="animate-modal-enter w-full max-w-md overflow-hidden rounded-t-3xl border border-white/15 bg-[#12131a] shadow-2xl sm:rounded-2xl"
            style={{ paddingBottom: 'var(--safe-bottom)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative aspect-[16/9] w-full overflow-hidden">
              <GameCover game={comingSoonGame} />
              <div className="absolute inset-0 bg-gradient-to-t from-[#12131a] via-black/30 to-transparent" />
              <button
                type="button"
                onClick={() => setComingSoonGame(null)}
                aria-label="Закрыть окно"
                className="absolute top-3 right-3 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm hover:bg-black/80"
              >
                <X className="h-5 w-5" />
              </button>
              <div className="absolute bottom-3 left-5 right-5">
                <span className="text-xs font-semibold text-violet-300">
                  Скоро на платформе · {comingSoonGame.playersLabel}
                </span>
                <h3 className="font-display text-2xl font-bold text-white">
                  {comingSoonGame.title}
                </h3>
              </div>
            </div>

            <div className="p-5">
              <p className="text-sm leading-relaxed text-slate-300">
                {comingSoonGame.description}
              </p>
              <p className="mt-3 text-xs leading-relaxed text-slate-400">
                Этот игровой модуль подключается напрямую к общим WebSocket-комнатам, профилям Telegram и системе рейтинга ELO платформы PLAYX GAME.
              </p>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  setComingSoonGame(null);
                }}
                className="mt-5 flex min-h-[48px] w-full items-center justify-center rounded-xl bg-violet-600 text-sm font-semibold text-white hover:bg-violet-500 active:scale-[0.98]"
              >
                Понятно
              </button>
            </div>
          </div>
        </div>
      )}
      <MafiaGuideModal
        open={mafiaModalOpen}
        sessionToken={sessionToken}
        onClose={() => setMafiaModalOpen(false)}
      />
      <HiddenWordGuideModal
        open={hiddenWordModalOpen}
        sessionToken={sessionToken}
        onClose={() => setHiddenWordModalOpen(false)}
      />
    </main>
  );
}
