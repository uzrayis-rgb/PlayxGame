import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  applyStepMove,
  createInitialBoard,
  findMatchingLegalMove,
  formatMoveNotation,
  getOpponent,
  serializeBoardPosition,
  type BoardState,
  type MoveHistoryEntry,
  type PlayerColor,
  type Position,
} from '../src/shared/checkersEngine.ts';
import type {
  AppNotification,
  OnlineCheckersRoomState,
  RoomPlayerInfo,
  WsClientMessage,
  WsServerMessage,
} from '../src/shared/types.ts';
import {
  buildTableInviteLink,
  createGameTableRecord,
  createNotification,
  finalizeMatchInDb,
  getFriendIds,
  getGameTableByInviteToken,
  getGameTableByRoomCode,
  getSozPublicRoomSnapshotById,
  getTopLeaderboard,
  getUserById,
  isPlayerSubscriptionSatisfied,
  normalizeGameInviteToken,
  updateGameTableStatus,
} from './db.ts';
import {
  handleUnoWsMessage,
  initUnoManagerCallbacks,
  isUnoWsMessage,
  onUnoPlayerSocketConnected,
  onUnoPlayerSocketDisconnected,
} from './unoManager.ts';

const INITIAL_CLOCK_MS = 5 * 60 * 1000; // 5:00 per player
const CLOCK_INCREMENT_MS = 3 * 1000; // +3s per completed turn
const RECONNECT_GRACE_MS = 60 * 1000; // 60s reconnect window
const WAITING_ROOM_TTL_MS = 30 * 60 * 1000; // 30 minutes invite window

interface InternalRoom {
  roomId: string;
  roomCode: string;
  inviteToken: string;
  expiresAt: number;
  isPrivate: boolean;
  isRanked: boolean;
  status: 'waiting' | 'playing' | 'finished' | 'cancelled';
  board: BoardState;
  currentTurn: PlayerColor;
  mustContinueFrom: Position | null;
  lastMove: { from: Position; to: Position } | null;
  moveCount: number;
  quietMovesCount: number;
  capturedByWhite: number;
  capturedByBlack: number;
  kingsPromoted: number;
  moveHistory: MoveHistoryEntry[];
  positionCounts: Record<string, number>;
  whitePlayerId: string | null;
  blackPlayerId: string | null;
  whiteTimeMs: number;
  blackTimeMs: number;
  turnStartedAt: number | null;
  matchStartedAt: number | null;
  drawOfferBy: PlayerColor | null;
  rematchVotes: {
    white?: boolean;
    black?: boolean;
  };
  winner: PlayerColor | 'draw' | null;
  winReason: string | null;
  ratingDelta: { white: number; black: number } | null;
  matchSeq: number;
  disconnectTimers: {
    white?: ReturnType<typeof setTimeout>;
    black?: ReturnType<typeof setTimeout>;
  };
  updatedAt: number;
}

const playerSockets = new Map<string, Set<WebSocket>>();
const matchmakingQueue: string[] = [];
const roomsById = new Map<string, InternalRoom>();
const roomsByCode = new Map<string, InternalRoom>();
const roomsByInviteToken = new Map<string, InternalRoom>();
const playerActiveRoomId = new Map<string, string>();
const sozRoomWatchers = new Map<string, Set<string>>();
const playerWatchedSozGame = new Map<string, string>();

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateUniqueRoomCode(): string {
  for (let i = 0; i < 20; i++) {
    let code = '';
    for (let k = 0; k < 6; k++) {
      code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    if (!roomsByCode.has(code)) return code;
  }
  return `PX${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function generateUniqueInviteToken(): string {
  for (let i = 0; i < 10; i++) {
    const token = `game_${crypto.randomBytes(10).toString('hex')}`;
    if (!roomsByInviteToken.has(token.toLowerCase())) {
      return token;
    }
  }
  return `game_${crypto.randomBytes(12).toString('hex')}`;
}

function sendWs(ws: WebSocket, msg: WsServerMessage): void {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(msg));
  }
}

function sendToPlayer(playerId: string, msg: WsServerMessage): void {
  const sockets = playerSockets.get(playerId);
  if (!sockets) return;
  for (const ws of sockets) {
    sendWs(ws, msg);
  }
}

function broadcastOnlineCount(): void {
  const count = playerSockets.size;
  const msg: WsServerMessage = { type: 'ONLINE_COUNT', onlinePlayers: count };
  const payload = JSON.stringify(msg);
  for (const sockets of playerSockets.values()) {
    for (const ws of sockets) {
      if (ws.readyState === 1) {
        ws.send(payload);
      }
    }
  }
}

export function isPlayerOnline(playerId: string): boolean {
  return (playerSockets.get(playerId)?.size ?? 0) > 0;
}

export function pushNotificationToPlayer(
  playerId: string,
  notification: AppNotification,
): void {
  sendToPlayer(playerId, {
    type: 'NOTIFICATION_PUSH',
    notification,
  });
}

initUnoManagerCallbacks({
  sendToPlayer,
  sendWs,
  isPlayerOnline,
  pushNotification: pushNotificationToPlayer,
});

function unwatchSozGameForPlayer(playerId: string): void {
  const prevGameId = playerWatchedSozGame.get(playerId);
  if (!prevGameId) return;
  playerWatchedSozGame.delete(playerId);
  const set = sozRoomWatchers.get(prevGameId);
  if (set) {
    set.delete(playerId);
    if (set.size === 0) {
      sozRoomWatchers.delete(prevGameId);
    }
  }
}

export async function broadcastSozGameRoom(gameId: string): Promise<void> {
  const snapshot = await getSozPublicRoomSnapshotById(gameId);
  const recipients = new Set<string>();
  const watchers = sozRoomWatchers.get(gameId);
  if (watchers) {
    for (const pid of watchers) recipients.add(pid);
  }
  if (snapshot) {
    for (const p of snapshot.players) {
      recipients.add(`tg_${p.telegramId}`);
    }
  }
  if (recipients.size === 0) return;
  const msg: WsServerMessage = { type: 'SOZ_GAME_STATE', room: snapshot };
  for (const pid of recipients) {
    sendToPlayer(pid, msg);
  }
}

async function notifyFriendsOnlineStatus(
  playerId: string,
  online: boolean,
): Promise<void> {
  const friendIds = await getFriendIds(playerId);
  if (friendIds.length === 0) return;
  const msg: WsServerMessage = {
    type: 'FRIEND_STATUS_CHANGED',
    playerId,
    online,
  };
  for (const friendId of friendIds) {
    sendToPlayer(friendId, msg);
  }
}

export function getOnlinePlayersCount(): number {
  return playerSockets.size;
}

async function buildPlayerInfo(
  playerId: string | null,
): Promise<RoomPlayerInfo | null> {
  if (!playerId) return null;
  const user = await getUserById(playerId);
  if (!user) return null;
  const connected = (playerSockets.get(playerId)?.size ?? 0) > 0;
  return {
    playerId: user.playerId,
    publicId: user.publicId,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    rating: user.rating,
    connected,
  };
}

function getEffectiveClocks(room: InternalRoom): {
  whiteTimeMs: number;
  blackTimeMs: number;
} {
  if (room.status !== 'playing' || room.turnStartedAt === null) {
    return {
      whiteTimeMs: room.whiteTimeMs,
      blackTimeMs: room.blackTimeMs,
    };
  }
  const elapsed = Math.max(0, Date.now() - room.turnStartedAt);
  if (room.currentTurn === 'white') {
    return {
      whiteTimeMs: Math.max(0, room.whiteTimeMs - elapsed),
      blackTimeMs: room.blackTimeMs,
    };
  }
  return {
    whiteTimeMs: room.whiteTimeMs,
    blackTimeMs: Math.max(0, room.blackTimeMs - elapsed),
  };
}

export async function serializeRoomState(
  room: InternalRoom,
): Promise<OnlineCheckersRoomState> {
  const clocks = getEffectiveClocks(room);
  const [whitePlayer, blackPlayer] = await Promise.all([
    buildPlayerInfo(room.whitePlayerId),
    buildPlayerInfo(room.blackPlayerId),
  ]);
  return {
    roomId: room.roomId,
    roomCode: room.roomCode,
    inviteToken: room.inviteToken,
    inviteUrl: buildTableInviteLink(room.inviteToken),
    gameId: 'checkers',
    isPrivate: room.isPrivate,
    isRanked: room.isRanked,
    status: room.status,
    board: room.board,
    currentTurn: room.currentTurn,
    mustContinueFrom: room.mustContinueFrom,
    lastMove: room.lastMove,
    moveCount: room.moveCount,
    quietMovesCount: room.quietMovesCount,
    capturedByWhite: room.capturedByWhite,
    capturedByBlack: room.capturedByBlack,
    kingsPromoted: room.kingsPromoted,
    moveHistory: room.moveHistory,
    whitePlayer,
    blackPlayer,
    whiteTimeMs: clocks.whiteTimeMs,
    blackTimeMs: clocks.blackTimeMs,
    turnStartedAt: room.turnStartedAt,
    drawOfferBy: room.drawOfferBy,
    rematchVotes: room.rematchVotes,
    winner: room.winner,
    winReason: room.winReason,
    ratingDelta: room.ratingDelta,
    matchSeq: room.matchSeq,
    serverTimeMs: Date.now(),
  };
}

async function broadcastRoomState(room: InternalRoom): Promise<void> {
  const msg: WsServerMessage = {
    type: 'ROOM_STATE',
    room: await serializeRoomState(room),
  };
  if (room.whitePlayerId) sendToPlayer(room.whitePlayerId, msg);
  if (room.blackPlayerId) sendToPlayer(room.blackPlayerId, msg);
}

function clearDisconnectTimers(room: InternalRoom): void {
  if (room.disconnectTimers.white) {
    clearTimeout(room.disconnectTimers.white);
    delete room.disconnectTimers.white;
  }
  if (room.disconnectTimers.black) {
    clearTimeout(room.disconnectTimers.black);
    delete room.disconnectTimers.black;
  }
}

async function concludeRoomMatch(
  room: InternalRoom,
  winner: PlayerColor | 'draw',
  reason: string,
): Promise<void> {
  if (room.status === 'finished') return;
  room.status = 'finished';
  clearDisconnectTimers(room);

  const clocks = getEffectiveClocks(room);
  room.whiteTimeMs = clocks.whiteTimeMs;
  room.blackTimeMs = clocks.blackTimeMs;
  room.turnStartedAt = null;
  room.winner = winner;
  room.winReason = reason;
  room.drawOfferBy = null;
  room.updatedAt = Date.now();

  updateGameTableStatus({
    tableId: room.roomId,
    status: 'finished',
  }).catch((err) => {
    console.error('Failed to update finished game table status:', err);
  });

  if (room.whitePlayerId && room.blackPlayerId) {
    const [whiteUser, blackUser] = await Promise.all([
      getUserById(room.whitePlayerId),
      getUserById(room.blackPlayerId),
    ]);
    const durationSec = room.matchStartedAt
      ? Math.max(1, Math.round((Date.now() - room.matchStartedAt) / 1000))
      : 1;

    const deltas = await finalizeMatchInDb({
      matchId: `${room.roomId}_${room.matchSeq}`,
      gameId: 'checkers',
      mode: room.isPrivate ? 'online_friend' : 'online_ranked',
      whitePlayerId: room.whitePlayerId,
      whiteName: whiteUser?.displayName ?? 'Белые',
      blackPlayerId: room.blackPlayerId,
      blackName: blackUser?.displayName ?? 'Чёрные',
      winner,
      winReason: reason,
      totalMoves: room.moveCount,
      durationSec,
      moveHistory: room.moveHistory,
      isRanked: room.isRanked,
    });

    room.ratingDelta = {
      white: deltas.whiteDelta,
      black: deltas.blackDelta,
    };

    const [leaderboard, updatedWhite, updatedBlack] = await Promise.all([
      getTopLeaderboard(3, isPlayerOnline),
      getUserById(room.whitePlayerId, Boolean(whiteUser?.isTelegramVerified)),
      getUserById(room.blackPlayerId, Boolean(blackUser?.isTelegramVerified)),
    ]);

    if (updatedWhite) {
      sendToPlayer(room.whitePlayerId, {
        type: 'PROFILE_SYNC',
        profile: updatedWhite,
        leaderboard,
      });
    }
    if (updatedBlack) {
      sendToPlayer(room.blackPlayerId, {
        type: 'PROFILE_SYNC',
        profile: updatedBlack,
        leaderboard,
      });
    }
  }

  await broadcastRoomState(room);
}

function cancelWaitingRoom(
  room: InternalRoom,
  dbStatus: 'cancelled' | 'expired',
): void {
  room.status = 'cancelled';
  clearDisconnectTimers(room);
  roomsByCode.delete(room.roomCode);
  roomsByInviteToken.delete(room.inviteToken.toLowerCase());
  roomsById.delete(room.roomId);
  if (room.whitePlayerId && playerActiveRoomId.get(room.whitePlayerId) === room.roomId) {
    playerActiveRoomId.delete(room.whitePlayerId);
  }
  updateGameTableStatus({
    tableId: room.roomId,
    status: dbStatus,
  }).catch((err) => {
    console.error('Failed to cancel game table in DB:', err);
  });
}

function createRoomInternal(params: {
  isPrivate: boolean;
  isRanked: boolean;
  whitePlayerId: string;
  blackPlayerId: string | null;
}): InternalRoom {
  const roomId = crypto.randomUUID();
  const roomCode = generateUniqueRoomCode();
  const inviteToken = generateUniqueInviteToken();
  const initialBoard = createInitialBoard();
  const now = Date.now();
  const expiresAt = now + WAITING_ROOM_TTL_MS;
  const isReady = Boolean(params.whitePlayerId && params.blackPlayerId);

  const room: InternalRoom = {
    roomId,
    roomCode,
    inviteToken,
    expiresAt,
    isPrivate: params.isPrivate,
    isRanked: params.isRanked,
    status: isReady ? 'playing' : 'waiting',
    board: initialBoard,
    currentTurn: 'white',
    mustContinueFrom: null,
    lastMove: null,
    moveCount: 0,
    quietMovesCount: 0,
    capturedByWhite: 0,
    capturedByBlack: 0,
    kingsPromoted: 0,
    moveHistory: [],
    positionCounts: {
      [serializeBoardPosition(initialBoard, 'white')]: 1,
    },
    whitePlayerId: params.whitePlayerId,
    blackPlayerId: params.blackPlayerId,
    whiteTimeMs: INITIAL_CLOCK_MS,
    blackTimeMs: INITIAL_CLOCK_MS,
    turnStartedAt: isReady ? now : null,
    matchStartedAt: isReady ? now : null,
    drawOfferBy: null,
    rematchVotes: {},
    winner: null,
    winReason: null,
    ratingDelta: null,
    matchSeq: 1,
    disconnectTimers: {},
    updatedAt: now,
  };

  roomsById.set(roomId, room);
  roomsByCode.set(roomCode, room);
  roomsByInviteToken.set(inviteToken.toLowerCase(), room);
  playerActiveRoomId.set(params.whitePlayerId, roomId);
  if (params.blackPlayerId) {
    playerActiveRoomId.set(params.blackPlayerId, roomId);
  }

  createGameTableRecord({
    tableId: roomId,
    roomCode,
    inviteToken,
    gameId: 'checkers',
    isPrivate: params.isPrivate,
    status: isReady ? 'playing' : 'waiting',
    hostPlayerId: params.whitePlayerId,
    guestPlayerId: params.blackPlayerId,
    expiresAt: new Date(expiresAt).toISOString(),
  }).catch((err) => {
    console.error('Failed to persist game table:', err);
  });

  return room;
}

export async function getLiveTableStatusForInvite(rawToken: string): Promise<{
  tableId: string;
  inviteToken: string;
  roomCode: string;
  status: 'waiting' | 'playing' | 'finished' | 'cancelled' | 'expired';
  hostPlayerId: string;
  guestPlayerId: string | null;
} | null> {
  const token = normalizeGameInviteToken(rawToken);
  if (!token) return null;

  const liveRoom = roomsByInviteToken.get(token.toLowerCase());
  if (liveRoom) {
    if (liveRoom.status === 'waiting' && Date.now() > liveRoom.expiresAt) {
      cancelWaitingRoom(liveRoom, 'expired');
      return {
        tableId: liveRoom.roomId,
        inviteToken: liveRoom.inviteToken,
        roomCode: liveRoom.roomCode,
        status: 'expired',
        hostPlayerId: liveRoom.whitePlayerId ?? '',
        guestPlayerId: liveRoom.blackPlayerId,
      };
    }
    return {
      tableId: liveRoom.roomId,
      inviteToken: liveRoom.inviteToken,
      roomCode: liveRoom.roomCode,
      status: liveRoom.status,
      hostPlayerId: liveRoom.whitePlayerId ?? '',
      guestPlayerId: liveRoom.blackPlayerId,
    };
  }

  const dbTable = await getGameTableByInviteToken(token);
  if (!dbTable) return null;
  const expiredByTime =
    dbTable.status === 'waiting' && Date.parse(dbTable.expiresAt) < Date.now();
  return {
    tableId: dbTable.tableId,
    inviteToken: dbTable.inviteToken,
    roomCode: dbTable.roomCode,
    status: expiredByTime ? 'expired' : dbTable.status,
    hostPlayerId: dbTable.hostPlayerId,
    guestPlayerId: dbTable.guestPlayerId,
  };
}

function removeFromQueue(playerId: string): void {
  const idx = matchmakingQueue.indexOf(playerId);
  if (idx !== -1) {
    matchmakingQueue.splice(idx, 1);
  }
}

export async function getActiveRoomForPlayer(
  playerId: string,
): Promise<OnlineCheckersRoomState | null> {
  const roomId = playerActiveRoomId.get(playerId);
  if (!roomId) return null;
  const room = roomsById.get(roomId);
  if (!room || room.status === 'cancelled') {
    playerActiveRoomId.delete(playerId);
    return null;
  }
  if (room.status === 'finished' && Date.now() - room.updatedAt > 120_000) {
    playerActiveRoomId.delete(playerId);
    return null;
  }
  return serializeRoomState(room);
}

export async function registerPlayerSocket(
  playerId: string,
  ws: WebSocket,
): Promise<void> {
  let set = playerSockets.get(playerId);
  const wasOffline = !set || set.size === 0;
  if (!set) {
    set = new Set();
    playerSockets.set(playerId, set);
  }
  set.add(ws);

  // Clear reconnect abandonment timer if player belongs to an active room
  const activeId = playerActiveRoomId.get(playerId);
  if (activeId) {
    const room = roomsById.get(activeId);
    if (room) {
      if (room.whitePlayerId === playerId && room.disconnectTimers.white) {
        clearTimeout(room.disconnectTimers.white);
        delete room.disconnectTimers.white;
      }
      if (room.blackPlayerId === playerId && room.disconnectTimers.black) {
        clearTimeout(room.disconnectTimers.black);
        delete room.disconnectTimers.black;
      }
      if (room.status === 'playing' || room.status === 'waiting') {
        await broadcastRoomState(room);
      }
    }
  }

  broadcastOnlineCount();
  await onUnoPlayerSocketConnected(playerId);
  if (wasOffline) {
    await notifyFriendsOnlineStatus(playerId, true);
  }
}

export async function unregisterPlayerSocket(
  playerId: string,
  ws: WebSocket,
): Promise<void> {
  const set = playerSockets.get(playerId);
  let wentOffline = false;
  if (set) {
    set.delete(ws);
    if (set.size === 0) {
      playerSockets.delete(playerId);
      removeFromQueue(playerId);
      unwatchSozGameForPlayer(playerId);
      wentOffline = true;

      // Start reconnect grace timer if player disconnected during an active match
      const activeId = playerActiveRoomId.get(playerId);
      if (activeId) {
        const room = roomsById.get(activeId);
        if (room && room.status === 'playing') {
          const color: PlayerColor | null =
            room.whitePlayerId === playerId
              ? 'white'
              : room.blackPlayerId === playerId
                ? 'black'
                : null;
          if (color) {
            await broadcastRoomState(room);
            room.disconnectTimers[color] = setTimeout(() => {
              const stillOffline = (playerSockets.get(playerId)?.size ?? 0) === 0;
              if (stillOffline && room.status === 'playing') {
                const opp = getOpponent(color);
                concludeRoomMatch(
                  room,
                  opp,
                  'Соперник отключился и не вернулся в игру',
                ).catch((err) => {
                  console.error('Failed to conclude disconnected match:', err);
                });
              }
            }, RECONNECT_GRACE_MS);
          }
        }
      }
    }
  }

  broadcastOnlineCount();
  if (wentOffline) {
    await onUnoPlayerSocketDisconnected(playerId);
    await notifyFriendsOnlineStatus(playerId, false);
  }
}

export async function handleWsClientMessage(
  playerId: string,
  ws: WebSocket,
  rawMsg: WsClientMessage,
): Promise<void> {
  if (isUnoWsMessage(rawMsg)) {
    const handled = await handleUnoWsMessage(playerId, ws, rawMsg);
    if (handled) return;
  }

  switch (rawMsg.type) {
    case 'PING': {
      sendWs(ws, { type: 'PONG', serverTimeMs: Date.now() });
      return;
    }

    case 'JOIN_MATCHMAKING': {
      if (!(await isPlayerSubscriptionSatisfied(playerId))) {
        sendWs(ws, {
          type: 'MATCHMAKING_STATUS',
          searching: false,
          queueSize: matchmakingQueue.length,
        });
        sendWs(ws, {
          type: 'ERROR',
          message: 'Для игры необходимо подписаться на обязательные Telegram-каналы',
        });
        return;
      }

      const existingRoomId = playerActiveRoomId.get(playerId);
      if (existingRoomId) {
        const existingRoom = roomsById.get(existingRoomId);
        if (existingRoom && existingRoom.status === 'playing') {
          sendWs(ws, {
            type: 'ROOM_STATE',
            room: await serializeRoomState(existingRoom),
          });
          return;
        }
        playerActiveRoomId.delete(playerId);
      }

      removeFromQueue(playerId);

      // Find an active opponent in queue who is not already in a live match
      const opponentId = matchmakingQueue.find((id) => {
        if (id === playerId) return false;
        if ((playerSockets.get(id)?.size ?? 0) === 0) return false;
        const oppRoomId = playerActiveRoomId.get(id);
        if (oppRoomId) {
          const oppRoom = roomsById.get(oppRoomId);
          if (oppRoom && oppRoom.status === 'playing') return false;
        }
        return true;
      });

      if (opponentId) {
        removeFromQueue(opponentId);
        sendToPlayer(opponentId, {
          type: 'MATCHMAKING_STATUS',
          searching: false,
          queueSize: matchmakingQueue.length,
        });
        sendWs(ws, {
          type: 'MATCHMAKING_STATUS',
          searching: false,
          queueSize: matchmakingQueue.length,
        });

        const randomize = Math.random() < 0.5;
        const room = createRoomInternal({
          isPrivate: false,
          isRanked: true,
          whitePlayerId: randomize ? opponentId : playerId,
          blackPlayerId: randomize ? playerId : opponentId,
        });
        await broadcastRoomState(room);
      } else {
        matchmakingQueue.push(playerId);
        sendWs(ws, {
          type: 'MATCHMAKING_STATUS',
          searching: true,
          queueSize: matchmakingQueue.length,
        });
      }
      return;
    }

    case 'LEAVE_MATCHMAKING': {
      removeFromQueue(playerId);
      sendWs(ws, {
        type: 'MATCHMAKING_STATUS',
        searching: false,
        queueSize: matchmakingQueue.length,
      });
      return;
    }

    case 'CREATE_PRIVATE_ROOM': {
      if (!(await isPlayerSubscriptionSatisfied(playerId))) {
        sendWs(ws, {
          type: 'ERROR',
          message: 'Для игры необходимо подписаться на обязательные Telegram-каналы',
        });
        return;
      }
      removeFromQueue(playerId);
      // Cancel previous waiting room by this player
      const prevId = playerActiveRoomId.get(playerId);
      if (prevId) {
        const prev = roomsById.get(prevId);
        if (prev && prev.status === 'waiting') {
          cancelWaitingRoom(prev, 'cancelled');
        }
      }

      const room = createRoomInternal({
        isPrivate: true,
        isRanked: false,
        whitePlayerId: playerId,
        blackPlayerId: null,
      });
      await broadcastRoomState(room);
      return;
    }

    case 'CHALLENGE_FRIEND': {
      if (!(await isPlayerSubscriptionSatisfied(playerId))) {
        sendWs(ws, {
          type: 'ERROR',
          message: 'Для игры необходимо подписаться на обязательные Telegram-каналы',
        });
        return;
      }
      const targetPlayerId = String(rawMsg.targetPlayerId ?? '').trim();
      if (!targetPlayerId || targetPlayerId === playerId || targetPlayerId.startsWith('bot_')) {
        sendWs(ws, { type: 'ERROR', message: 'Некорректный получатель вызова' });
        return;
      }
      const [challenger, targetUser] = await Promise.all([
        getUserById(playerId),
        getUserById(targetPlayerId),
      ]);
      if (!challenger || !targetUser) {
        sendWs(ws, { type: 'ERROR', message: 'Игрок не найден' });
        return;
      }

      removeFromQueue(playerId);
      const prevId = playerActiveRoomId.get(playerId);
      if (prevId) {
        const prev = roomsById.get(prevId);
        if (prev && prev.status === 'waiting') {
          cancelWaitingRoom(prev, 'cancelled');
        }
      }

      const room = createRoomInternal({
        isPrivate: true,
        isRanked: false,
        whitePlayerId: playerId,
        blackPlayerId: null,
      });

      const notification = await createNotification({
        playerId: targetPlayerId,
        type: 'game_invite',
        title: 'Вызов на партию в шашки',
        message: `${challenger.displayName} (@${challenger.username}) приглашает вас в комнату ${room.roomCode}.`,
        data: {
          roomCode: room.roomCode,
          fromPlayerId: playerId,
          fromDisplayName: challenger.displayName,
        },
      });

      pushNotificationToPlayer(targetPlayerId, notification);
      await broadcastRoomState(room);
      return;
    }

    case 'JOIN_TABLE_INVITE': {
      await joinRoomByInviteOrCode(playerId, ws, {
        inviteToken: rawMsg.inviteToken,
      });
      return;
    }

    case 'JOIN_PRIVATE_ROOM': {
      await joinRoomByInviteOrCode(playerId, ws, {
        roomCode: rawMsg.roomCode,
      });
      return;
    }

    case 'REJOIN_ROOM': {
      const room = roomsById.get(rawMsg.roomId);
      if (!room) {
        sendWs(ws, { type: 'ROOM_CANCELLED', roomId: rawMsg.roomId });
        return;
      }
      if (room.whitePlayerId !== playerId && room.blackPlayerId !== playerId) {
        sendWs(ws, { type: 'ERROR', message: 'Нет доступа к этой комнате' });
        return;
      }
      if (room.whitePlayerId === playerId && room.disconnectTimers.white) {
        clearTimeout(room.disconnectTimers.white);
        delete room.disconnectTimers.white;
      }
      if (room.blackPlayerId === playerId && room.disconnectTimers.black) {
        clearTimeout(room.disconnectTimers.black);
        delete room.disconnectTimers.black;
      }
      sendWs(ws, { type: 'ROOM_STATE', room: await serializeRoomState(room) });
      return;
    }

    case 'LEAVE_ROOM': {
      const room = roomsById.get(rawMsg.roomId);
      playerActiveRoomId.delete(playerId);
      if (!room) return;

      if (room.status === 'waiting' && room.whitePlayerId === playerId) {
        cancelWaitingRoom(room, 'cancelled');
        sendWs(ws, { type: 'ROOM_CANCELLED', roomId: room.roomId });
        return;
      }

      if (room.status === 'playing') {
        const myColor: PlayerColor | null =
          room.whitePlayerId === playerId
            ? 'white'
            : room.blackPlayerId === playerId
              ? 'black'
              : null;
        if (myColor) {
          const user = await getUserById(playerId);
          await concludeRoomMatch(
            room,
            getOpponent(myColor),
            `${user?.displayName ?? 'Игрок'} покинул матч`,
          );
        }
      }
      return;
    }

    case 'MAKE_MOVE': {
      const room = roomsById.get(rawMsg.roomId);
      if (!room) {
        sendWs(ws, { type: 'ERROR', message: 'Игровая комната не найдена' });
        return;
      }
      if (room.status !== 'playing') {
        sendWs(ws, { type: 'ROOM_STATE', room: await serializeRoomState(room) });
        return;
      }

      const myColor: PlayerColor | null =
        room.whitePlayerId === playerId
          ? 'white'
          : room.blackPlayerId === playerId
            ? 'black'
            : null;
      if (!myColor) {
        sendWs(ws, { type: 'ERROR', message: 'Вы не являетесь участником этой комнаты' });
        return;
      }

      // Idempotently ignore duplicate retransmissions of an already-applied move
      if (
        typeof rawMsg.expectedMoveCount === 'number' &&
        rawMsg.expectedMoveCount !== room.moveCount
      ) {
        sendWs(ws, { type: 'ROOM_STATE', room: await serializeRoomState(room) });
        return;
      }

      if (
        !rawMsg.from ||
        !rawMsg.to ||
        !Number.isInteger(rawMsg.from.row) ||
        !Number.isInteger(rawMsg.from.col) ||
        !Number.isInteger(rawMsg.to.row) ||
        !Number.isInteger(rawMsg.to.col)
      ) {
        sendWs(ws, { type: 'ERROR', message: 'Некорректные координаты хода' });
        sendWs(ws, { type: 'ROOM_STATE', room: await serializeRoomState(room) });
        return;
      }

      if (room.currentTurn !== myColor) {
        sendWs(ws, { type: 'ERROR', message: 'Дождитесь своего хода' });
        sendWs(ws, { type: 'ROOM_STATE', room: await serializeRoomState(room) });
        return;
      }

      // Check clock before processing move
      const clocks = getEffectiveClocks(room);
      if (myColor === 'white' && clocks.whiteTimeMs <= 0) {
        await concludeRoomMatch(room, 'black', 'У белых закончилось время');
        return;
      }
      if (myColor === 'black' && clocks.blackTimeMs <= 0) {
        await concludeRoomMatch(room, 'white', 'У чёрных закончилось время');
        return;
      }

      const legalMove = findMatchingLegalMove(
        room.board,
        myColor,
        rawMsg.from,
        rawMsg.to,
        room.mustContinueFrom,
      );
      if (!legalMove) {
        sendWs(ws, {
          type: 'ERROR',
          message: 'Недопустимый ход — требуется обязательный бой или верная клетка',
        });
        sendWs(ws, { type: 'ROOM_STATE', room: await serializeRoomState(room) });
        return;
      }

      const wasKing =
        room.board[legalMove.from.row]?.[legalMove.from.col]?.isKing ?? false;
      const outcome = applyStepMove(
        room.board,
        legalMove,
        room.quietMovesCount,
        room.positionCounts,
      );

      room.board = outcome.board;
      room.lastMove = { from: legalMove.from, to: legalMove.to };
      room.moveCount += 1;
      room.drawOfferBy = null;
      room.updatedAt = Date.now();

      if (outcome.capturedPiece) {
        if (myColor === 'white') room.capturedByWhite += 1;
        else room.capturedByBlack += 1;
      }
      if (outcome.promoted) {
        room.kingsPromoted += 1;
      }

      room.quietMovesCount =
        legalMove.captured || !wasKing ? 0 : room.quietMovesCount + 1;

      room.moveHistory.push({
        ply: room.moveCount,
        color: myColor,
        from: legalMove.from,
        to: legalMove.to,
        captured: legalMove.captured,
        promoted: outcome.promoted,
        notation: formatMoveNotation(legalMove, outcome.promoted),
        timestamp: Date.now(),
      });

      if (outcome.mustContinueFrom) {
        room.mustContinueFrom = outcome.mustContinueFrom;
        room.currentTurn = myColor;
        // Keep current clock running during multi-jump chain
        room.whiteTimeMs = clocks.whiteTimeMs;
        room.blackTimeMs = clocks.blackTimeMs;
        room.turnStartedAt = Date.now();
        await broadcastRoomState(room);
        return;
      }

      // Turn completed: apply increment to active player and switch clock
      if (myColor === 'white') {
        room.whiteTimeMs = clocks.whiteTimeMs + CLOCK_INCREMENT_MS;
        room.blackTimeMs = clocks.blackTimeMs;
      } else {
        room.whiteTimeMs = clocks.whiteTimeMs;
        room.blackTimeMs = clocks.blackTimeMs + CLOCK_INCREMENT_MS;
      }

      room.mustContinueFrom = null;
      room.currentTurn = outcome.nextTurn;
      room.turnStartedAt = Date.now();

      const posKey = serializeBoardPosition(room.board, room.currentTurn);
      room.positionCounts[posKey] = (room.positionCounts[posKey] ?? 0) + 1;

      if (outcome.winner && outcome.winReason) {
        await concludeRoomMatch(room, outcome.winner, outcome.winReason);
        return;
      }

      await broadcastRoomState(room);
      return;
    }

    case 'RESIGN': {
      const room = roomsById.get(rawMsg.roomId);
      if (!room || room.status !== 'playing') return;
      const myColor: PlayerColor | null =
        room.whitePlayerId === playerId
          ? 'white'
          : room.blackPlayerId === playerId
            ? 'black'
            : null;
      if (!myColor) return;
      const user = await getUserById(playerId);
      await concludeRoomMatch(
        room,
        getOpponent(myColor),
        `${user?.displayName ?? 'Игрок'} сдался`,
      );
      return;
    }

    case 'OFFER_DRAW': {
      const room = roomsById.get(rawMsg.roomId);
      if (!room || room.status !== 'playing') return;
      const myColor: PlayerColor | null =
        room.whitePlayerId === playerId
          ? 'white'
          : room.blackPlayerId === playerId
            ? 'black'
            : null;
      if (!myColor || room.drawOfferBy === myColor) return;
      room.drawOfferBy = myColor;
      await broadcastRoomState(room);
      return;
    }

    case 'RESPOND_DRAW': {
      const room = roomsById.get(rawMsg.roomId);
      if (!room || room.status !== 'playing' || !room.drawOfferBy) return;
      const myColor: PlayerColor | null =
        room.whitePlayerId === playerId
          ? 'white'
          : room.blackPlayerId === playerId
            ? 'black'
            : null;
      if (!myColor || room.drawOfferBy === myColor) return;

      if (rawMsg.accept) {
        await concludeRoomMatch(room, 'draw', 'Ничья по соглашению сторон');
      } else {
        room.drawOfferBy = null;
        await broadcastRoomState(room);
      }
      return;
    }

    case 'OFFER_REMATCH': {
      const room = roomsById.get(rawMsg.roomId);
      if (!room || room.status !== 'finished') return;
      const myColor: PlayerColor | null =
        room.whitePlayerId === playerId
          ? 'white'
          : room.blackPlayerId === playerId
            ? 'black'
            : null;
      if (!myColor) return;

      room.rematchVotes[myColor] = true;
      if (room.rematchVotes.white && room.rematchVotes.black) {
        // Swap sides fairly on rematch
        const prevWhite = room.whitePlayerId;
        const prevBlack = room.blackPlayerId;
        room.whitePlayerId = prevBlack;
        room.blackPlayerId = prevWhite;
        room.board = createInitialBoard();
        room.currentTurn = 'white';
        room.mustContinueFrom = null;
        room.lastMove = null;
        room.moveCount = 0;
        room.quietMovesCount = 0;
        room.capturedByWhite = 0;
        room.capturedByBlack = 0;
        room.kingsPromoted = 0;
        room.moveHistory = [];
        room.positionCounts = {
          [serializeBoardPosition(room.board, 'white')]: 1,
        };
        room.whiteTimeMs = INITIAL_CLOCK_MS;
        room.blackTimeMs = INITIAL_CLOCK_MS;
        room.turnStartedAt = Date.now();
        room.matchStartedAt = Date.now();
        room.drawOfferBy = null;
        room.rematchVotes = {};
        room.winner = null;
        room.winReason = null;
        room.ratingDelta = null;
        room.matchSeq += 1;
        room.status = 'playing';
        room.updatedAt = Date.now();
        updateGameTableStatus({
          tableId: room.roomId,
          status: 'playing',
          guestPlayerId: room.blackPlayerId,
        }).catch((err) => {
          console.error('Failed to update rematch table status:', err);
        });
      }
      await broadcastRoomState(room);
      return;
    }

    case 'WATCH_SOZ_GAME': {
      const gameId = String(rawMsg.gameId ?? '').trim();
      if (!gameId) return;
      unwatchSozGameForPlayer(playerId);
      let set = sozRoomWatchers.get(gameId);
      if (!set) {
        set = new Set();
        sozRoomWatchers.set(gameId, set);
      }
      set.add(playerId);
      playerWatchedSozGame.set(playerId, gameId);
      const snapshot = await getSozPublicRoomSnapshotById(gameId);
      sendWs(ws, { type: 'SOZ_GAME_STATE', room: snapshot });
      return;
    }

    case 'UNWATCH_SOZ_GAME': {
      unwatchSozGameForPlayer(playerId);
      return;
    }
  }
}

// Join a game table by invite token or 6-char room code without creating a duplicate room
async function joinRoomByInviteOrCode(
  playerId: string,
  ws: WebSocket,
  lookup: { inviteToken?: string; roomCode?: string },
): Promise<void> {
  if (!(await isPlayerSubscriptionSatisfied(playerId))) {
    sendWs(ws, {
      type: 'ERROR',
      message: 'Для игры необходимо подписаться на обязательные Telegram-каналы',
    });
    return;
  }

  let room: InternalRoom | undefined;

  if (typeof lookup.inviteToken === 'string') {
    const cleanToken = normalizeGameInviteToken(lookup.inviteToken);
    if (!cleanToken) {
      sendWs(ws, {
        type: 'ERROR',
        message: 'Недействительная ссылка-приглашение за игровой стол.',
      });
      return;
    }
    room = roomsByInviteToken.get(cleanToken.toLowerCase());
    if (!room) {
      const dbRecord = await getGameTableByInviteToken(cleanToken);
      if (!dbRecord) {
        sendWs(ws, {
          type: 'ERROR',
          message: 'Игровой стол не найден или срок приглашения истёк.',
        });
        return;
      }
      if (dbRecord.status === 'finished') {
        sendWs(ws, {
          type: 'ERROR',
          message: 'Эта партия за игровым столом уже завершена.',
        });
        return;
      }
      if (dbRecord.status === 'cancelled') {
        sendWs(ws, {
          type: 'ERROR',
          message: 'Создатель стола уже отменил игру.',
        });
        return;
      }
      if (dbRecord.status === 'playing' || dbRecord.guestPlayerId) {
        sendWs(ws, {
          type: 'ERROR',
          message:
            'Игровой стол уже заполнен — за столом могут играть только два игрока.',
        });
        return;
      }
      sendWs(ws, {
        type: 'ERROR',
        message: 'Игровой стол не найден или срок приглашения истёк.',
      });
      return;
    }
  } else {
    const code = String(lookup.roomCode ?? '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z0-9]{4,10}$/.test(code)) {
      sendWs(ws, { type: 'ERROR', message: 'Введите корректный код стола.' });
      return;
    }
    room = roomsByCode.get(code);
    if (!room) {
      const dbRecord = await getGameTableByRoomCode(code);
      if (dbRecord?.status === 'finished') {
        sendWs(ws, {
          type: 'ERROR',
          message: 'Эта партия за игровым столом уже завершена.',
        });
        return;
      }
      if (dbRecord?.status === 'cancelled') {
        sendWs(ws, {
          type: 'ERROR',
          message: 'Создатель стола уже отменил игру.',
        });
        return;
      }
      if (dbRecord?.status === 'playing' || dbRecord?.guestPlayerId) {
        sendWs(ws, {
          type: 'ERROR',
          message:
            'Игровой стол уже заполнен — за столом могут играть только два игрока.',
        });
        return;
      }
      sendWs(ws, {
        type: 'ERROR',
        message: 'Игровой стол не найден или срок приглашения истёк.',
      });
      return;
    }
  }

  // Re-opening own link keeps existing seat (Host in Seat 1 or Guest in Seat 2)
  if (room.whitePlayerId === playerId || room.blackPlayerId === playerId) {
    playerActiveRoomId.set(playerId, room.roomId);
    sendWs(ws, { type: 'ROOM_STATE', room: await serializeRoomState(room) });
    return;
  }

  if (room.status === 'finished') {
    sendWs(ws, {
      type: 'ERROR',
      message: 'Эта партия за игровым столом уже завершена.',
    });
    return;
  }

  if (room.status === 'cancelled') {
    sendWs(ws, {
      type: 'ERROR',
      message: 'Создатель стола уже отменил игру.',
    });
    return;
  }

  if (room.status === 'waiting' && Date.now() > room.expiresAt) {
    cancelWaitingRoom(room, 'expired');
    sendWs(ws, {
      type: 'ERROR',
      message: 'Срок действия приглашения за игровой стол истёк.',
    });
    return;
  }

  if (room.status !== 'waiting' || room.blackPlayerId !== null) {
    sendWs(ws, {
      type: 'ERROR',
      message:
        'Игровой стол уже заполнен — за столом могут играть только два игрока.',
    });
    return;
  }

  // Prevent joining if the invited player is actively playing in another match
  const ownActiveRoomId = playerActiveRoomId.get(playerId);
  if (ownActiveRoomId && ownActiveRoomId !== room.roomId) {
    const ownRoom = roomsById.get(ownActiveRoomId);
    if (ownRoom && ownRoom.status === 'playing') {
      sendWs(ws, {
        type: 'ERROR',
        message: 'Вы уже участвуете в другой активной партии.',
      });
      return;
    }
    if (ownRoom && ownRoom.status === 'waiting') {
      cancelWaitingRoom(ownRoom, 'cancelled');
    }
  }

  // Assign opponent strictly to Seat 2 (blackPlayerId) while Host remains Seat 1 (whitePlayerId)
  const now = Date.now();
  removeFromQueue(playerId);
  room.blackPlayerId = playerId;
  room.status = 'playing';
  room.turnStartedAt = now;
  room.matchStartedAt = now;
  room.updatedAt = now;
  playerActiveRoomId.set(playerId, room.roomId);

  await updateGameTableStatus({
    tableId: room.roomId,
    status: 'playing',
    guestPlayerId: playerId,
  }).catch((err) => {
    console.error('Failed to persist joined table state:', err);
  });

  await broadcastRoomState(room);
}

// Authoritative server clock & stale room sweep every 1 second
let sweepRunning = false;
setInterval(() => {
  if (sweepRunning) return;
  sweepRunning = true;
  (async () => {
    const now = Date.now();
    for (const room of roomsById.values()) {
      if (room.status === 'playing') {
        const clocks = getEffectiveClocks(room);
        if (clocks.whiteTimeMs <= 0) {
          await concludeRoomMatch(room, 'black', 'У белых закончилось время');
        } else if (clocks.blackTimeMs <= 0) {
          await concludeRoomMatch(room, 'white', 'У чёрных закончилось время');
        }
      } else if (room.status === 'waiting' && now > room.expiresAt) {
        const whiteId = room.whitePlayerId;
        const expiredRoomId = room.roomId;
        cancelWaitingRoom(room, 'expired');
        if (whiteId) {
          sendToPlayer(whiteId, {
            type: 'ROOM_CANCELLED',
            roomId: expiredRoomId,
          });
        }
      }
    }
  })()
    .catch((err) => {
      console.error('Error in room sweep:', err);
    })
    .finally(() => {
      sweepRunning = false;
    });
}, 1000);
