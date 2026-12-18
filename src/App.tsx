import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Loader2, X } from 'lucide-react';
import { AdminSubscriptionModal } from './components/AdminSubscriptionModal';
import { BottomNav, type MainTabId } from './components/BottomNav';
import { FriendsView } from './components/FriendsView';
import { GamesView } from './components/GamesView';
import { HomeScreen } from './components/HomeScreen';
import { LeaderboardView } from './components/LeaderboardView';
import { NotificationsModal } from './components/NotificationsModal';
import { PlayxHeader } from './components/PlayxHeader';
import { ProfileView } from './components/ProfileView';
import { SettingsModal } from './components/SettingsModal';
import { SubscriptionGateScreen } from './components/SubscriptionGateScreen';
import { WelcomeModal } from './components/WelcomeModal';
import {
  CheckersModule,
  type LocalArenaConfig,
} from './games/checkers/CheckersModule';
import { UnoLobbyModal } from './games/uno/UnoLobbyModal';
import { UnoTableArena } from './games/uno/UnoTableArena';
import { UnoCardIcon } from './games/uno/UnoCardView';
import { usePlatformSession } from './platform/usePlatformSession';
import { setAudioEnabled } from './services/sound';
import {
  loadHapticsEnabled,
  loadSoundEnabled,
  saveHapticsEnabled,
  saveSoundEnabled,
} from './services/statsStorage';
import {
  initTelegramIntegration,
  setHapticsEnabled,
  triggerHaptic,
  useTelegramBackButton,
  useTelegramEnvironment,
} from './services/telegram';
import type { CheckersDifficulty } from './shared/types';

initTelegramIntegration();

const ONLINE_ARENA_CONFIG: LocalArenaConfig = { kind: 'online' };

export default function App() {
  useTelegramEnvironment();
  const session = usePlatformSession();

  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    loadSoundEnabled(),
  );
  const [hapticsEnabled, setHapticsEnabledState] = useState<boolean>(() =>
    loadHapticsEnabled(),
  );

  const [activeTab, setActiveTab] = useState<MainTabId>('home');
  const [localArenaConfig, setLocalArenaConfig] =
    useState<LocalArenaConfig | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [unoModalOpen, setUnoModalOpen] = useState(false);
  const [openEditProfileSignal, setOpenEditProfileSignal] = useState(false);

  useEffect(() => {
    setAudioEnabled(soundEnabled);
  }, [soundEnabled]);

  useEffect(() => {
    setHapticsEnabled(hapticsEnabled);
  }, [hapticsEnabled]);

  const handleToggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      saveSoundEnabled(next);
      setAudioEnabled(next);
      triggerHaptic('selection');
      return next;
    });
  }, []);

  const handleToggleHaptics = useCallback(() => {
    setHapticsEnabledState((prev) => {
      const next = !prev;
      saveHapticsEnabled(next);
      setHapticsEnabled(next);
      if (next) triggerHaptic('selection');
      return next;
    });
  }, []);

  const handleStartLocalOrBot = useCallback(
    (mode: 'bot' | 'local', difficulty: CheckersDifficulty) => {
      setLocalArenaConfig(
        mode === 'bot' ? { kind: 'bot', difficulty } : { kind: 'local' },
      );
    },
    [],
  );

  const handleExitOnlineToHome = useCallback(() => {
    session.clearRoomLocally();
    session.refreshProfileAndHistory();
    setActiveTab('home');
  }, [session.clearRoomLocally, session.refreshProfileAndHistory]);

  const handleExitLocalToHome = useCallback(() => {
    setLocalArenaConfig(null);
    session.refreshProfileAndHistory();
  }, [session.refreshProfileAndHistory]);

  const handleExitUnoToHome = useCallback(() => {
    if (session.unoRoom?.roomId) {
      session.leaveUnoRoom(session.unoRoom.roomId);
    } else {
      session.clearUnoRoomLocally();
    }
    session.refreshProfileAndHistory();
    setActiveTab('home');
  }, [
    session.unoRoom?.roomId,
    session.leaveUnoRoom,
    session.clearUnoRoomLocally,
    session.refreshProfileAndHistory,
  ]);

  const handleSelectTab = useCallback(
    (tab: MainTabId) => {
      setActiveTab(tab);
      if (tab === 'profile') {
        session.refreshProfileAndHistory();
      } else if (tab === 'friends') {
        session.fetchFriends();
      } else if (tab === 'ranking') {
        session.fetchLeaderboard('global');
      }
    },
    [
      session.fetchFriends,
      session.fetchLeaderboard,
      session.refreshProfileAndHistory,
    ],
  );

  const handleOpenNotifications = useCallback(() => {
    setNotificationsOpen(true);
    session.fetchNotifications();
  }, [session.fetchNotifications]);

  const handleAcceptGameInvite = useCallback(
    (roomCode: string, notificationId: string, unoInviteToken?: string) => {
      session.markNotificationsRead(notificationId);
      setNotificationsOpen(false);
      if (unoInviteToken) {
        session.joinUnoFriendsRoom({ inviteToken: unoInviteToken });
      } else {
        session.joinPrivateRoom(roomCode);
      }
    },
    [
      session.joinPrivateRoom,
      session.joinUnoFriendsRoom,
      session.markNotificationsRead,
    ],
  );

  const handleOpenEditProfileFromSettings = useCallback(() => {
    setActiveTab('profile');
    setOpenEditProfileSignal(true);
  }, []);

  const subscriptionBlocked = Boolean(
    session.subscriptionStatus &&
      session.subscriptionStatus.enabled &&
      !session.subscriptionStatus.isSubscribed,
  );

  const isInGame =
    !subscriptionBlocked &&
    Boolean(session.activeRoom || session.unoRoom || localArenaConfig);
  const showBackButton =
    !isInGame &&
    (adminModalOpen ||
      unoModalOpen ||
      notificationsOpen ||
      settingsOpen ||
      (!subscriptionBlocked && activeTab !== 'home'));

  useTelegramBackButton(showBackButton, () => {
    if (adminModalOpen) {
      setAdminModalOpen(false);
    } else if (unoModalOpen) {
      setUnoModalOpen(false);
    } else if (notificationsOpen) {
      setNotificationsOpen(false);
    } else if (settingsOpen) {
      setSettingsOpen(false);
    } else if (!subscriptionBlocked && activeTab !== 'home') {
      setActiveTab('home');
    }
  });

  // Loading state during initial Telegram / server session bootstrap
  if (!session.ready) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#09090d] px-4 text-center text-white">
        <Loader2 className="h-8 w-8 animate-spin text-violet-400" />
        <p className="font-display mt-4 text-base font-bold">
          Подключение к PLAYX GAME...
        </p>
      </div>
    );
  }

  // Mandatory Telegram Channel Subscription Gate (shown immediately before main menu)
  if (subscriptionBlocked && session.subscriptionStatus) {
    return (
      <>
        <SubscriptionGateScreen
          status={session.subscriptionStatus}
          checking={session.checkingSubscription}
          onVerify={session.verifySubscription}
          onOpenAdmin={() => setAdminModalOpen(true)}
        />
        <AdminSubscriptionModal
          open={adminModalOpen}
          sessionToken={session.token}
          onClose={() => setAdminModalOpen(false)}
          onConfigChanged={session.verifySubscription}
        />
      </>
    );
  }

  // Active Online Checkers Match or Private Waiting Room
  if (session.activeRoom) {
    return (
      <CheckersModule
        arenaConfig={ONLINE_ARENA_CONFIG}
        profile={session.profile}
        token={session.token}
        activeRoom={session.activeRoom}
        wsConnected={session.wsConnected}
        roomError={session.roomError}
        soundEnabled={soundEnabled}
        onToggleSound={handleToggleSound}
        onSendOnlineMove={session.sendMove}
        onResignOnline={session.resignRoom}
        onOfferDrawOnline={session.offerDraw}
        onRespondDrawOnline={session.respondDraw}
        onOfferRematchOnline={session.offerRematch}
        onLeaveOnlineRoom={session.leaveRoom}
        onProfileSyncFromBot={session.applyServerProfileSync}
        onExitToHome={handleExitOnlineToHome}
      />
    );
  }

  // Active UNO Multiplayer / Friends / Bot Room
  if (session.unoRoom && session.profile) {
    return (
      <UnoTableArena
        room={session.unoRoom}
        currentPlayerId={session.profile.playerId}
        wsConnected={session.wsConnected}
        roomError={session.roomError}
        soundEnabled={soundEnabled}
        onToggleSound={handleToggleSound}
        onStartFriendsGame={session.startUnoFriendsGame}
        onCancelRoom={session.cancelUnoRoom}
        onLeaveRoom={session.leaveUnoRoom}
        onPlayCard={session.playUnoCard}
        onDrawCard={session.drawUnoCard}
        onPassTurn={session.passUnoTurn}
        onCallUno={session.callUno}
        onCatchUno={session.catchUno}
        onRespondWild4Challenge={session.respondWild4Challenge}
        onOfferRematch={session.offerUnoRematch}
        onDeclineRematch={session.declineUnoRematch}
        onSetPaused={session.setUnoPaused}
        onExitToHome={handleExitUnoToHome}
      />
    );
  }

  // Active Local / Server-Verified Bot Checkers Match
  if (localArenaConfig) {
    return (
      <CheckersModule
        arenaConfig={localArenaConfig}
        profile={session.profile}
        token={session.token}
        activeRoom={null}
        wsConnected={session.wsConnected}
        roomError={null}
        soundEnabled={soundEnabled}
        onToggleSound={handleToggleSound}
        onSendOnlineMove={session.sendMove}
        onResignOnline={session.resignRoom}
        onOfferDrawOnline={session.offerDraw}
        onRespondDrawOnline={session.respondDraw}
        onOfferRematchOnline={session.offerRematch}
        onLeaveOnlineRoom={session.leaveRoom}
        onProfileSyncFromBot={session.applyServerProfileSync}
        onExitToHome={handleExitLocalToHome}
      />
    );
  }

  return (
    <div className="min-h-[100dvh] w-full bg-[#09090d] text-white">
      <PlayxHeader
        profile={session.profile}
        onlinePlayers={session.onlinePlayers}
        unreadNotificationsCount={session.unreadNotificationsCount}
        onOpenNotifications={handleOpenNotifications}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenProfile={() => handleSelectTab('profile')}
        onGoHome={() => handleSelectTab('home')}
      />

      {session.authError && (
        <div className="mx-auto mt-4 max-w-6xl px-4 sm:px-6">
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-xs font-semibold text-rose-300">
            {session.authError}
          </div>
        </div>
      )}

      {session.roomError && (
        <div className="mx-auto mt-4 max-w-6xl px-4 sm:px-6" role="alert">
          <div className="flex items-start justify-between gap-3 rounded-2xl border border-rose-500/45 bg-rose-500/15 px-4 py-3 text-xs font-semibold text-rose-200 shadow-lg">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span className="leading-relaxed">{session.roomError}</span>
            </div>
            <button
              type="button"
              onClick={session.clearRoomError}
              aria-label="Закрыть уведомление"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-rose-300 transition-colors hover:bg-rose-500/20"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {activeTab === 'home' && (
        <HomeScreen
          sessionToken={session.token}
          profile={session.profile}
          leaderboard={session.leaderboard}
          friends={session.friends}
          pendingRequestsCount={session.pendingRequestsCount}
          onlinePlayers={session.onlinePlayers}
          wsConnected={session.wsConnected}
          roomError={null}
          onClearRoomError={session.clearRoomError}
          onJoinMatchmaking={session.joinRandomMatchmaking}
          onCreatePrivateRoom={session.createPrivateRoom}
          onJoinPrivateRoom={session.joinPrivateRoom}
          onChallengeFriend={session.challengeFriend}
          onStartLocalOrBot={handleStartLocalOrBot}
          onOpenUnoLobby={() => setUnoModalOpen(true)}
          onNavigateTab={handleSelectTab}
        />
      )}

      {activeTab === 'games' && (
        <GamesView
          sessionToken={session.token}
          onlinePlayers={session.onlinePlayers}
          wsConnected={session.wsConnected}
          onJoinMatchmaking={session.joinRandomMatchmaking}
          onCreatePrivateRoom={session.createPrivateRoom}
          onStartLocalOrBot={handleStartLocalOrBot}
          onOpenUnoLobby={() => setUnoModalOpen(true)}
        />
      )}

      {activeTab === 'ranking' && (
        <LeaderboardView
          currentPlayerId={session.profile?.playerId}
          leaderboardByCategory={session.leaderboardByCategory}
          loading={session.leaderboardLoading}
          error={session.leaderboardError}
          unoLeaderboard={session.unoLeaderboard}
          unoLoading={session.unoLeaderboardLoading}
          unoError={session.unoLeaderboardError}
          wsConnected={session.wsConnected}
          onFetchLeaderboard={session.fetchLeaderboard}
          onFetchUnoLeaderboard={session.fetchUnoLeaderboard}
          onChallengeFriend={session.challengeFriend}
          onOpenFriendsSearch={() => handleSelectTab('friends')}
        />
      )}

      {activeTab === 'friends' && (
        <FriendsView
          profile={session.profile}
          referralCompetition={session.referralCompetition}
          friends={session.friends}
          incomingRequests={session.incomingRequests}
          outgoingRequests={session.outgoingRequests}
          loading={session.friendsLoading}
          error={session.friendsError}
          wsConnected={session.wsConnected}
          onRefreshFriends={session.fetchFriends}
          onSearchPlayers={session.searchPlayers}
          onSendFriendRequest={session.sendFriendRequest}
          onRespondFriendRequest={session.respondFriendRequest}
          onRemoveFriend={session.removeFriend}
          onChallengeFriend={session.challengeFriend}
        />
      )}

      {activeTab === 'profile' && session.profile && (
        <ProfileView
          profile={session.profile}
          referralCompetition={session.referralCompetition}
          history={session.history}
          openEditInitially={openEditProfileSignal}
          onClearOpenEditInitially={() => setOpenEditProfileSignal(false)}
          onUpdateProfile={session.updateProfile}
        />
      )}

      <BottomNav
        activeTab={activeTab}
        pendingRequestsCount={session.pendingRequestsCount}
        onSelectTab={handleSelectTab}
      />

      {/* Global Checkers Matchmaking Overlay */}
      {session.searchingMatch && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="matchmaking-modal-title"
        >
          <div className="animate-modal-enter w-full max-w-sm rounded-3xl border border-white/15 bg-[#12131a] p-7 text-center shadow-2xl">
            <div className="relative mx-auto flex h-20 w-20 items-center justify-center">
              <span
                className="absolute inset-0 animate-ping rounded-full bg-violet-500/25"
                aria-hidden="true"
              />
              <div className="relative flex h-14 w-14 items-center justify-center rounded-full bg-violet-600 text-white shadow-lg shadow-violet-950/70">
                <Loader2 className="h-7 w-7 animate-spin" />
              </div>
            </div>

            <h2
              id="matchmaking-modal-title"
              className="font-display mt-5 text-xl font-bold text-white"
            >
              Поиск соперника...
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              Идёт поиск в рейтинговой очереди PLAYX GAME. Партия в шашки начнётся сразу после подключения соперника.
            </p>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                session.leaveMatchmaking();
              }}
              className="mt-6 flex min-h-[48px] w-full items-center justify-center rounded-xl border border-white/15 bg-[#191b24] text-sm font-semibold text-white transition-colors hover:bg-white/10 active:scale-[0.98]"
            >
              Отменить поиск
            </button>
          </div>
        </div>
      )}

      {/* Global UNO Matchmaking Overlay */}
      {session.unoMatchmaking.searching && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="uno-matchmaking-title"
        >
          <div className="animate-modal-enter w-full max-w-sm rounded-3xl border border-indigo-400/35 bg-[#12131a] p-7 text-center shadow-2xl">
            <div className="relative mx-auto flex h-20 w-20 items-center justify-center">
              <span
                className="absolute inset-0 animate-ping rounded-full bg-indigo-500/25"
                aria-hidden="true"
              />
              <div className="relative flex h-16 w-16 items-center justify-center rounded-2xl bg-[#191b29] ring-1 ring-indigo-400/40 shadow-lg">
                <UnoCardIcon className="h-10 w-10" />
              </div>
            </div>

            <h2
              id="uno-matchmaking-title"
              className="font-display mt-5 text-xl font-extrabold text-white"
            >
              Поиск игроков UNO...
            </h2>
            <p className="font-mono-tabular mt-2 text-sm font-bold text-indigo-300">
              Найдено игроков: {session.unoMatchmaking.foundCount} /{' '}
              {session.unoMatchmaking.targetCount ?? session.unoMatchmaking.playerCount ?? 4}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              Как только соберутся все участники, стол UNO откроется автоматически.
            </p>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                session.leaveUnoMatchmaking();
              }}
              className="mt-6 flex min-h-[48px] w-full items-center justify-center rounded-xl border border-white/15 bg-[#191b24] text-sm font-semibold text-white transition-colors hover:bg-white/10 active:scale-[0.98]"
            >
              Отменить поиск
            </button>
          </div>
        </div>
      )}

      <NotificationsModal
        open={notificationsOpen}
        notifications={session.notifications}
        loading={session.notificationsLoading}
        onClose={() => setNotificationsOpen(false)}
        onMarkAllRead={() => session.markNotificationsRead()}
        onRespondFriendRequest={session.respondFriendRequest}
        onAcceptGameInvite={handleAcceptGameInvite}
      />

      <SettingsModal
        open={settingsOpen}
        soundEnabled={soundEnabled}
        hapticsEnabled={hapticsEnabled}
        wsConnected={session.wsConnected}
        onClose={() => setSettingsOpen(false)}
        onToggleSound={handleToggleSound}
        onToggleHaptics={handleToggleHaptics}
        onOpenEditProfile={handleOpenEditProfileFromSettings}
        onOpenAdmin={() => setAdminModalOpen(true)}
      />

      <AdminSubscriptionModal
        open={adminModalOpen}
        sessionToken={session.token}
        onClose={() => setAdminModalOpen(false)}
        onConfigChanged={async () => {
          await Promise.all([
            session.verifySubscription(),
            session.refreshReferralCompetition(),
          ]);
        }}
      />

      <UnoLobbyModal
        open={unoModalOpen}
        wsConnected={session.wsConnected}
        friends={session.friends}
        roomError={session.roomError}
        onClearError={session.clearRoomError}
        onClose={() => setUnoModalOpen(false)}
        onCreateFriendsRoom={session.createUnoFriendsRoom}
        onJoinFriendsRoom={(roomCode) =>
          session.joinUnoFriendsRoom({ roomCode })
        }
        onChallengeFriend={session.challengeFriendToUno}
        onJoinMatchmaking={session.joinUnoMatchmaking}
        onCreateBotGame={session.createUnoBotGame}
      />

      <WelcomeModal
        open={Boolean(
          session.profile &&
            !session.profile.welcomeShown &&
            !subscriptionBlocked,
        )}
        userName={
          session.profile?.firstName ||
          session.profile?.displayName ||
          'Игрок'
        }
        onStartGame={session.markWelcomeSeen}
      />
    </div>
  );
}
