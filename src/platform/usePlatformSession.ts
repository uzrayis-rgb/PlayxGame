import { useCallback, useEffect, useRef, useState } from 'react';
import type { Position } from '../shared/checkersEngine';
import type {
  UnoBotDifficulty,
  UnoColor,
  UnoPlayerCount,
} from '../shared/unoEngine';
import type {
  AppNotification,
  FriendInfo,
  FriendRequestInfo,
  HiddenWordPublicRoomState,
  LeaderboardCategory,
  LeaderboardEntry,
  LeaderboardResponse,
  MatchRecord,
  OnlineCheckersRoomState,
  PlayerSearchResult,
  ReferralCompetitionData,
  SubscriptionStatus,
  UnoClientRoomState,
  UnoLeaderboardResponse,
  UnoMatchmakingStatus,
  UserProfile,
  WsClientMessage,
  WsServerMessage,
} from '../shared/types';
import {
  getLaunchGameInviteToken,
  getLaunchReferralCode,
  getLaunchStartRoomCode,
  getLaunchUnoInviteToken,
  getTelegramAuthPayload,
  triggerHaptic,
} from '../services/telegram';

export interface PlatformSessionState {
  ready: boolean;
  authError: string | null;
  token: string | null;
  profile: UserProfile | null;
  leaderboard: LeaderboardEntry[];
  history: MatchRecord[];
  onlinePlayers: number;
  wsConnected: boolean;
  searchingMatch: boolean;
  activeRoom: OnlineCheckersRoomState | null;
  roomError: string | null;
  subscriptionStatus: SubscriptionStatus | null;
  checkingSubscription: boolean;
  // Social, Ranking & Notifications
  friendsCount: number;
  pendingRequestsCount: number;
  unreadNotificationsCount: number;
  friends: FriendInfo[];
  incomingRequests: FriendRequestInfo[];
  outgoingRequests: FriendRequestInfo[];
  friendsLoading: boolean;
  friendsError: string | null;
  notifications: AppNotification[];
  notificationsLoading: boolean;
  leaderboardByCategory: Partial<Record<LeaderboardCategory, LeaderboardResponse>>;
  leaderboardLoading: boolean;
  leaderboardError: string | null;
  referralCompetition: ReferralCompetitionData | null;
  activeSozRoom: HiddenWordPublicRoomState | null;
  unoRoom: UnoClientRoomState | null;
  unoMatchmaking: UnoMatchmakingStatus;
  unoLeaderboard: UnoLeaderboardResponse | null;
  unoLeaderboardLoading: boolean;
  unoLeaderboardError: string | null;
}

export function usePlatformSession() {
  const [state, setState] = useState<PlatformSessionState>({
    ready: false,
    authError: null,
    token: null,
    profile: null,
    leaderboard: [],
    history: [],
    onlinePlayers: 1,
    wsConnected: false,
    searchingMatch: false,
    activeRoom: null,
    roomError: null,
    subscriptionStatus: null,
    checkingSubscription: false,
    friendsCount: 0,
    pendingRequestsCount: 0,
    unreadNotificationsCount: 0,
    friends: [],
    incomingRequests: [],
    outgoingRequests: [],
    friendsLoading: false,
    friendsError: null,
    notifications: [],
    notificationsLoading: false,
    leaderboardByCategory: {},
    leaderboardLoading: false,
    leaderboardError: null,
    referralCompetition: null,
    activeSozRoom: null,
    unoRoom: null,
    unoMatchmaking: {
      searching: false,
      playerCount: null,
      foundCount: 0,
      targetCount: null,
    },
    unoLeaderboard: null,
    unoLeaderboardLoading: false,
    unoLeaderboardError: null,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const tokenRef = useRef<string | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const pongTimeoutRef = useRef<number | null>(null);
  const moveAckTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const preOpenFailuresRef = useRef(0);
  const launchedInviteProcessedRef = useRef(false);
  const pendingTableInviteTokenRef = useRef<string | null>(
    getLaunchGameInviteToken(),
  );
  const pendingUnoInviteTokenRef = useRef<string | null>(
    getLaunchUnoInviteToken(),
  );
  const activeRoomIdRef = useRef<string | null>(null);
  const activeUnoRoomIdRef = useRef<string | null>(null);
  const wasSearchingRef = useRef(false);
  const wasSearchingUnoRef = useRef<UnoPlayerCount | null>(null);
  const pendingActionRef = useRef<WsClientMessage | null>(null);
  const pendingMoveRef = useRef<{
    roomId: string;
    from: Position;
    to: Position;
    expectedMoveCount?: number;
    queuedAt: number;
  } | null>(null);

  useEffect(() => {
    activeRoomIdRef.current = state.activeRoom?.roomId ?? null;
  }, [state.activeRoom?.roomId]);

  useEffect(() => {
    activeUnoRoomIdRef.current = state.unoRoom?.roomId ?? null;
  }, [state.unoRoom?.roomId]);

  const clearSocketTimers = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (pongTimeoutRef.current !== null) {
      window.clearTimeout(pongTimeoutRef.current);
      pongTimeoutRef.current = null;
    }
    if (moveAckTimerRef.current !== null) {
      window.clearTimeout(moveAckTimerRef.current);
      moveAckTimerRef.current = null;
    }
  }, []);

  const sendWs = useCallback((msg: WsClientMessage): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }, []);

  const fetchFriends = useCallback(async () => {
    const token = tokenRef.current;
    if (!token) return;
    setState((prev) => ({ ...prev, friendsLoading: true, friendsError: null }));
    try {
      const res = await fetch('/api/friends', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new Error('Не удалось загрузить список друзей');
      }
      const data = await res.json();
      const friends = (data.friends ?? []) as FriendInfo[];
      const incoming = (data.incomingRequests ?? []) as FriendRequestInfo[];
      const outgoing = (data.outgoingRequests ?? []) as FriendRequestInfo[];
      setState((prev) => ({
        ...prev,
        friends,
        incomingRequests: incoming,
        outgoingRequests: outgoing,
        friendsCount: friends.length,
        pendingRequestsCount: incoming.length,
        friendsLoading: false,
        friendsError: null,
      }));
    } catch (err) {
      setState((prev) => ({
        ...prev,
        friendsLoading: false,
        friendsError:
          err instanceof Error ? err.message : 'Ошибка загрузки друзей',
      }));
    }
  }, []);

  const fetchNotifications = useCallback(async () => {
    const token = tokenRef.current;
    if (!token) return;
    setState((prev) => ({ ...prev, notificationsLoading: true }));
    try {
      const res = await fetch('/api/notifications', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        setState((prev) => ({ ...prev, notificationsLoading: false }));
        return;
      }
      const data = await res.json();
      setState((prev) => ({
        ...prev,
        notifications: data.notifications ?? [],
        unreadNotificationsCount:
          typeof data.unreadCount === 'number'
            ? data.unreadCount
            : prev.unreadNotificationsCount,
        notificationsLoading: false,
      }));
    } catch {
      setState((prev) => ({ ...prev, notificationsLoading: false }));
    }
  }, []);

  const fetchLeaderboard = useCallback(async (category: LeaderboardCategory) => {
    const token = tokenRef.current;
    if (!token) return;
    setState((prev) => ({
      ...prev,
      leaderboardLoading: true,
      leaderboardError: null,
    }));
    try {
      const res = await fetch(
        `/api/leaderboard?category=${encodeURIComponent(category)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (!res.ok) {
        throw new Error('Не удалось загрузить таблицу лидеров');
      }
      const data = (await res.json()) as LeaderboardResponse;
      setState((prev) => ({
        ...prev,
        leaderboardLoading: false,
        leaderboardError: null,
        leaderboardByCategory: {
          ...prev.leaderboardByCategory,
          [category]: data,
        },
        leaderboard:
          category === 'global' ? data.entries.slice(0, 3) : prev.leaderboard,
      }));
    } catch (err) {
      setState((prev) => ({
        ...prev,
        leaderboardLoading: false,
        leaderboardError:
          err instanceof Error ? err.message : 'Ошибка загрузки рейтинга',
      }));
    }
  }, []);

  const refreshProfileAndHistory = useCallback(async () => {
    const token = tokenRef.current;
    if (!token) return;
    try {
      const res = await fetch('/api/bootstrap', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      if (
        typeof data.pendingGameInviteToken === 'string' &&
        data.pendingGameInviteToken &&
        !pendingTableInviteTokenRef.current
      ) {
        pendingTableInviteTokenRef.current = data.pendingGameInviteToken;
        launchedInviteProcessedRef.current = false;
      }
      if (
        typeof data.pendingUnoInviteToken === 'string' &&
        data.pendingUnoInviteToken &&
        !pendingUnoInviteTokenRef.current
      ) {
        pendingUnoInviteTokenRef.current = data.pendingUnoInviteToken;
        launchedInviteProcessedRef.current = false;
      }
      setState((prev) => ({
        ...prev,
        profile: data.profile ?? prev.profile,
        leaderboard: data.leaderboard ?? prev.leaderboard,
        history: data.history ?? prev.history,
        onlinePlayers:
          typeof data.onlinePlayers === 'number'
            ? data.onlinePlayers
            : prev.onlinePlayers,
        activeRoom:
          data.activeRoom !== undefined ? data.activeRoom : prev.activeRoom,
        unoRoom:
          data.activeUnoRoom !== undefined ? data.activeUnoRoom : prev.unoRoom,
        subscriptionStatus:
          data.subscriptionStatus !== undefined
            ? data.subscriptionStatus
            : prev.subscriptionStatus,
        friendsCount:
          typeof data.friendsCount === 'number'
            ? data.friendsCount
            : prev.friendsCount,
        pendingRequestsCount:
          typeof data.pendingRequestsCount === 'number'
            ? data.pendingRequestsCount
            : prev.pendingRequestsCount,
        unreadNotificationsCount:
          typeof data.unreadNotificationsCount === 'number'
            ? data.unreadNotificationsCount
            : prev.unreadNotificationsCount,
        referralCompetition:
          data.referralCompetition !== undefined
            ? data.referralCompetition
            : prev.referralCompetition,
      }));
    } catch {
      // Ignore network hiccup
    }
  }, []);

  const reauthenticateToken = useCallback(async (): Promise<string | null> => {
    try {
      const payload = {
        ...getTelegramAuthPayload(),
        referralCode: getLaunchReferralCode(),
      };
      const res = await fetch('/api/auth/telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return null;
      const data = await res.json();
      tokenRef.current = data.token;
      if (
        typeof data.pendingGameInviteToken === 'string' &&
        data.pendingGameInviteToken &&
        !pendingTableInviteTokenRef.current
      ) {
        pendingTableInviteTokenRef.current = data.pendingGameInviteToken;
        launchedInviteProcessedRef.current = false;
      }
      if (
        typeof data.pendingUnoInviteToken === 'string' &&
        data.pendingUnoInviteToken &&
        !pendingUnoInviteTokenRef.current
      ) {
        pendingUnoInviteTokenRef.current = data.pendingUnoInviteToken;
        launchedInviteProcessedRef.current = false;
      }
      setState((prev) => ({
        ...prev,
        authError: null,
        token: data.token,
        profile: data.profile ?? prev.profile,
        leaderboard: data.leaderboard ?? prev.leaderboard,
        history: data.history ?? prev.history,
        onlinePlayers: data.onlinePlayers ?? prev.onlinePlayers,
        activeRoom:
          data.activeRoom !== undefined ? data.activeRoom : prev.activeRoom,
        unoRoom:
          data.activeUnoRoom !== undefined ? data.activeUnoRoom : prev.unoRoom,
        subscriptionStatus:
          data.subscriptionStatus !== undefined
            ? data.subscriptionStatus
            : prev.subscriptionStatus,
        friendsCount:
          typeof data.friendsCount === 'number'
            ? data.friendsCount
            : prev.friendsCount,
        pendingRequestsCount:
          typeof data.pendingRequestsCount === 'number'
            ? data.pendingRequestsCount
            : prev.pendingRequestsCount,
        unreadNotificationsCount:
          typeof data.unreadNotificationsCount === 'number'
            ? data.unreadNotificationsCount
            : prev.unreadNotificationsCount,
        referralCompetition:
          data.referralCompetition !== undefined
            ? data.referralCompetition
            : prev.referralCompetition,
      }));
      return data.token as string;
    } catch {
      return null;
    }
  }, []);

  const connectWebSocket = useCallback(
    (token: string, force = false) => {
      // Never abort an active CONNECTING or OPEN socket unless forced by watchdog
      if (
        !force &&
        wsRef.current &&
        (wsRef.current.readyState === WebSocket.CONNECTING ||
          wsRef.current.readyState === WebSocket.OPEN)
      ) {
        return;
      }

      clearSocketTimers();

      if (wsRef.current) {
        const oldWs = wsRef.current;
        wsRef.current = null;
        oldWs.onopen = null;
        oldWs.onmessage = null;
        oldWs.onerror = null;
        oldWs.onclose = null;
        try {
          if (
            oldWs.readyState === WebSocket.OPEN ||
            oldWs.readyState === WebSocket.CONNECTING
          ) {
            oldWs.close();
          }
        } catch {
          // Ignore
        }
      }

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      let didOpen = false;

      const sendPingWithWatchdog = () => {
        if (wsRef.current !== ws || ws.readyState !== WebSocket.OPEN) return;
        try {
          ws.send(JSON.stringify({ type: 'PING' }));
          if (pongTimeoutRef.current !== null) {
            window.clearTimeout(pongTimeoutRef.current);
          }
          pongTimeoutRef.current = window.setTimeout(() => {
            if (wsRef.current !== ws) return;
            // Half-open/dead mobile socket detected: force reconnect
            if (tokenRef.current) {
              connectWebSocket(tokenRef.current, true);
            }
          }, 5000);
        } catch {
          // Ignore send failure; onclose will handle reconnect
        }
      };

      ws.onopen = () => {
        if (wsRef.current !== ws) return;
        didOpen = true;
        preOpenFailuresRef.current = 0;
        reconnectAttemptRef.current = 0;
        setState((prev) => ({ ...prev, wsConnected: true }));

        pingTimerRef.current = window.setInterval(sendPingWithWatchdog, 15000);

        if (activeRoomIdRef.current) {
          ws.send(
            JSON.stringify({
              type: 'REJOIN_ROOM',
              roomId: activeRoomIdRef.current,
            }),
          );
        } else if (wasSearchingRef.current && !pendingActionRef.current) {
          ws.send(JSON.stringify({ type: 'JOIN_MATCHMAKING' }));
        }

        if (activeUnoRoomIdRef.current) {
          ws.send(
            JSON.stringify({
              type: 'UNO_REJOIN_ROOM',
              roomId: activeUnoRoomIdRef.current,
            }),
          );
        } else if (wasSearchingUnoRef.current && !pendingActionRef.current) {
          ws.send(
            JSON.stringify({
              type: 'UNO_JOIN_MATCHMAKING',
              playerCount: wasSearchingUnoRef.current,
            }),
          );
        }

        if (pendingActionRef.current) {
          const action = pendingActionRef.current;
          pendingActionRef.current = null;
          ws.send(JSON.stringify(action));
        }

        const pending = pendingMoveRef.current;
        if (pending && Date.now() - pending.queuedAt < 12000) {
          ws.send(
            JSON.stringify({
              type: 'MAKE_MOVE',
              roomId: pending.roomId,
              from: pending.from,
              to: pending.to,
              expectedMoveCount: pending.expectedMoveCount,
            }),
          );
        } else {
          pendingMoveRef.current = null;
        }
      };

      ws.onmessage = (event) => {
        if (wsRef.current !== ws) return;
        if (pongTimeoutRef.current !== null) {
          window.clearTimeout(pongTimeoutRef.current);
          pongTimeoutRef.current = null;
        }

        try {
          const msg = JSON.parse(String(event.data)) as WsServerMessage;
          switch (msg.type) {
            case 'PONG':
              break;

            case 'ONLINE_COUNT':
              setState((prev) => ({ ...prev, onlinePlayers: msg.onlinePlayers }));
              break;

            case 'MATCHMAKING_STATUS':
              wasSearchingRef.current = msg.searching;
              setState((prev) => ({ ...prev, searchingMatch: msg.searching }));
              break;

            case 'ROOM_STATE':
              wasSearchingRef.current = false;
              if (
                pendingMoveRef.current &&
                (typeof pendingMoveRef.current.expectedMoveCount !== 'number' ||
                  msg.room.moveCount > pendingMoveRef.current.expectedMoveCount ||
                  msg.room.status !== 'playing')
              ) {
                pendingMoveRef.current = null;
                if (moveAckTimerRef.current !== null) {
                  window.clearTimeout(moveAckTimerRef.current);
                  moveAckTimerRef.current = null;
                }
              }
              setState((prev) => ({
                ...prev,
                searchingMatch: false,
                roomError: null,
                activeRoom: msg.room,
              }));
              break;

            case 'ROOM_CANCELLED':
              pendingMoveRef.current = null;
              if (moveAckTimerRef.current !== null) {
                window.clearTimeout(moveAckTimerRef.current);
                moveAckTimerRef.current = null;
              }
              setState((prev) => ({
                ...prev,
                activeRoom:
                  prev.activeRoom?.roomId === msg.roomId ? null : prev.activeRoom,
              }));
              break;

            case 'SOZ_GAME_STATE':
              setState((prev) => ({ ...prev, activeSozRoom: msg.room }));
              window.dispatchEvent(
                new CustomEvent('playx:soz-state', { detail: msg.room }),
              );
              break;

            case 'UNO_MATCHMAKING_STATUS':
              wasSearchingUnoRef.current = msg.status.searching
                ? msg.status.playerCount
                : null;
              setState((prev) => ({ ...prev, unoMatchmaking: msg.status }));
              break;

            case 'UNO_ROOM_STATE':
              wasSearchingUnoRef.current = null;
              setState((prev) => ({
                ...prev,
                unoMatchmaking: {
                  searching: false,
                  playerCount: null,
                  foundCount: 0,
                  targetCount: null,
                },
                roomError: null,
                unoRoom: msg.room,
              }));
              break;

            case 'UNO_ROOM_CANCELLED':
              setState((prev) => ({
                ...prev,
                unoRoom:
                  prev.unoRoom?.roomId === msg.roomId ? null : prev.unoRoom,
                roomError: msg.reason ? msg.reason : prev.roomError,
              }));
              break;

            case 'UNO_STATS_SYNC':
              setState((prev) => ({
                ...prev,
                profile: prev.profile
                  ? { ...prev.profile, unoStats: msg.stats }
                  : prev.profile,
              }));
              break;

            case 'PROFILE_SYNC':
              setState((prev) => ({
                ...prev,
                profile: msg.profile,
                leaderboard: msg.leaderboard,
              }));
              refreshProfileAndHistory();
              break;

            case 'NOTIFICATION_PUSH':
              triggerHaptic('tap');
              setState((prev) => {
                const exists = prev.notifications.some(
                  (n) => n.id === msg.notification.id,
                );
                const nextList = exists
                  ? prev.notifications
                  : [msg.notification, ...prev.notifications].slice(0, 30);
                return {
                  ...prev,
                  notifications: nextList,
                  unreadNotificationsCount:
                    prev.unreadNotificationsCount + (exists ? 0 : 1),
                  pendingRequestsCount:
                    msg.notification.type === 'friend_request'
                      ? prev.pendingRequestsCount + 1
                      : prev.pendingRequestsCount,
                };
              });
              if (
                msg.notification.type === 'friend_request' ||
                msg.notification.type === 'friend_accepted'
              ) {
                fetchFriends();
                refreshProfileAndHistory();
              }
              break;

            case 'FRIEND_STATUS_CHANGED':
              setState((prev) => {
                const updatedFriends = prev.friends.map((f) =>
                  f.playerId === msg.playerId
                    ? { ...f, online: msg.online }
                    : f,
                );
                updatedFriends.sort((a, b) => {
                  if (a.online !== b.online) return a.online ? -1 : 1;
                  return b.rating - a.rating;
                });

                const patchEntries = (list: LeaderboardEntry[]) =>
                  list.map((e) =>
                    e.playerId === msg.playerId
                      ? { ...e, online: msg.online }
                      : e,
                  );

                const nextCategories = { ...prev.leaderboardByCategory };
                (['global', 'friends', 'weekly'] as LeaderboardCategory[]).forEach(
                  (cat) => {
                    const existing = nextCategories[cat];
                    if (existing) {
                      nextCategories[cat] = {
                        ...existing,
                        entries: patchEntries(existing.entries),
                      };
                    }
                  },
                );

                return {
                  ...prev,
                  friends: updatedFriends,
                  leaderboard: patchEntries(prev.leaderboard),
                  leaderboardByCategory: nextCategories,
                };
              });
              break;

            case 'ERROR':
              pendingMoveRef.current = null;
              if (moveAckTimerRef.current !== null) {
                window.clearTimeout(moveAckTimerRef.current);
                moveAckTimerRef.current = null;
              }
              setState((prev) => ({ ...prev, roomError: msg.message }));
              break;
          }
        } catch {
          // Ignore malformed event
        }
      };

      ws.onerror = () => {
        // Let onclose drive cleanup/reconnect cleanly
      };

      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        wsRef.current = null;
        clearSocketTimers();
        setState((prev) => ({
          ...prev,
          wsConnected: false,
          searchingMatch: false,
          unoMatchmaking: {
            searching: false,
            playerCount: null,
            foundCount: 0,
            targetCount: null,
          },
        }));

        if (!didOpen) {
          preOpenFailuresRef.current += 1;
        }

        if (tokenRef.current) {
          const attempt = Math.min(reconnectAttemptRef.current, 5);
          reconnectAttemptRef.current += 1;
          const delayMs = Math.min(6000, 600 * Math.pow(1.5, attempt));
          reconnectTimerRef.current = window.setTimeout(async () => {
            if (!tokenRef.current) return;
            // If WS failed before opening repeatedly (e.g. expired/rotated token), re-auth first
            if (preOpenFailuresRef.current >= 2) {
              preOpenFailuresRef.current = 0;
              const freshToken = await reauthenticateToken();
              if (freshToken) {
                connectWebSocket(freshToken, true);
                return;
              }
            }
            if (tokenRef.current) {
              connectWebSocket(tokenRef.current, true);
            }
          }, delayMs);
        }
      };
    },
    [
      clearSocketTimers,
      fetchFriends,
      reauthenticateToken,
      refreshProfileAndHistory,
    ],
  );

  // Telegram Mini App visibility / focus / network recovery
  useEffect(() => {
    const handleResume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      const token = tokenRef.current;
      if (!token) return;

      const ws = wsRef.current;
      refreshProfileAndHistory();
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        reconnectAttemptRef.current = 0;
        connectWebSocket(token, true);
        return;
      }

      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'PING' }));
          if (pongTimeoutRef.current !== null) {
            window.clearTimeout(pongTimeoutRef.current);
          }
          pongTimeoutRef.current = window.setTimeout(() => {
            if (wsRef.current === ws && tokenRef.current) {
              connectWebSocket(tokenRef.current, true);
            }
          }, 3500);

          if (activeRoomIdRef.current) {
            ws.send(
              JSON.stringify({
                type: 'REJOIN_ROOM',
                roomId: activeRoomIdRef.current,
              }),
            );
          }
          if (activeUnoRoomIdRef.current) {
            ws.send(
              JSON.stringify({
                type: 'UNO_REJOIN_ROOM',
                roomId: activeUnoRoomIdRef.current,
              }),
            );
          }
        } catch {
          connectWebSocket(token, true);
        }
      }
    };

    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', handleResume);
    window.addEventListener('pageshow', handleResume);
    window.addEventListener('online', handleResume);

    return () => {
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('pageshow', handleResume);
      window.removeEventListener('online', handleResume);
    };
  }, [connectWebSocket]);

  useEffect(() => {
    let active = true;

    async function authenticate() {
      try {
        const payload = {
          ...getTelegramAuthPayload(),
          referralCode: getLaunchReferralCode(),
        };
        const res = await fetch('/api/auth/telegram', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        if (!res.ok) {
          throw new Error('Ошибка авторизации');
        }

        const data = await res.json();
        if (!active) return;

        tokenRef.current = data.token;
        if (
          typeof data.pendingGameInviteToken === 'string' &&
          data.pendingGameInviteToken &&
          !pendingTableInviteTokenRef.current
        ) {
          pendingTableInviteTokenRef.current = data.pendingGameInviteToken;
          launchedInviteProcessedRef.current = false;
        }
        if (
          typeof data.pendingUnoInviteToken === 'string' &&
          data.pendingUnoInviteToken &&
          !pendingUnoInviteTokenRef.current
        ) {
          pendingUnoInviteTokenRef.current = data.pendingUnoInviteToken;
          launchedInviteProcessedRef.current = false;
        }
        setState((prev) => ({
          ...prev,
          ready: true,
          authError: null,
          token: data.token,
          profile: data.profile,
          leaderboard: data.leaderboard ?? [],
          history: data.history ?? [],
          onlinePlayers: data.onlinePlayers ?? 1,
          activeRoom: data.activeRoom ?? null,
          unoRoom: data.activeUnoRoom ?? null,
          subscriptionStatus: data.subscriptionStatus ?? null,
          friendsCount: data.friendsCount ?? 0,
          pendingRequestsCount: data.pendingRequestsCount ?? 0,
          unreadNotificationsCount: data.unreadNotificationsCount ?? 0,
        }));

        connectWebSocket(data.token);
        fetchFriends();
        fetchNotifications();
      } catch (err) {
        if (!active) return;
        setState((prev) => ({
          ...prev,
          ready: true,
          authError:
            err instanceof Error
              ? err.message
              : 'Не удалось подключиться к PLAYX GAME',
        }));
      }
    }

    authenticate();

    return () => {
      active = false;
      tokenRef.current = null;
      clearSocketTimers();
      if (wsRef.current) {
        const ws = wsRef.current;
        wsRef.current = null;
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      }
    };
  }, [clearSocketTimers, connectWebSocket, fetchFriends, fetchNotifications]);

  const queueOrSendAction = useCallback(
    (msg: WsClientMessage): boolean => {
      if (sendWs(msg)) return true;
      pendingActionRef.current = msg;
      if (
        tokenRef.current &&
        (!wsRef.current ||
          wsRef.current.readyState === WebSocket.CLOSED ||
          wsRef.current.readyState === WebSocket.CLOSING)
      ) {
        connectWebSocket(tokenRef.current);
      }
      return false;
    },
    [connectWebSocket, sendWs],
  );

  const joinRandomMatchmaking = useCallback(() => {
    wasSearchingRef.current = true;
    setState((prev) => ({ ...prev, roomError: null, searchingMatch: true }));
    queueOrSendAction({ type: 'JOIN_MATCHMAKING' });
  }, [queueOrSendAction]);

  const leaveMatchmaking = useCallback(() => {
    wasSearchingRef.current = false;
    pendingActionRef.current = null;
    sendWs({ type: 'LEAVE_MATCHMAKING' });
    setState((prev) => ({ ...prev, searchingMatch: false }));
  }, [sendWs]);

  const createPrivateRoom = useCallback(() => {
    setState((prev) => ({ ...prev, roomError: null }));
    if (!queueOrSendAction({ type: 'CREATE_PRIVATE_ROOM' })) {
      setState((prev) => ({
        ...prev,
        roomError: 'Подключение к серверу... Комната откроется автоматически.',
      }));
    }
  }, [queueOrSendAction]);

  const joinPrivateRoom = useCallback(
    (roomCode: string) => {
      setState((prev) => ({ ...prev, roomError: null }));
      if (!queueOrSendAction({ type: 'JOIN_PRIVATE_ROOM', roomCode })) {
        setState((prev) => ({
          ...prev,
          roomError:
            'Подключение к серверу... Вход в комнату выполнится автоматически.',
        }));
      }
    },
    [queueOrSendAction],
  );

  const joinTableByInvite = useCallback(
    (inviteToken: string) => {
      setState((prev) => ({ ...prev, roomError: null }));
      if (!queueOrSendAction({ type: 'JOIN_TABLE_INVITE', inviteToken })) {
        setState((prev) => ({
          ...prev,
          roomError:
            'Подключение к игровому столу... Пожалуйста, подождите.',
        }));
      }
    },
    [queueOrSendAction],
  );

  const challengeFriend = useCallback(
    (targetPlayerId: string) => {
      setState((prev) => ({ ...prev, roomError: null }));
      queueOrSendAction({ type: 'CHALLENGE_FRIEND', targetPlayerId });
    },
    [queueOrSendAction],
  );

  const leaveRoom = useCallback(
    (roomId: string) => {
      pendingMoveRef.current = null;
      if (moveAckTimerRef.current !== null) {
        window.clearTimeout(moveAckTimerRef.current);
        moveAckTimerRef.current = null;
      }
      sendWs({ type: 'LEAVE_ROOM', roomId });
      setState((prev) => ({ ...prev, activeRoom: null, roomError: null }));
    },
    [sendWs],
  );

  const clearRoomLocally = useCallback(() => {
    pendingMoveRef.current = null;
    if (moveAckTimerRef.current !== null) {
      window.clearTimeout(moveAckTimerRef.current);
      moveAckTimerRef.current = null;
    }
    setState((prev) => ({ ...prev, activeRoom: null, roomError: null }));
  }, []);

  const sendMove = useCallback(
    (
      roomId: string,
      from: Position,
      to: Position,
      expectedMoveCount?: number,
    ): boolean => {
      pendingMoveRef.current = {
        roomId,
        from,
        to,
        expectedMoveCount,
        queuedAt: Date.now(),
      };

      const sent = sendWs({
        type: 'MAKE_MOVE',
        roomId,
        from,
        to,
        expectedMoveCount,
      });

      if (moveAckTimerRef.current !== null) {
        window.clearTimeout(moveAckTimerRef.current);
      }

      // If move isn't acknowledged by server ROOM_STATE within 2.5s, probe socket and resync/reconnect
      moveAckTimerRef.current = window.setTimeout(() => {
        const pending = pendingMoveRef.current;
        if (!pending || pending.roomId !== roomId) return;

        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'PING' }));
            ws.send(JSON.stringify({ type: 'REJOIN_ROOM', roomId }));
            if (pongTimeoutRef.current !== null) {
              window.clearTimeout(pongTimeoutRef.current);
            }
            pongTimeoutRef.current = window.setTimeout(() => {
              if (wsRef.current === ws && tokenRef.current) {
                connectWebSocket(tokenRef.current, true);
              }
            }, 2500);
          } catch {
            if (tokenRef.current) connectWebSocket(tokenRef.current, true);
          }
        } else if (tokenRef.current) {
          connectWebSocket(tokenRef.current);
        }
      }, 2500);

      if (
        !sent &&
        tokenRef.current &&
        (!wsRef.current ||
          wsRef.current.readyState === WebSocket.CLOSED ||
          wsRef.current.readyState === WebSocket.CLOSING)
      ) {
        connectWebSocket(tokenRef.current);
      }

      return sent;
    },
    [connectWebSocket, sendWs],
  );

  const resignRoom = useCallback(
    (roomId: string) => {
      sendWs({ type: 'RESIGN', roomId });
    },
    [sendWs],
  );

  const offerDraw = useCallback(
    (roomId: string) => {
      sendWs({ type: 'OFFER_DRAW', roomId });
    },
    [sendWs],
  );

  const respondDraw = useCallback(
    (roomId: string, accept: boolean) => {
      sendWs({ type: 'RESPOND_DRAW', roomId, accept });
    },
    [sendWs],
  );

  const offerRematch = useCallback(
    (roomId: string) => {
      sendWs({ type: 'OFFER_REMATCH', roomId });
    },
    [sendWs],
  );

  const searchPlayers = useCallback(
    async (query: string): Promise<PlayerSearchResult[]> => {
      const token = tokenRef.current;
      if (!token) throw new Error('Требуется авторизация');
      const res = await fetch(
        `/api/players/search?q=${encodeURIComponent(query)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (!res.ok) {
        throw new Error('Ошибка поиска игроков');
      }
      const data = await res.json();
      return (data.results ?? []) as PlayerSearchResult[];
    },
    [],
  );

  const sendFriendRequest = useCallback(
    async (targetPlayerId: string): Promise<void> => {
      const token = tokenRef.current;
      if (!token) throw new Error('Требуется авторизация');
      const res = await fetch('/api/friends/request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ targetPlayerId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось отправить заявку');
      }
      await fetchFriends();
    },
    [fetchFriends],
  );

  const respondFriendRequest = useCallback(
    async (requestId: string, accept: boolean): Promise<void> => {
      const token = tokenRef.current;
      if (!token) throw new Error('Требуется авторизация');
      const res = await fetch('/api/friends/respond', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ requestId, accept }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось обработать заявку');
      }
      await Promise.all([
        fetchFriends(),
        fetchNotifications(),
        refreshProfileAndHistory(),
      ]);
    },
    [fetchFriends, fetchNotifications, refreshProfileAndHistory],
  );

  const removeFriend = useCallback(
    async (friendId: string): Promise<void> => {
      const token = tokenRef.current;
      if (!token) throw new Error('Требуется авторизация');
      const res = await fetch(`/api/friends/${encodeURIComponent(friendId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new Error('Не удалось удалить из друзей');
      }
      await fetchFriends();
    },
    [fetchFriends],
  );

  const markNotificationsRead = useCallback(async (id?: string) => {
    const token = tokenRef.current;
    if (!token) return;
    try {
      const res = await fetch('/api/notifications/read', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(id ? { id } : {}),
      });
      if (!res.ok) return;
      const data = await res.json();
      setState((prev) => ({
        ...prev,
        unreadNotificationsCount:
          typeof data.unreadCount === 'number' ? data.unreadCount : 0,
        notifications: prev.notifications.map((n) =>
          !id || n.id === id ? { ...n, read: true } : n,
        ),
      }));
    } catch {
      // Ignore
    }
  }, []);

  const updateProfile = useCallback(
    async (updates: {
      displayName?: string;
      username?: string;
      bio?: string;
      avatarUrl?: string | null;
    }): Promise<UserProfile> => {
      const token = tokenRef.current;
      if (!token) throw new Error('Требуется авторизация');
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(updates),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось сохранить профиль');
      }
      setState((prev) => ({
        ...prev,
        profile: data.profile,
      }));
      fetchLeaderboard('global');
      return data.profile as UserProfile;
    },
    [fetchLeaderboard],
  );

  const applyServerProfileSync = useCallback(
    (profile: UserProfile | undefined, history: MatchRecord[] | undefined) => {
      setState((prev) => ({
        ...prev,
        profile: profile ?? prev.profile,
        history: history ?? prev.history,
      }));
    },
    [],
  );

  const clearRoomError = useCallback(() => {
    setState((prev) => ({ ...prev, roomError: null }));
  }, []);

  const verifySubscription = useCallback(async (): Promise<SubscriptionStatus | null> => {
    const token = tokenRef.current;
    if (!token) return null;
    setState((prev) => ({ ...prev, checkingSubscription: true }));
    try {
      const res = await fetch('/api/subscription/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        setState((prev) => ({ ...prev, checkingSubscription: false }));
        return null;
      }
      const data = await res.json();
      const status = (data.subscriptionStatus ?? null) as SubscriptionStatus | null;
      setState((prev) => ({
        ...prev,
        checkingSubscription: false,
        subscriptionStatus: status ?? prev.subscriptionStatus,
      }));
      return status;
    } catch {
      setState((prev) => ({ ...prev, checkingSubscription: false }));
      return null;
    }
  }, []);

  const refreshReferralCompetition = useCallback(async (): Promise<void> => {
    const token = tokenRef.current;
    if (!token) return;
    try {
      const res = await fetch('/api/referral-competition', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.referralCompetition) {
        setState((prev) => ({
          ...prev,
          referralCompetition: data.referralCompetition,
        }));
      }
    } catch {
      // Ignore transient refresh errors
    }
  }, []);

  const markWelcomeSeen = useCallback(async (): Promise<void> => {
    const token = tokenRef.current;
    setState((prev) => ({
      ...prev,
      profile: prev.profile ? { ...prev.profile, welcomeShown: true } : prev.profile,
    }));
    if (!token) return;
    try {
      const res = await fetch('/api/profile/welcome-seen', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.profile) {
        setState((prev) => ({
          ...prev,
          profile: data.profile,
        }));
      }
    } catch {
      // Non-blocking; local state already dismissed modal for current session
    }
  }, []);

  // UNO Client Actions
  const createUnoFriendsRoom = useCallback(
    (playerCount: UnoPlayerCount) => {
      setState((prev) => ({ ...prev, roomError: null }));
      queueOrSendAction({ type: 'UNO_CREATE_FRIENDS_ROOM', playerCount });
    },
    [queueOrSendAction],
  );

  const joinUnoFriendsRoom = useCallback(
    (params: { roomCode?: string; inviteToken?: string }) => {
      setState((prev) => ({ ...prev, roomError: null }));
      queueOrSendAction({ type: 'UNO_JOIN_FRIENDS_ROOM', ...params });
    },
    [queueOrSendAction],
  );

  const startUnoFriendsGame = useCallback(
    (roomId: string) => {
      setState((prev) => ({ ...prev, roomError: null }));
      sendWs({ type: 'UNO_START_FRIENDS_GAME', roomId });
    },
    [sendWs],
  );

  const cancelUnoRoom = useCallback(
    (roomId: string) => {
      sendWs({ type: 'UNO_CANCEL_ROOM', roomId });
      setState((prev) => ({ ...prev, unoRoom: null, roomError: null }));
    },
    [sendWs],
  );

  const joinUnoMatchmaking = useCallback(
    (playerCount: UnoPlayerCount) => {
      wasSearchingUnoRef.current = playerCount;
      setState((prev) => ({
        ...prev,
        roomError: null,
        unoMatchmaking: {
          searching: true,
          playerCount,
          foundCount: 1,
          targetCount: playerCount,
        },
      }));
      queueOrSendAction({ type: 'UNO_JOIN_MATCHMAKING', playerCount });
    },
    [queueOrSendAction],
  );

  const leaveUnoMatchmaking = useCallback(() => {
    wasSearchingUnoRef.current = null;
    pendingActionRef.current = null;
    sendWs({ type: 'UNO_LEAVE_MATCHMAKING' });
    setState((prev) => ({
      ...prev,
      unoMatchmaking: {
        searching: false,
        playerCount: null,
        foundCount: 0,
        targetCount: null,
      },
    }));
  }, [sendWs]);

  const createUnoBotGame = useCallback(
    (playerCount: UnoPlayerCount, difficulty: UnoBotDifficulty) => {
      setState((prev) => ({ ...prev, roomError: null }));
      queueOrSendAction({
        type: 'UNO_CREATE_BOT_GAME',
        playerCount,
        difficulty,
      });
    },
    [queueOrSendAction],
  );

  const leaveUnoRoom = useCallback(
    (roomId: string) => {
      sendWs({ type: 'UNO_LEAVE_ROOM', roomId });
      setState((prev) => ({ ...prev, unoRoom: null, roomError: null }));
    },
    [sendWs],
  );

  const clearUnoRoomLocally = useCallback(() => {
    setState((prev) => ({ ...prev, unoRoom: null, roomError: null }));
  }, []);

  const playUnoCard = useCallback(
    (
      roomId: string,
      cardId: string,
      chosenColor?: UnoColor,
      expectedTurnSeq?: number,
    ) => {
      sendWs({
        type: 'UNO_PLAY_CARD',
        roomId,
        cardId,
        chosenColor,
        expectedTurnSeq,
      });
    },
    [sendWs],
  );

  const drawUnoCard = useCallback(
    (roomId: string, expectedTurnSeq?: number) => {
      sendWs({ type: 'UNO_DRAW_CARD', roomId, expectedTurnSeq });
    },
    [sendWs],
  );

  const passUnoTurn = useCallback(
    (roomId: string, expectedTurnSeq?: number) => {
      sendWs({ type: 'UNO_PASS_TURN', roomId, expectedTurnSeq });
    },
    [sendWs],
  );

  const callUno = useCallback(
    (roomId: string) => {
      sendWs({ type: 'UNO_CALL_UNO', roomId });
    },
    [sendWs],
  );

  const catchUno = useCallback(
    (roomId: string, targetSeat: number) => {
      sendWs({ type: 'UNO_CATCH_UNO', roomId, targetSeat });
    },
    [sendWs],
  );

  const respondWild4Challenge = useCallback(
    (roomId: string, challenge: boolean) => {
      sendWs({ type: 'UNO_RESPOND_WILD4', roomId, challenge });
    },
    [sendWs],
  );

  const offerUnoRematch = useCallback(
    (roomId: string) => {
      sendWs({ type: 'UNO_OFFER_REMATCH', roomId });
    },
    [sendWs],
  );

  const declineUnoRematch = useCallback(
    (roomId: string) => {
      sendWs({ type: 'UNO_DECLINE_REMATCH', roomId });
    },
    [sendWs],
  );

  const setUnoPaused = useCallback(
    (roomId: string, paused: boolean) => {
      sendWs({ type: 'UNO_SET_PAUSED', roomId, paused });
    },
    [sendWs],
  );

  const challengeFriendToUno = useCallback(
    (targetPlayerId: string, playerCount: UnoPlayerCount) => {
      setState((prev) => ({ ...prev, roomError: null }));
      queueOrSendAction({
        type: 'UNO_CHALLENGE_FRIEND',
        targetPlayerId,
        playerCount,
      });
    },
    [queueOrSendAction],
  );

  const fetchUnoLeaderboard = useCallback(async () => {
    const token = tokenRef.current;
    if (!token) return;
    setState((prev) => ({
      ...prev,
      unoLeaderboardLoading: true,
      unoLeaderboardError: null,
    }));
    try {
      const res = await fetch('/api/uno/leaderboard', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new Error('Не удалось загрузить рейтинг UNO');
      }
      const data = (await res.json()) as UnoLeaderboardResponse;
      setState((prev) => ({
        ...prev,
        unoLeaderboard: data,
        unoLeaderboardLoading: false,
        unoLeaderboardError: null,
      }));
    } catch (err) {
      setState((prev) => ({
        ...prev,
        unoLeaderboardLoading: false,
        unoLeaderboardError:
          err instanceof Error ? err.message : 'Ошибка загрузки рейтинга UNO',
      }));
    }
  }, []);

  const subscriptionBlocked = Boolean(
    state.subscriptionStatus &&
      state.subscriptionStatus.enabled &&
      !state.subscriptionStatus.isSubscribed,
  );

  useEffect(() => {
    if (
      !state.ready ||
      !state.wsConnected ||
      subscriptionBlocked ||
      launchedInviteProcessedRef.current
    ) {
      return;
    }

    const unoInvite = pendingUnoInviteTokenRef.current;
    if (unoInvite) {
      pendingUnoInviteTokenRef.current = null;
      launchedInviteProcessedRef.current = true;
      sendWs({ type: 'UNO_JOIN_FRIENDS_ROOM', inviteToken: unoInvite });
      return;
    }

    const tokenToJoin = pendingTableInviteTokenRef.current;
    if (tokenToJoin) {
      pendingTableInviteTokenRef.current = null;
      launchedInviteProcessedRef.current = true;
      sendWs({ type: 'JOIN_TABLE_INVITE', inviteToken: tokenToJoin });
      return;
    }

    const inviteCode = getLaunchStartRoomCode();
    if (inviteCode) {
      launchedInviteProcessedRef.current = true;
      sendWs({ type: 'JOIN_PRIVATE_ROOM', roomCode: inviteCode });
      return;
    }

    launchedInviteProcessedRef.current = true;
  }, [state.ready, state.wsConnected, subscriptionBlocked, sendWs]);

  useEffect(() => {
    const onWatch = (evt: Event) => {
      const gameId = (evt as CustomEvent<{ gameId: string | null }>).detail?.gameId;
      if (gameId) {
        sendWs({ type: 'WATCH_SOZ_GAME', gameId });
      } else {
        sendWs({ type: 'UNWATCH_SOZ_GAME' });
      }
    };
    window.addEventListener('playx:soz-watch', onWatch);
    return () => {
      window.removeEventListener('playx:soz-watch', onWatch);
    };
  }, [sendWs]);

  return {
    ...state,
    clearRoomError,
    verifySubscription,
    refreshReferralCompetition,
    markWelcomeSeen,
    joinRandomMatchmaking,
    leaveMatchmaking,
    createPrivateRoom,
    joinPrivateRoom,
    joinTableByInvite,
    challengeFriend,
    leaveRoom,
    clearRoomLocally,
    sendMove,
    resignRoom,
    offerDraw,
    respondDraw,
    offerRematch,
    refreshProfileAndHistory,
    applyServerProfileSync,
    fetchLeaderboard,
    fetchFriends,
    searchPlayers,
    sendFriendRequest,
    respondFriendRequest,
    removeFriend,
    fetchNotifications,
    markNotificationsRead,
    updateProfile,
    // UNO Actions
    createUnoFriendsRoom,
    joinUnoFriendsRoom,
    startUnoFriendsGame,
    cancelUnoRoom,
    joinUnoMatchmaking,
    leaveUnoMatchmaking,
    createUnoBotGame,
    leaveUnoRoom,
    clearUnoRoomLocally,
    playUnoCard,
    drawUnoCard,
    passUnoTurn,
    callUno,
    catchUno,
    respondWild4Challenge,
    offerUnoRematch,
    declineUnoRematch,
    setUnoPaused,
    challengeFriendToUno,
    fetchUnoLeaderboard,
  };
}
