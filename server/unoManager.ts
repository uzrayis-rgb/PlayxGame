import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  UNO_COLORS,
  UNO_COLOR_LABELS_RU,
  canPlayUnoCard,
  createStandardUnoDeck,
  drawFromUnoPiles,
  formatUnoCardLabelRu,
  hasMatchingColorInHand,
  isWildCard,
  pickInitialTopDiscardCard,
  stepSeatIndex,
  sumHandPoints,
  type UnoBotDifficulty,
  type UnoBotPersona,
  type UnoCard,
  type UnoColor,
  type UnoDirection,
  type UnoMode,
  type UnoPlayerCount,
} from '../src/shared/unoEngine.ts';
import type {
  AppNotification,
  UnoClientPlayer,
  UnoClientRoomState,
  UnoMatchResultEntry,
  UnoMatchmakingStatus,
  WsClientMessage,
  WsServerMessage,
} from '../src/shared/types.ts';
import {
  buildTableInviteLink,
  createNotification,
  createUnoTableRecord,
  getUnoStatsForPlayer,
  getUnoTableByInviteToken,
  getUnoTableByRoomCode,
  getUserById,
  isPlayerSubscriptionSatisfied,
  normalizeUnoInviteToken,
  recordUnoMatchResult,
  updateUnoTableStatus,
} from './db.ts';
import {
  UNO_BOT_PERSONAS,
  chooseUnoBotMove,
  chooseUnoBotWild4Challenge,
  shouldBotRememberUnoCall,
} from './unoBots.ts';

const UNO_TURN_DURATION_MS = 35_000;
const UNO_BOT_TURN_DURATION_MS = 60_000;
const UNO_WAITING_TTL_MS = 30 * 60 * 1000;
const UNO_DISCONNECT_GRACE_MS = 60_000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface InternalUnoPlayer {
  seat: number;
  playerId: string;
  publicId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isBot: boolean;
  botPersona: UnoBotPersona | null;
  hand: UnoCard[];
  saidUno: boolean;
}

interface InternalWild4Challenge {
  playedBySeat: number;
  playedByPlayerId: string;
  playedByName: string;
  targetSeat: number;
  targetPlayerId: string;
  targetName: string;
  previousColor: UnoColor;
  chosenColor: UnoColor;
  wasBluff: boolean;
}

interface InternalUnoRoom {
  roomId: string;
  roomCode: string;
  inviteToken: string;
  expiresAt: number;
  mode: UnoMode;
  targetPlayerCount: UnoPlayerCount;
  difficulty: UnoBotDifficulty | null;
  creatorPlayerId: string;
  status: 'waiting' | 'playing' | 'finished' | 'cancelled';
  players: InternalUnoPlayer[];
  drawPile: UnoCard[];
  discardPile: UnoCard[];
  activeColor: UnoColor;
  direction: UnoDirection;
  currentTurnSeat: number;
  drawnPlayableCardId: string | null;
  wild4Challenge: InternalWild4Challenge | null;
  unoVulnerablePlayerId: string | null;
  thinkingSeat: number | null;
  lastActionText: string;
  lastActionType: UnoClientRoomState['lastActionType'];
  turnSeq: number;
  turnStartedAt: number | null;
  turnDurationMs: number;
  matchStartedAt: number | null;
  finishedDurationSec: number;
  winnerSeat: number | null;
  winnerPlayerId: string | null;
  winnerName: string | null;
  results: UnoMatchResultEntry[];
  rematchVotes: Set<string>;
  rematchDeclinedBy: string | null;
  matchSeq: number;
  paused: boolean;
  pausedRemainingMs: number | null;
  botActionTimer?: ReturnType<typeof setTimeout>;
  botUnoTimer?: ReturnType<typeof setTimeout>;
  botCatchTimer?: ReturnType<typeof setTimeout>;
  turnTimeoutTimer?: ReturnType<typeof setTimeout>;
  disconnectTimers: Map<string, ReturnType<typeof setTimeout>>;
  updatedAt: number;
}

interface ManagerCallbacks {
  sendToPlayer: (playerId: string, msg: WsServerMessage) => void;
  sendWs: (ws: WebSocket, msg: WsServerMessage) => void;
  isPlayerOnline: (playerId: string) => boolean;
  pushNotification: (playerId: string, notification: AppNotification) => void;
}

let callbacks: ManagerCallbacks | null = null;

export function initUnoManagerCallbacks(cb: ManagerCallbacks): void {
  callbacks = cb;
}

const unoRoomsById = new Map<string, InternalUnoRoom>();
const unoRoomsByCode = new Map<string, InternalUnoRoom>();
const unoRoomsByInviteToken = new Map<string, InternalUnoRoom>();
const playerActiveUnoRoomId = new Map<string, string>();

const unoMatchmakingQueues: Record<UnoPlayerCount, string[]> = {
  2: [],
  3: [],
  4: [],
};

function sendWsDirect(ws: WebSocket, msg: WsServerMessage): void {
  if (callbacks) {
    callbacks.sendWs(ws, msg);
  } else if (ws.readyState === 1) {
    ws.send(JSON.stringify(msg));
  }
}

function sendToPlayerDirect(playerId: string, msg: WsServerMessage): void {
  if (playerId.startsWith('bot_')) return;
  callbacks?.sendToPlayer(playerId, msg);
}

function isHumanOnline(playerId: string): boolean {
  if (playerId.startsWith('bot_')) return true;
  return callbacks ? callbacks.isPlayerOnline(playerId) : false;
}

function normalizePlayerCount(raw: unknown): UnoPlayerCount | null {
  if (raw === 2 || raw === 3 || raw === 4) return raw;
  return null;
}

function normalizeBotDifficulty(raw: unknown): UnoBotDifficulty {
  if (raw === 'easy' || raw === 'hard') return raw;
  return 'medium';
}

function normalizeUnoColor(raw: unknown): UnoColor | null {
  if (raw === 'red' || raw === 'blue' || raw === 'green' || raw === 'yellow') {
    return raw;
  }
  return null;
}

function generateUniqueUnoRoomCode(): string {
  for (let i = 0; i < 20; i++) {
    let code = '';
    for (let k = 0; k < 6; k++) {
      code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    if (!unoRoomsByCode.has(code)) return code;
  }
  return `UN${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function generateUniqueUnoInviteToken(): string {
  for (let i = 0; i < 10; i++) {
    const token = `uno_${crypto.randomBytes(10).toString('hex')}`;
    if (!unoRoomsByInviteToken.has(token.toLowerCase())) {
      return token;
    }
  }
  return `uno_${crypto.randomBytes(12).toString('hex')}`;
}

function clearRoomTimers(room: InternalUnoRoom): void {
  if (room.botActionTimer) {
    clearTimeout(room.botActionTimer);
    room.botActionTimer = undefined;
  }
  if (room.botUnoTimer) {
    clearTimeout(room.botUnoTimer);
    room.botUnoTimer = undefined;
  }
  if (room.botCatchTimer) {
    clearTimeout(room.botCatchTimer);
    room.botCatchTimer = undefined;
  }
  if (room.turnTimeoutTimer) {
    clearTimeout(room.turnTimeoutTimer);
    room.turnTimeoutTimer = undefined;
  }
}

function clearAllDisconnectTimers(room: InternalUnoRoom): void {
  for (const timer of room.disconnectTimers.values()) {
    clearTimeout(timer);
  }
  room.disconnectTimers.clear();
}

export function serializeUnoRoomForPlayer(
  room: InternalUnoRoom,
  recipientPlayerId: string,
): UnoClientRoomState {
  const me = room.players.find((p) => p.playerId === recipientPlayerId) ?? null;
  const topCard =
    room.discardPile.length > 0
      ? room.discardPile[room.discardPile.length - 1]
      : null;

  const publicPlayers: UnoClientPlayer[] = room.players.map((p) => ({
    seat: p.seat,
    playerId: p.playerId,
    publicId: p.publicId,
    username: p.username,
    displayName: p.displayName,
    avatarUrl: p.avatarUrl,
    isBot: p.isBot,
    botPersona: p.botPersona,
    connected: p.isBot ? true : isHumanOnline(p.playerId),
    cardCount: p.hand.length,
    saidUno: p.saidUno,
    unoCatchable:
      room.status === 'playing' &&
      p.hand.length === 1 &&
      !p.saidUno &&
      room.unoVulnerablePlayerId === p.playerId &&
      p.playerId !== recipientPlayerId,
  }));

  const durationSec =
    room.status === 'finished'
      ? room.finishedDurationSec
      : room.matchStartedAt
        ? Math.max(1, Math.round((Date.now() - room.matchStartedAt) / 1000))
        : 0;

  return {
    roomId: room.roomId,
    roomCode: room.roomCode,
    inviteToken: room.inviteToken,
    inviteUrl: buildTableInviteLink(room.inviteToken),
    mode: room.mode,
    targetPlayerCount: room.targetPlayerCount,
    difficulty: room.difficulty,
    creatorPlayerId: room.creatorPlayerId,
    status: room.status,
    players: publicPlayers,
    mySeat: me ? me.seat : null,
    myHand: me ? [...me.hand] : [],
    topCard,
    activeColor: room.activeColor,
    direction: room.direction,
    currentTurnSeat: room.currentTurnSeat,
    drawPileCount: room.drawPile.length,
    discardPileCount: room.discardPile.length,
    drawnPlayableCardId:
      me && me.seat === room.currentTurnSeat ? room.drawnPlayableCardId : null,
    wild4Challenge: room.wild4Challenge
      ? {
          playedBySeat: room.wild4Challenge.playedBySeat,
          playedByName: room.wild4Challenge.playedByName,
          targetSeat: room.wild4Challenge.targetSeat,
          targetName: room.wild4Challenge.targetName,
          previousColor: room.wild4Challenge.previousColor,
          chosenColor: room.wild4Challenge.chosenColor,
        }
      : null,
    thinkingSeat: room.thinkingSeat,
    lastActionText: room.lastActionText,
    lastActionType: room.lastActionType,
    turnSeq: room.turnSeq,
    turnStartedAt: room.turnStartedAt,
    turnDurationMs: room.turnDurationMs,
    matchStartedAt: room.matchStartedAt,
    durationSec,
    winnerSeat: room.winnerSeat,
    winnerPlayerId: room.winnerPlayerId,
    winnerName: room.winnerName,
    results: room.results,
    rematchVotes: Array.from(room.rematchVotes),
    rematchDeclinedBy: room.rematchDeclinedBy,
    matchSeq: room.matchSeq,
    paused: room.paused,
    serverTimeMs: Date.now(),
  };
}

function broadcastUnoRoomState(room: InternalUnoRoom): void {
  for (const p of room.players) {
    if (p.isBot) continue;
    sendToPlayerDirect(p.playerId, {
      type: 'UNO_ROOM_STATE',
      room: serializeUnoRoomForPlayer(room, p.playerId),
    });
  }
}

function dealInitialCardsForRoom(room: InternalUnoRoom): void {
  const deck = createStandardUnoDeck();
  for (const p of room.players) {
    p.hand = deck.splice(0, 7);
    p.saidUno = false;
  }
  const initial = pickInitialTopDiscardCard(deck);
  room.discardPile = [initial.topCard];
  room.drawPile = initial.remainingDeck;
  room.activeColor = initial.activeColor;
  room.direction = 1;
  room.currentTurnSeat = 0;
  room.drawnPlayableCardId = null;
  room.wild4Challenge = null;
  room.unoVulnerablePlayerId = null;
  room.thinkingSeat = null;
  room.turnSeq = 1;
  room.turnStartedAt = Date.now();
  room.matchStartedAt = Date.now();
  room.finishedDurationSec = 0;
  room.winnerSeat = null;
  room.winnerPlayerId = null;
  room.winnerName = null;
  room.results = [];
  room.rematchVotes.clear();
  room.rematchDeclinedBy = null;
  room.paused = false;
  room.pausedRemainingMs = null;
  room.status = 'playing';
  room.lastActionType = 'start';
  room.lastActionText = `Игра началась! Первая карта: ${formatUnoCardLabelRu(initial.topCard)}`;
  room.updatedAt = Date.now();
}

function removeFromUnoQueues(playerId: string): UnoPlayerCount[] {
  const affected: UnoPlayerCount[] = [];
  for (const count of [2, 3, 4] as const) {
    const queue = unoMatchmakingQueues[count];
    const idx = queue.indexOf(playerId);
    if (idx !== -1) {
      queue.splice(idx, 1);
      affected.push(count);
    }
  }
  return affected;
}

function broadcastQueueStatus(count: UnoPlayerCount): void {
  const queue = unoMatchmakingQueues[count];
  const status: UnoMatchmakingStatus = {
    searching: true,
    playerCount: count,
    foundCount: queue.length,
    targetCount: count,
  };
  for (const pid of queue) {
    sendToPlayerDirect(pid, {
      type: 'UNO_MATCHMAKING_STATUS',
      status,
    });
  }
}

function cancelWaitingUnoRoom(
  room: InternalUnoRoom,
  dbStatus: 'cancelled' | 'expired',
  reason?: string,
): void {
  clearRoomTimers(room);
  clearAllDisconnectTimers(room);
  room.status = 'cancelled';
  unoRoomsById.delete(room.roomId);
  unoRoomsByCode.delete(room.roomCode);
  unoRoomsByInviteToken.delete(room.inviteToken.toLowerCase());

  for (const p of room.players) {
    if (playerActiveUnoRoomId.get(p.playerId) === room.roomId) {
      playerActiveUnoRoomId.delete(p.playerId);
    }
    if (!p.isBot) {
      sendToPlayerDirect(p.playerId, {
        type: 'UNO_ROOM_CANCELLED',
        roomId: room.roomId,
        reason,
      });
    }
  }

  updateUnoTableStatus({
    tableId: room.roomId,
    status: dbStatus,
  }).catch((err) => {
    console.error('Failed to cancel UNO table in DB:', err);
  });
}

async function finishUnoGame(
  room: InternalUnoRoom,
  winnerPlayer: InternalUnoPlayer,
  reasonText: string,
): Promise<void> {
  if (room.status === 'finished' || room.status === 'cancelled') return;
  clearRoomTimers(room);
  clearAllDisconnectTimers(room);

  room.status = 'finished';
  room.thinkingSeat = null;
  room.drawnPlayableCardId = null;
  room.wild4Challenge = null;
  room.unoVulnerablePlayerId = null;
  room.turnStartedAt = null;
  room.winnerSeat = winnerPlayer.seat;
  room.winnerPlayerId = winnerPlayer.playerId;
  room.winnerName = winnerPlayer.displayName;
  room.lastActionType = 'finish';
  room.lastActionText = reasonText;
  room.updatedAt = Date.now();
  room.finishedDurationSec = room.matchStartedAt
    ? Math.max(1, Math.round((Date.now() - room.matchStartedAt) / 1000))
    : 1;

  // Sum points of all opponents' remaining hands as UNO winner bonus
  const opponentsRemainingPoints = room.players
    .filter((p) => p.playerId !== winnerPlayer.playerId)
    .reduce((sum, p) => sum + sumHandPoints(p.hand), 0);

  const modeBonus =
    room.mode === 'random' ? 40 : room.mode === 'friends' ? 25 : 20;
  const winnerTotalPoints = modeBonus + opponentsRemainingPoints;

  const sortedLosers = room.players
    .filter((p) => p.playerId !== winnerPlayer.playerId)
    .sort((a, b) => {
      if (a.hand.length !== b.hand.length) return a.hand.length - b.hand.length;
      return sumHandPoints(a.hand) - sumHandPoints(b.hand);
    });

  const ordered = [winnerPlayer, ...sortedLosers];
  const draftResults: UnoMatchResultEntry[] = ordered.map((p, idx) => ({
    seat: p.seat,
    playerId: p.playerId,
    displayName: p.displayName,
    isBot: p.isBot,
    placement: idx + 1,
    remainingCards: p.hand.length,
    remainingPoints: sumHandPoints(p.hand),
    pointsEarned: idx === 0 ? winnerTotalPoints : idx === 1 && room.targetPlayerCount >= 3 ? 10 : 0,
    ratingDelta: 0,
  }));

  room.results = await recordUnoMatchResult({
    matchId: `${room.roomId}_${room.matchSeq}`,
    roomId: room.roomId,
    mode: room.mode,
    targetPlayerCount: room.targetPlayerCount,
    difficulty: room.difficulty,
    winnerPlayerId: winnerPlayer.playerId,
    winnerName: winnerPlayer.displayName,
    durationSec: room.finishedDurationSec,
    results: draftResults,
  });

  updateUnoTableStatus({
    tableId: room.roomId,
    status: 'finished',
    joinedPlayerIds: room.players.map((p) => p.playerId),
  }).catch((err) => {
    console.error('Failed to update finished UNO table status:', err);
  });

  broadcastUnoRoomState(room);

  // Sync updated UNO stats for all human participants
  for (const p of room.players) {
    if (p.isBot) continue;
    getUnoStatsForPlayer(p.playerId)
      .then((stats) => {
        sendToPlayerDirect(p.playerId, { type: 'UNO_STATS_SYNC', stats });
      })
      .catch(() => {});
  }
}

function advanceTurnOrSchedule(room: InternalUnoRoom, overrideDurationMs?: number): void {
  clearRoomTimers(room);
  if (room.status !== 'playing' || room.paused) return;

  const effectiveTimeoutMs =
    typeof overrideDurationMs === 'number'
      ? Math.max(1500, overrideDurationMs)
      : room.turnDurationMs;

  room.turnStartedAt =
    Date.now() - Math.max(0, room.turnDurationMs - effectiveTimeoutMs);
  room.thinkingSeat = null;

  const activePlayer = room.players[room.currentTurnSeat];
  if (!activePlayer) return;

  // Handle pending Wild Draw Four challenge on targetSeat
  if (room.wild4Challenge) {
    const targetPlayer = room.players[room.wild4Challenge.targetSeat];
    if (targetPlayer?.isBot) {
      room.thinkingSeat = targetPlayer.seat;
      const delayMs = 850 + Math.floor(Math.random() * 550);
      room.botActionTimer = setTimeout(() => {
        if (room.status !== 'playing' || !room.wild4Challenge) return;
        const shouldChallenge = chooseUnoBotWild4Challenge({
          difficulty: room.difficulty ?? 'medium',
          playedByCardCount:
            room.players[room.wild4Challenge.playedBySeat]?.hand.length ?? 7,
        });
        applyWild4Decision(room, targetPlayer.playerId, shouldChallenge);
      }, delayMs);
      return;
    }

    // Human target gets turnDurationMs to decide Accept / Challenge Bluff (defaults to Accept on timeout)
    room.turnTimeoutTimer = setTimeout(() => {
      if (room.status === 'playing' && !room.paused && room.wild4Challenge) {
        applyWild4Decision(room, room.wild4Challenge.targetPlayerId, false);
      }
    }, effectiveTimeoutMs);
    return;
  }

  // Schedule Bot UNO Catch check if someone is currently vulnerable (give humans ~1.9s reaction time first)
  if (room.unoVulnerablePlayerId && room.mode === 'bots') {
    const vulnerable = room.players.find(
      (p) => p.playerId === room.unoVulnerablePlayerId,
    );
    const anyOtherBot = room.players.find(
      (p) => p.isBot && p.playerId !== room.unoVulnerablePlayerId,
    );
    if (vulnerable && !vulnerable.saidUno && vulnerable.hand.length === 1 && anyOtherBot) {
      const catchChance =
        room.difficulty === 'hard'
          ? 0.85
          : room.difficulty === 'medium'
            ? 0.55
            : 0.2;
      if (Math.random() < catchChance) {
        const catchDelay = room.difficulty === 'hard' ? 1450 : 2100;
        room.botCatchTimer = setTimeout(() => {
          if (
            room.status === 'playing' &&
            room.unoVulnerablePlayerId === vulnerable.playerId &&
            vulnerable.hand.length === 1 &&
            !vulnerable.saidUno
          ) {
            applyCatchUno(room, anyOtherBot.playerId, vulnerable.seat);
          }
        }, catchDelay);
      }
    }
  }

  // If current turn belongs to a bot, schedule thinking + move
  if (activePlayer.isBot) {
    room.thinkingSeat = activePlayer.seat;
    const delayMs = room.drawnPlayableCardId
      ? 650
      : 900 + Math.floor(Math.random() * 650);

    room.botActionTimer = setTimeout(() => {
      if (room.status !== 'playing') return;
      if (room.currentTurnSeat !== activePlayer.seat) return;
      const topCard = room.discardPile[room.discardPile.length - 1];
      if (!topCard) return;

      const decision = chooseUnoBotMove({
        difficulty: room.difficulty ?? 'medium',
        persona: activePlayer.botPersona ?? 'Smart Bot',
        ownSeat: activePlayer.seat,
        totalSeats: room.players.length,
        direction: room.direction,
        ownHand: activePlayer.hand,
        topCard,
        activeColor: room.activeColor,
        drawnPlayableCardId: room.drawnPlayableCardId,
        opponents: room.players
          .filter((o) => o.seat !== activePlayer.seat)
          .map((o) => ({
            seat: o.seat,
            cardCount: o.hand.length,
            saidUno: o.saidUno,
          })),
      });

      if (decision.type === 'play') {
        applyPlayCard(
          room,
          activePlayer.playerId,
          decision.cardId,
          decision.chosenColor,
        );
      } else if (decision.type === 'draw') {
        applyDrawCard(room, activePlayer.playerId);
      } else {
        applyPassTurn(room, activePlayer.playerId);
      }
    }, delayMs);
    return;
  }

  // Human turn timer: auto-draw/pass if human times out so multiplayer tables never freeze
  room.turnTimeoutTimer = setTimeout(() => {
    if (room.status !== 'playing' || room.paused) return;
    if (room.currentTurnSeat !== activePlayer.seat) return;
    if (room.drawnPlayableCardId) {
      applyPassTurn(room, activePlayer.playerId, true);
    } else {
      applyDrawCardAndAutoAdvanceOnTimeout(room, activePlayer.playerId);
    }
  }, effectiveTimeoutMs);
}

function applyDrawCardAndAutoAdvanceOnTimeout(
  room: InternalUnoRoom,
  playerId: string,
): void {
  const player = room.players[room.currentTurnSeat];
  if (!player || player.playerId !== playerId || room.status !== 'playing') return;

  const drawRes = drawFromUnoPiles(room.drawPile, room.discardPile, 1);
  room.drawPile = drawRes.drawPile;
  room.discardPile = drawRes.discardPile;
  if (drawRes.drawn.length > 0) {
    player.hand.push(...drawRes.drawn);
    player.saidUno = false;
  }

  room.unoVulnerablePlayerId = null;
  room.drawnPlayableCardId = null;
  room.currentTurnSeat = stepSeatIndex(
    room.currentTurnSeat,
    room.players.length,
    room.direction,
    1,
  );
  room.turnSeq += 1;
  room.lastActionType = 'draw';
  room.lastActionText = `Время истекло: ${player.displayName} автоматически взял карту`;
  room.updatedAt = Date.now();

  advanceTurnOrSchedule(room);
  broadcastUnoRoomState(room);
}

function applyPlayCard(
  room: InternalUnoRoom,
  playerId: string,
  cardId: string,
  chosenColor?: UnoColor,
): { ok: true } | { ok: false; error: string } {
  if (room.status !== 'playing') {
    return { ok: false, error: 'Партия сейчас не активна.' };
  }
  if (room.paused) {
    return { ok: false, error: 'Игра на паузе. Нажмите «Продолжить».' };
  }
  if (room.wild4Challenge) {
    return { ok: false, error: 'Сначала дождитесь ответа на карту +4.' };
  }

  const player = room.players[room.currentTurnSeat];
  if (!player || player.playerId !== playerId) {
    return { ok: false, error: 'Сейчас не ваш ход.' };
  }

  if (room.drawnPlayableCardId && room.drawnPlayableCardId !== cardId) {
    return {
      ok: false,
      error: 'Вы можете сыграть только только что взятую карту или нажать «Пас».',
    };
  }

  const cardIdx = player.hand.findIndex((c) => c.id === cardId);
  if (cardIdx === -1) {
    return { ok: false, error: 'Эта карта не найдена в вашей руке.' };
  }

  const topCard = room.discardPile[room.discardPile.length - 1];
  if (!topCard) {
    return { ok: false, error: 'Игровая колода недоступна.' };
  }

  const card = player.hand[cardIdx];
  if (!canPlayUnoCard(card, topCard, room.activeColor)) {
    return {
      ok: false,
      error: 'Эту карту нельзя положить — не совпадает цвет или значение.',
    };
  }

  let resolvedChosenColor: UnoColor | undefined;
  if (isWildCard(card)) {
    const validColor = normalizeUnoColor(chosenColor);
    if (!validColor) {
      return { ok: false, error: 'Выберите цвет для дикой карты.' };
    }
    resolvedChosenColor = validColor;
  }

  const previousActiveColor = room.activeColor;
  const handExcludingPlayed = player.hand.filter((_, i) => i !== cardIdx);
  const hadMatchingPrevColor = hasMatchingColorInHand(
    handExcludingPlayed,
    previousActiveColor,
  );

  // Previous player's vulnerable UNO window expires once next player completes a play
  if (
    room.unoVulnerablePlayerId &&
    room.unoVulnerablePlayerId !== player.playerId
  ) {
    room.unoVulnerablePlayerId = null;
  }

  player.hand.splice(cardIdx, 1);
  room.discardPile.push(card);
  room.drawnPlayableCardId = null;
  room.thinkingSeat = null;

  if (player.hand.length > 1) {
    player.saidUno = false;
    room.unoVulnerablePlayerId = null;
  } else if (player.hand.length === 1) {
    player.saidUno = false;
    room.unoVulnerablePlayerId = player.playerId;
  }

  // Victory immediately when player sheds their final card!
  if (player.hand.length === 0) {
    if (card.value === 'draw2' || card.value === 'wild4') {
      const nextSeat = stepSeatIndex(
        room.currentTurnSeat,
        room.players.length,
        room.direction,
        1,
      );
      const nextPlayer = room.players[nextSeat];
      if (nextPlayer && nextPlayer.playerId !== player.playerId) {
        const penalty = card.value === 'wild4' ? 4 : 2;
        const drawRes = drawFromUnoPiles(room.drawPile, room.discardPile, penalty);
        room.drawPile = drawRes.drawPile;
        room.discardPile = drawRes.discardPile;
        nextPlayer.hand.push(...drawRes.drawn);
      }
    }
    if (isWildCard(card) && resolvedChosenColor) {
      room.activeColor = resolvedChosenColor;
    } else if (card.color !== 'wild') {
      room.activeColor = card.color as UnoColor;
    }
    void finishUnoGame(
      room,
      player,
      `🏆 ${player.displayName} сбросил последнюю карту и победил!`,
    );
    return { ok: true };
  }

  const totalSeats = room.players.length;
  room.turnSeq += 1;
  room.updatedAt = Date.now();

  if (card.value === 'wild') {
    room.activeColor = resolvedChosenColor!;
    room.currentTurnSeat = stepSeatIndex(
      room.currentTurnSeat,
      totalSeats,
      room.direction,
      1,
    );
    room.lastActionType = 'wild';
    room.lastActionText = `${player.displayName} выбрал цвет: ${UNO_COLOR_LABELS_RU[room.activeColor]}`;
  } else if (card.value === 'wild4') {
    const targetSeat = stepSeatIndex(
      room.currentTurnSeat,
      totalSeats,
      room.direction,
      1,
    );
    const targetPlayer = room.players[targetSeat];
    room.activeColor = resolvedChosenColor!;
    room.currentTurnSeat = targetSeat;
    room.wild4Challenge = {
      playedBySeat: player.seat,
      playedByPlayerId: player.playerId,
      playedByName: player.displayName,
      targetSeat,
      targetPlayerId: targetPlayer.playerId,
      targetName: targetPlayer.displayName,
      previousColor: previousActiveColor,
      chosenColor: resolvedChosenColor!,
      wasBluff: hadMatchingPrevColor,
    };
    room.lastActionType = 'wild4';
    room.lastActionText = `${player.displayName} сыграл Дикую +4 (${UNO_COLOR_LABELS_RU[room.activeColor]}) против ${targetPlayer.displayName}!`;
  } else if (card.value === 'skip') {
    room.activeColor = card.color as UnoColor;
    const skippedSeat = stepSeatIndex(
      room.currentTurnSeat,
      totalSeats,
      room.direction,
      1,
    );
    const skippedPlayer = room.players[skippedSeat];
    room.currentTurnSeat = stepSeatIndex(
      room.currentTurnSeat,
      totalSeats,
      room.direction,
      2,
    );
    room.lastActionType = 'skip';
    room.lastActionText = `${player.displayName} пропустил ход игрока ${skippedPlayer.displayName}`;
  } else if (card.value === 'reverse') {
    room.activeColor = card.color as UnoColor;
    room.direction = (room.direction * -1) as UnoDirection;
    if (totalSeats === 2) {
      // Official 2-player UNO rule: Reverse acts identically to Skip (player plays again)
      room.currentTurnSeat = stepSeatIndex(
        room.currentTurnSeat,
        totalSeats,
        room.direction,
        2,
      );
      room.lastActionType = 'reverse';
      room.lastActionText = `${player.displayName} сыграл Реверс — ход возвращается к нему!`;
    } else {
      room.currentTurnSeat = stepSeatIndex(
        room.currentTurnSeat,
        totalSeats,
        room.direction,
        1,
      );
      room.lastActionType = 'reverse';
      room.lastActionText = `${player.displayName} изменил направление игры!`;
    }
  } else if (card.value === 'draw2') {
    room.activeColor = card.color as UnoColor;
    const targetSeat = stepSeatIndex(
      room.currentTurnSeat,
      totalSeats,
      room.direction,
      1,
    );
    const targetPlayer = room.players[targetSeat];
    const drawRes = drawFromUnoPiles(room.drawPile, room.discardPile, 2);
    room.drawPile = drawRes.drawPile;
    room.discardPile = drawRes.discardPile;
    targetPlayer.hand.push(...drawRes.drawn);
    targetPlayer.saidUno = false;
    if (room.unoVulnerablePlayerId === targetPlayer.playerId) {
      room.unoVulnerablePlayerId = null;
    }

    room.currentTurnSeat = stepSeatIndex(
      room.currentTurnSeat,
      totalSeats,
      room.direction,
      2,
    );
    room.lastActionType = 'draw2';
    room.lastActionText = `${player.displayName} сыграл +2! ${targetPlayer.displayName} берёт 2 карты и пропускает ход.`;
  } else {
    room.activeColor = card.color as UnoColor;
    room.currentTurnSeat = stepSeatIndex(
      room.currentTurnSeat,
      totalSeats,
      room.direction,
      1,
    );
    room.lastActionType = 'play';
    room.lastActionText = `${player.displayName} сыграл ${formatUnoCardLabelRu(card)}`;
  }

  advanceTurnOrSchedule(room);
  broadcastUnoRoomState(room);

  // If a bot just dropped to 1 card, schedule its natural UNO call (unless easy bot forgets!)
  if (player.isBot && player.hand.length === 1 && !player.saidUno) {
    if (shouldBotRememberUnoCall(room.difficulty ?? 'medium')) {
      const unoDelay = 550 + Math.floor(Math.random() * 550);
      room.botUnoTimer = setTimeout(() => {
        if (
          room.status === 'playing' &&
          player.hand.length === 1 &&
          !player.saidUno
        ) {
          applyCallUno(room, player.playerId);
        }
      }, unoDelay);
    }
  }

  return { ok: true };
}

function applyWild4Decision(
  room: InternalUnoRoom,
  callerPlayerId: string,
  challenge: boolean,
): { ok: true } | { ok: false; error: string } {
  if (room.status !== 'playing' || !room.wild4Challenge) {
    return { ok: false, error: 'Нет активного розыгрыша +4 для ответа.' };
  }
  const ch = room.wild4Challenge;
  if (ch.targetPlayerId !== callerPlayerId) {
    return { ok: false, error: 'Только следующий игрок может принять или оспорить +4.' };
  }

  const targetPlayer = room.players[ch.targetSeat];
  const playedByPlayer = room.players[ch.playedBySeat];
  const totalSeats = room.players.length;

  room.wild4Challenge = null;
  room.thinkingSeat = null;
  room.turnSeq += 1;
  room.updatedAt = Date.now();

  if (!challenge) {
    // Target accepted +4: draw 4 cards and skip turn
    const drawRes = drawFromUnoPiles(room.drawPile, room.discardPile, 4);
    room.drawPile = drawRes.drawPile;
    room.discardPile = drawRes.discardPile;
    targetPlayer.hand.push(...drawRes.drawn);
    targetPlayer.saidUno = false;

    room.currentTurnSeat = stepSeatIndex(ch.targetSeat, totalSeats, room.direction, 1);
    room.lastActionType = 'penalty';
    room.lastActionText = `${targetPlayer.displayName} принял +4 карты и пропустил ход.`;
  } else if (ch.wasBluff) {
    // Bluff caught! Wild+4 player draws 4 cards; challenger keeps their turn!
    const drawRes = drawFromUnoPiles(room.drawPile, room.discardPile, 4);
    room.drawPile = drawRes.drawPile;
    room.discardPile = drawRes.discardPile;
    playedByPlayer.hand.push(...drawRes.drawn);
    playedByPlayer.saidUno = false;
    if (room.unoVulnerablePlayerId === playedByPlayer.playerId) {
      room.unoVulnerablePlayerId = null;
    }

    room.currentTurnSeat = ch.targetSeat;
    room.lastActionType = 'challenge';
    room.lastActionText = `Блеф раскрыт! ${playedByPlayer.displayName} берёт 4 карты, ход переходит к ${targetPlayer.displayName}.`;
  } else {
    // Challenge failed! Target draws 6 cards and loses turn
    const drawRes = drawFromUnoPiles(room.drawPile, room.discardPile, 6);
    room.drawPile = drawRes.drawPile;
    room.discardPile = drawRes.discardPile;
    targetPlayer.hand.push(...drawRes.drawn);
    targetPlayer.saidUno = false;

    room.currentTurnSeat = stepSeatIndex(ch.targetSeat, totalSeats, room.direction, 1);
    room.lastActionType = 'penalty';
    room.lastActionText = `Проверка не удалась — карта честная! ${targetPlayer.displayName} берёт 6 карт и пропускает ход.`;
  }

  advanceTurnOrSchedule(room);
  broadcastUnoRoomState(room);
  return { ok: true };
}

function applyDrawCard(
  room: InternalUnoRoom,
  playerId: string,
): { ok: true } | { ok: false; error: string } {
  if (room.status !== 'playing') {
    return { ok: false, error: 'Партия сейчас не активна.' };
  }
  if (room.paused) {
    return { ok: false, error: 'Игра на паузе. Нажмите «Продолжить».' };
  }
  if (room.wild4Challenge) {
    return { ok: false, error: 'Сначала ответьте на карту +4.' };
  }
  const player = room.players[room.currentTurnSeat];
  if (!player || player.playerId !== playerId) {
    return { ok: false, error: 'Сейчас не ваш ход.' };
  }
  if (room.drawnPlayableCardId) {
    return {
      ok: false,
      error: 'Вы уже взяли карту — сыграйте её или нажмите «Пас».',
    };
  }

  const drawRes = drawFromUnoPiles(room.drawPile, room.discardPile, 1);
  room.drawPile = drawRes.drawPile;
  room.discardPile = drawRes.discardPile;

  // Previous player's vulnerable UNO window expires when next player draws
  if (
    room.unoVulnerablePlayerId &&
    room.unoVulnerablePlayerId !== player.playerId
  ) {
    room.unoVulnerablePlayerId = null;
  }

  room.turnSeq += 1;
  room.updatedAt = Date.now();

  const topCard = room.discardPile[room.discardPile.length - 1];
  if (drawRes.drawn.length === 0) {
    room.drawnPlayableCardId = null;
    room.currentTurnSeat = stepSeatIndex(
      room.currentTurnSeat,
      room.players.length,
      room.direction,
      1,
    );
    room.lastActionType = 'pass';
    room.lastActionText = `Колода пуста — ${player.displayName} передаёт ход.`;
  } else {
    const drawnCard = drawRes.drawn[0];
    player.hand.push(drawnCard);
    player.saidUno = false;

    if (topCard && canPlayUnoCard(drawnCard, topCard, room.activeColor)) {
      room.drawnPlayableCardId = drawnCard.id;
      room.lastActionType = 'draw';
      room.lastActionText = `${player.displayName} взял карту (можно сыграть сразу или нажать «Пас»).`;
    } else {
      room.drawnPlayableCardId = null;
      room.currentTurnSeat = stepSeatIndex(
        room.currentTurnSeat,
        room.players.length,
        room.direction,
        1,
      );
      room.lastActionType = 'draw';
      room.lastActionText = `${player.displayName} взял 1 карту.`;
    }
  }

  advanceTurnOrSchedule(room);
  broadcastUnoRoomState(room);
  return { ok: true };
}

function applyPassTurn(
  room: InternalUnoRoom,
  playerId: string,
  fromTimeout = false,
): { ok: true } | { ok: false; error: string } {
  if (room.status !== 'playing') {
    return { ok: false, error: 'Партия сейчас не активна.' };
  }
  if (room.paused) {
    return { ok: false, error: 'Игра на паузе. Нажмите «Продолжить».' };
  }
  const player = room.players[room.currentTurnSeat];
  if (!player || player.playerId !== playerId) {
    return { ok: false, error: 'Сейчас не ваш ход.' };
  }
  if (!room.drawnPlayableCardId) {
    return { ok: false, error: 'Нельзя пропустить ход, не взяв карту.' };
  }

  room.drawnPlayableCardId = null;
  room.currentTurnSeat = stepSeatIndex(
    room.currentTurnSeat,
    room.players.length,
    room.direction,
    1,
  );
  room.turnSeq += 1;
  room.lastActionType = 'pass';
  room.lastActionText = fromTimeout
    ? `Время вышло — ${player.displayName} пропустил ход.`
    : `${player.displayName} оставил карту и передал ход.`;
  room.updatedAt = Date.now();

  advanceTurnOrSchedule(room);
  broadcastUnoRoomState(room);
  return { ok: true };
}

function applyCallUno(
  room: InternalUnoRoom,
  playerId: string,
): { ok: true } | { ok: false; error: string } {
  if (room.status !== 'playing') {
    return { ok: false, error: 'Партия не активна.' };
  }
  const player = room.players.find((p) => p.playerId === playerId);
  if (!player) {
    return { ok: false, error: 'Вы не участвуете в этой игре.' };
  }
  if (player.hand.length !== 1) {
    return {
      ok: false,
      error: 'Нажать UNO! можно только тогда, когда на руках осталась 1 карта.',
    };
  }
  if (player.saidUno) {
    return { ok: false, error: 'Вы уже объявили UNO!' };
  }

  player.saidUno = true;
  if (room.unoVulnerablePlayerId === player.playerId) {
    room.unoVulnerablePlayerId = null;
  }
  if (room.botCatchTimer) {
    clearTimeout(room.botCatchTimer);
    room.botCatchTimer = undefined;
  }
  room.lastActionType = 'uno';
  room.lastActionText = `🔥 ${player.displayName} крикнул UNO!`;
  room.updatedAt = Date.now();

  broadcastUnoRoomState(room);
  return { ok: true };
}

function applyCatchUno(
  room: InternalUnoRoom,
  catcherPlayerId: string,
  targetSeat: number,
): { ok: true } | { ok: false; error: string } {
  if (room.status !== 'playing') {
    return { ok: false, error: 'Партия не активна.' };
  }
  const catcher = room.players.find((p) => p.playerId === catcherPlayerId);
  const target = room.players.find((p) => p.seat === targetSeat);
  if (!catcher || !target) {
    return { ok: false, error: 'Игрок не найден.' };
  }
  if (target.playerId === catcherPlayerId) {
    return { ok: false, error: 'Нельзя поймать самого себя.' };
  }
  if (
    target.hand.length !== 1 ||
    target.saidUno ||
    room.unoVulnerablePlayerId !== target.playerId
  ) {
    return {
      ok: false,
      error: 'Игрок уже сказал UNO! или не имеет 1 открытой карты.',
    };
  }

  const drawRes = drawFromUnoPiles(room.drawPile, room.discardPile, 2);
  room.drawPile = drawRes.drawPile;
  room.discardPile = drawRes.discardPile;
  target.hand.push(...drawRes.drawn);
  target.saidUno = false;
  room.unoVulnerablePlayerId = null;

  if (room.botCatchTimer) {
    clearTimeout(room.botCatchTimer);
    room.botCatchTimer = undefined;
  }

  room.turnSeq += 1;
  room.lastActionType = 'penalty';
  room.lastActionText = `⚡ ${catcher.displayName} поймал ${target.displayName} без UNO! Штраф +2 карты.`;
  room.updatedAt = Date.now();

  broadcastUnoRoomState(room);
  return { ok: true };
}

async function createUnoRoomInternal(params: {
  mode: UnoMode;
  targetPlayerCount: UnoPlayerCount;
  difficulty: UnoBotDifficulty | null;
  humanPlayerIds: string[];
  autoStart: boolean;
}): Promise<InternalUnoRoom> {
  const roomId = crypto.randomUUID();
  const roomCode = generateUniqueUnoRoomCode();
  const inviteToken = generateUniqueUnoInviteToken();
  const now = Date.now();
  const expiresAt = now + UNO_WAITING_TTL_MS;

  const users = await Promise.all(
    params.humanPlayerIds.map((pid) => getUserById(pid)),
  );

  const players: InternalUnoPlayer[] = [];
  params.humanPlayerIds.forEach((pid, idx) => {
    const user = users[idx];
    players.push({
      seat: idx,
      playerId: pid,
      publicId: user?.publicId ?? 'PX-000000',
      username: user?.username ?? 'player',
      displayName: user?.displayName ?? 'Игрок',
      avatarUrl: user?.avatarUrl ?? null,
      isBot: false,
      botPersona: null,
      hand: [],
      saidUno: false,
    });
  });

  if (params.mode === 'bots') {
    const botsNeeded = params.targetPlayerCount - players.length;
    for (let i = 0; i < botsNeeded; i++) {
      const persona = UNO_BOT_PERSONAS[i % UNO_BOT_PERSONAS.length];
      players.push({
        seat: players.length,
        playerId: `bot_uno_${i + 1}_${persona.toLowerCase().replace(/\s+/g, '_')}`,
        publicId: `BOT-${i + 1}`,
        username: persona.toLowerCase().replace(/\s+/g, '_'),
        displayName: persona,
        avatarUrl: 'preset:cyber',
        isBot: true,
        botPersona: persona,
        hand: [],
        saidUno: false,
      });
    }
  }

  const room: InternalUnoRoom = {
    roomId,
    roomCode,
    inviteToken,
    expiresAt,
    mode: params.mode,
    targetPlayerCount: params.targetPlayerCount,
    difficulty: params.difficulty,
    creatorPlayerId: params.humanPlayerIds[0],
    status: params.autoStart ? 'playing' : 'waiting',
    players,
    drawPile: [],
    discardPile: [],
    activeColor: 'red',
    direction: 1,
    currentTurnSeat: 0,
    drawnPlayableCardId: null,
    wild4Challenge: null,
    unoVulnerablePlayerId: null,
    thinkingSeat: null,
    lastActionText: params.autoStart
      ? 'Раздаём карты UNO...'
      : `Комната создана на ${params.targetPlayerCount} игроков. Ожидание участников...`,
    lastActionType: 'start',
    turnSeq: 0,
    turnStartedAt: null,
    turnDurationMs:
      params.mode === 'bots' ? UNO_BOT_TURN_DURATION_MS : UNO_TURN_DURATION_MS,
    matchStartedAt: null,
    finishedDurationSec: 0,
    winnerSeat: null,
    winnerPlayerId: null,
    winnerName: null,
    results: [],
    rematchVotes: new Set(),
    rematchDeclinedBy: null,
    matchSeq: 1,
    paused: false,
    pausedRemainingMs: null,
    disconnectTimers: new Map(),
    updatedAt: now,
  };

  unoRoomsById.set(roomId, room);
  unoRoomsByCode.set(roomCode, room);
  unoRoomsByInviteToken.set(inviteToken.toLowerCase(), room);

  for (const pid of params.humanPlayerIds) {
    playerActiveUnoRoomId.set(pid, roomId);
  }

  if (params.autoStart) {
    dealInitialCardsForRoom(room);
    advanceTurnOrSchedule(room);
  }

  createUnoTableRecord({
    tableId: roomId,
    roomCode,
    inviteToken,
    mode: params.mode,
    targetPlayerCount: params.targetPlayerCount,
    status: params.autoStart ? 'playing' : 'waiting',
    hostPlayerId: params.humanPlayerIds[0],
    joinedPlayerIds: players.map((p) => p.playerId),
    expiresAt: new Date(expiresAt).toISOString(),
  }).catch((err) => {
    console.error('Failed to persist UNO table:', err);
  });

  return room;
}

export async function getActiveUnoRoomForPlayer(
  playerId: string,
): Promise<UnoClientRoomState | null> {
  const roomId = playerActiveUnoRoomId.get(playerId);
  if (!roomId) return null;
  const room = unoRoomsById.get(roomId);
  if (!room || room.status === 'cancelled') {
    playerActiveUnoRoomId.delete(playerId);
    return null;
  }
  if (room.status === 'finished' && Date.now() - room.updatedAt > 180_000) {
    playerActiveUnoRoomId.delete(playerId);
    return null;
  }
  return serializeUnoRoomForPlayer(room, playerId);
}

export async function getLiveUnoTableStatusForInvite(rawToken: string): Promise<{
  tableId: string;
  inviteToken: string;
  roomCode: string;
  status: 'waiting' | 'playing' | 'finished' | 'cancelled' | 'expired';
  targetPlayerCount: UnoPlayerCount;
  joinedCount: number;
  joinedPlayerIds: string[];
} | null> {
  const token = normalizeUnoInviteToken(rawToken);
  if (!token) return null;

  const liveRoom = unoRoomsByInviteToken.get(token.toLowerCase());
  if (liveRoom) {
    if (liveRoom.status === 'waiting' && Date.now() > liveRoom.expiresAt) {
      cancelWaitingUnoRoom(liveRoom, 'expired', 'Срок действия приглашения в UNO истёк.');
      return {
        tableId: liveRoom.roomId,
        inviteToken: liveRoom.inviteToken,
        roomCode: liveRoom.roomCode,
        status: 'expired',
        targetPlayerCount: liveRoom.targetPlayerCount,
        joinedCount: liveRoom.players.length,
        joinedPlayerIds: liveRoom.players.map((p) => p.playerId),
      };
    }
    return {
      tableId: liveRoom.roomId,
      inviteToken: liveRoom.inviteToken,
      roomCode: liveRoom.roomCode,
      status: liveRoom.status,
      targetPlayerCount: liveRoom.targetPlayerCount,
      joinedCount: liveRoom.players.length,
      joinedPlayerIds: liveRoom.players.map((p) => p.playerId),
    };
  }

  const dbTable = await getUnoTableByInviteToken(token);
  if (!dbTable) return null;
  const expired =
    dbTable.status === 'waiting' && Date.parse(dbTable.expiresAt) < Date.now();
  return {
    tableId: dbTable.tableId,
    inviteToken: dbTable.inviteToken,
    roomCode: dbTable.roomCode,
    status: expired ? 'expired' : dbTable.status,
    targetPlayerCount: dbTable.targetPlayerCount,
    joinedCount: dbTable.joinedPlayerIds.length,
    joinedPlayerIds: dbTable.joinedPlayerIds,
  };
}

export async function onUnoPlayerSocketConnected(
  playerId: string,
): Promise<void> {
  const activeId = playerActiveUnoRoomId.get(playerId);
  if (!activeId) return;
  const room = unoRoomsById.get(activeId);
  if (!room) return;

  const timer = room.disconnectTimers.get(playerId);
  if (timer) {
    clearTimeout(timer);
    room.disconnectTimers.delete(playerId);
  }
  if (room.status === 'playing' || room.status === 'waiting') {
    broadcastUnoRoomState(room);
  }
}

export async function onUnoPlayerSocketDisconnected(
  playerId: string,
): Promise<void> {
  const affectedCounts = removeFromUnoQueues(playerId);
  for (const cnt of affectedCounts) {
    broadcastQueueStatus(cnt);
  }

  const activeId = playerActiveUnoRoomId.get(playerId);
  if (!activeId) return;
  const room = unoRoomsById.get(activeId);
  if (!room || room.status !== 'playing') return;

  broadcastUnoRoomState(room);

  // Bot matches preserve cleanly while user reconnects; online multiplayer adds grace timer
  if (room.mode === 'bots') return;

  if (room.disconnectTimers.has(playerId)) return;
  const timer = setTimeout(() => {
    room.disconnectTimers.delete(playerId);
    if (room.status !== 'playing' || isHumanOnline(playerId)) return;

    const onlineHumans = room.players.filter(
      (p) => !p.isBot && p.playerId !== playerId && isHumanOnline(p.playerId),
    );
    if (onlineHumans.length === 1 && room.players.length === 2) {
      void finishUnoGame(
        room,
        onlineHumans[0],
        `${onlineHumans[0].displayName} победил — соперник вышел из сети.`,
      );
    }
  }, UNO_DISCONNECT_GRACE_MS);
  room.disconnectTimers.set(playerId, timer);
}

async function joinUnoFriendsRoomInternal(
  playerId: string,
  ws: WebSocket,
  lookup: { inviteToken?: string; roomCode?: string },
): Promise<void> {
  if (!(await isPlayerSubscriptionSatisfied(playerId))) {
    sendWsDirect(ws, {
      type: 'ERROR',
      message: 'Для игры необходимо подписаться на обязательные Telegram-каналы.',
    });
    return;
  }

  let room: InternalUnoRoom | undefined;
  if (typeof lookup.inviteToken === 'string') {
    const cleanToken = normalizeUnoInviteToken(lookup.inviteToken);
    if (!cleanToken) {
      sendWsDirect(ws, {
        type: 'ERROR',
        message: 'Недействительная ссылка-приглашение за стол UNO.',
      });
      return;
    }
    room = unoRoomsByInviteToken.get(cleanToken.toLowerCase());
    if (!room) {
      const dbRec = await getUnoTableByInviteToken(cleanToken);
      if (dbRec?.status === 'finished') {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Эта партия UNO за столом уже завершена.',
        });
        return;
      }
      if (dbRec?.status === 'cancelled') {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Создатель комнаты UNO уже отменил игру.',
        });
        return;
      }
      if (dbRec && dbRec.joinedPlayerIds.length >= dbRec.targetPlayerCount) {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Стол UNO уже полностью заполнен.',
        });
        return;
      }
      sendWsDirect(ws, {
        type: 'ERROR',
        message: 'Стол UNO не найден или срок приглашения истёк.',
      });
      return;
    }
  } else {
    const code = String(lookup.roomCode ?? '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z0-9]{4,10}$/.test(code)) {
      sendWsDirect(ws, {
        type: 'ERROR',
        message: 'Введите корректный код комнаты UNO.',
      });
      return;
    }
    room = unoRoomsByCode.get(code);
    if (!room) {
      const dbRec = await getUnoTableByRoomCode(code);
      if (dbRec?.status === 'finished') {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Эта партия UNO за столом уже завершена.',
        });
        return;
      }
      if (dbRec?.status === 'cancelled') {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Создатель комнаты UNO уже отменил игру.',
        });
        return;
      }
      sendWsDirect(ws, {
        type: 'ERROR',
        message: 'Комната UNO с таким кодом не найдена.',
      });
      return;
    }
  }

  // Re-opening own room restores seat immediately
  if (room.players.some((p) => p.playerId === playerId)) {
    playerActiveUnoRoomId.set(playerId, room.roomId);
    sendWsDirect(ws, {
      type: 'UNO_ROOM_STATE',
      room: serializeUnoRoomForPlayer(room, playerId),
    });
    return;
  }

  if (room.status === 'finished') {
    sendWsDirect(ws, {
      type: 'ERROR',
      message: 'Эта партия UNO уже завершена.',
    });
    return;
  }
  if (room.status === 'cancelled') {
    sendWsDirect(ws, {
      type: 'ERROR',
      message: 'Создатель комнаты UNO отменил игру.',
    });
    return;
  }
  if (room.status === 'waiting' && Date.now() > room.expiresAt) {
    cancelWaitingUnoRoom(room, 'expired', 'Срок ожидания комнаты UNO истёк.');
    sendWsDirect(ws, {
      type: 'ERROR',
      message: 'Срок действия приглашения за стол UNO истёк.',
    });
    return;
  }
  if (
    room.status !== 'waiting' ||
    room.players.length >= room.targetPlayerCount
  ) {
    sendWsDirect(ws, {
      type: 'ERROR',
      message: `Комната UNO уже заполнена (лимит: ${room.targetPlayerCount} игрока).`,
    });
    return;
  }

  const ownActiveId = playerActiveUnoRoomId.get(playerId);
  if (ownActiveId && ownActiveId !== room.roomId) {
    const ownRoom = unoRoomsById.get(ownActiveId);
    if (ownRoom && ownRoom.status === 'playing') {
      sendWsDirect(ws, {
        type: 'ERROR',
        message: 'Вы уже участвуете в другой активной игре UNO.',
      });
      return;
    }
    if (ownRoom && ownRoom.status === 'waiting') {
      if (ownRoom.creatorPlayerId === playerId) {
        cancelWaitingUnoRoom(ownRoom, 'cancelled');
      } else {
        leaveWaitingUnoRoomMember(ownRoom, playerId);
      }
    }
  }

  const user = await getUserById(playerId);
  const affectedCounts = removeFromUnoQueues(playerId);
  for (const cnt of affectedCounts) broadcastQueueStatus(cnt);

  room.players.push({
    seat: room.players.length,
    playerId,
    publicId: user?.publicId ?? 'PX-000000',
    username: user?.username ?? 'player',
    displayName: user?.displayName ?? 'Игрок',
    avatarUrl: user?.avatarUrl ?? null,
    isBot: false,
    botPersona: null,
    hand: [],
    saidUno: false,
  });
  room.lastActionType = 'start';
  room.lastActionText = `${user?.displayName ?? 'Игрок'} присоединился к столу (${room.players.length}/${room.targetPlayerCount}).`;
  room.updatedAt = Date.now();
  playerActiveUnoRoomId.set(playerId, room.roomId);

  updateUnoTableStatus({
    tableId: room.roomId,
    status: 'waiting',
    joinedPlayerIds: room.players.map((p) => p.playerId),
  }).catch((err) => {
    console.error('Failed to update UNO table members:', err);
  });

  broadcastUnoRoomState(room);
}

function leaveWaitingUnoRoomMember(
  room: InternalUnoRoom,
  playerId: string,
): void {
  const idx = room.players.findIndex((p) => p.playerId === playerId);
  if (idx === -1) return;
  const [removed] = room.players.splice(idx, 1);
  room.players.forEach((p, seatIdx) => {
    p.seat = seatIdx;
  });
  if (playerActiveUnoRoomId.get(playerId) === room.roomId) {
    playerActiveUnoRoomId.delete(playerId);
  }
  room.lastActionText = `${removed.displayName} вышел из лобби (${room.players.length}/${room.targetPlayerCount}).`;
  room.updatedAt = Date.now();
  updateUnoTableStatus({
    tableId: room.roomId,
    status: 'waiting',
    joinedPlayerIds: room.players.map((p) => p.playerId),
  }).catch(() => {});
  broadcastUnoRoomState(room);
}

export function isUnoWsMessage(msg: WsClientMessage): boolean {
  return msg.type.startsWith('UNO_');
}

export async function handleUnoWsMessage(
  playerId: string,
  ws: WebSocket,
  rawMsg: WsClientMessage,
): Promise<boolean> {
  switch (rawMsg.type) {
    case 'UNO_CREATE_FRIENDS_ROOM': {
      if (!(await isPlayerSubscriptionSatisfied(playerId))) {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Для игры необходимо подписаться на обязательные Telegram-каналы.',
        });
        return true;
      }
      const playerCount = normalizePlayerCount(rawMsg.playerCount);
      if (!playerCount) {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Выберите количество игроков: 2, 3 или 4.',
        });
        return true;
      }

      const affectedCounts = removeFromUnoQueues(playerId);
      for (const cnt of affectedCounts) broadcastQueueStatus(cnt);

      const prevId = playerActiveUnoRoomId.get(playerId);
      if (prevId) {
        const prev = unoRoomsById.get(prevId);
        if (prev && prev.status === 'playing') {
          sendWsDirect(ws, {
            type: 'UNO_ROOM_STATE',
            room: serializeUnoRoomForPlayer(prev, playerId),
          });
          return true;
        }
        if (prev && prev.status === 'waiting') {
          if (prev.creatorPlayerId === playerId) {
            cancelWaitingUnoRoom(prev, 'cancelled');
          } else {
            leaveWaitingUnoRoomMember(prev, playerId);
          }
        }
      }

      const room = await createUnoRoomInternal({
        mode: 'friends',
        targetPlayerCount: playerCount,
        difficulty: null,
        humanPlayerIds: [playerId],
        autoStart: false,
      });
      broadcastUnoRoomState(room);
      return true;
    }

    case 'UNO_CHALLENGE_FRIEND': {
      if (!(await isPlayerSubscriptionSatisfied(playerId))) {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Для игры необходимо подписаться на обязательные Telegram-каналы.',
        });
        return true;
      }
      const playerCount = normalizePlayerCount(rawMsg.playerCount) ?? 2;
      const targetPlayerId = String(rawMsg.targetPlayerId ?? '').trim();
      if (!targetPlayerId || targetPlayerId === playerId || targetPlayerId.startsWith('bot_')) {
        sendWsDirect(ws, { type: 'ERROR', message: 'Некорректный получатель приглашения.' });
        return true;
      }
      const [challenger, target] = await Promise.all([
        getUserById(playerId),
        getUserById(targetPlayerId),
      ]);
      if (!challenger || !target) {
        sendWsDirect(ws, { type: 'ERROR', message: 'Игрок не найден.' });
        return true;
      }

      const prevId = playerActiveUnoRoomId.get(playerId);
      if (prevId) {
        const prev = unoRoomsById.get(prevId);
        if (prev && prev.status === 'waiting' && prev.creatorPlayerId === playerId) {
          cancelWaitingUnoRoom(prev, 'cancelled');
        }
      }

      const room = await createUnoRoomInternal({
        mode: 'friends',
        targetPlayerCount: playerCount,
        difficulty: null,
        humanPlayerIds: [playerId],
        autoStart: false,
      });

      const notif = await createNotification({
        playerId: targetPlayerId,
        type: 'game_invite',
        title: `Приглашение в UNO (${playerCount} игр.)`,
        message: `${challenger.displayName} (@${challenger.username}) приглашает вас за стол UNO · код ${room.roomCode}.`,
        data: {
          roomCode: room.roomCode,
          unoInviteToken: room.inviteToken,
          fromPlayerId: playerId,
          fromDisplayName: challenger.displayName,
        },
      });
      callbacks?.pushNotification(targetPlayerId, notif);
      broadcastUnoRoomState(room);
      return true;
    }

    case 'UNO_JOIN_FRIENDS_ROOM': {
      await joinUnoFriendsRoomInternal(playerId, ws, {
        inviteToken: rawMsg.inviteToken,
        roomCode: rawMsg.roomCode,
      });
      return true;
    }

    case 'UNO_START_FRIENDS_GAME': {
      const room = unoRoomsById.get(rawMsg.roomId);
      if (!room || room.mode !== 'friends') {
        sendWsDirect(ws, { type: 'ERROR', message: 'Комната UNO не найдена.' });
        return true;
      }
      if (room.creatorPlayerId !== playerId) {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Только создатель комнаты может запустить игру.',
        });
        return true;
      }
      if (room.status !== 'waiting') {
        sendWsDirect(ws, {
          type: 'UNO_ROOM_STATE',
          room: serializeUnoRoomForPlayer(room, playerId),
        });
        return true;
      }
      if (room.players.length !== room.targetPlayerCount) {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: `Нужно ровно ${room.targetPlayerCount} игрока (сейчас: ${room.players.length}).`,
        });
        return true;
      }

      dealInitialCardsForRoom(room);
      advanceTurnOrSchedule(room);
      updateUnoTableStatus({
        tableId: room.roomId,
        status: 'playing',
        joinedPlayerIds: room.players.map((p) => p.playerId),
      }).catch(() => {});
      broadcastUnoRoomState(room);
      return true;
    }

    case 'UNO_CANCEL_ROOM': {
      const room = unoRoomsById.get(rawMsg.roomId);
      if (!room) {
        sendWsDirect(ws, {
          type: 'UNO_ROOM_CANCELLED',
          roomId: rawMsg.roomId,
        });
        return true;
      }
      if (room.creatorPlayerId !== playerId) {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Только создатель комнаты может отменить игру.',
        });
        return true;
      }
      if (room.status !== 'waiting') {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Нельзя отменить уже начатую партию.',
        });
        return true;
      }
      cancelWaitingUnoRoom(
        room,
        'cancelled',
        'Создатель комнаты отменил игру UNO.',
      );
      return true;
    }

    case 'UNO_JOIN_MATCHMAKING': {
      if (!(await isPlayerSubscriptionSatisfied(playerId))) {
        sendWsDirect(ws, {
          type: 'UNO_MATCHMAKING_STATUS',
          status: {
            searching: false,
            playerCount: null,
            foundCount: 0,
            targetCount: null,
          },
        });
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Для игры необходимо подписаться на обязательные Telegram-каналы.',
        });
        return true;
      }

      const targetCount = normalizePlayerCount(rawMsg.playerCount);
      if (!targetCount) {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Выберите количество игроков: 2, 3 или 4.',
        });
        return true;
      }

      const existingId = playerActiveUnoRoomId.get(playerId);
      if (existingId) {
        const existingRoom = unoRoomsById.get(existingId);
        if (existingRoom && existingRoom.status === 'playing') {
          sendWsDirect(ws, {
            type: 'UNO_ROOM_STATE',
            room: serializeUnoRoomForPlayer(existingRoom, playerId),
          });
          return true;
        }
        if (existingRoom && existingRoom.status === 'waiting') {
          if (existingRoom.creatorPlayerId === playerId) {
            cancelWaitingUnoRoom(existingRoom, 'cancelled');
          } else {
            leaveWaitingUnoRoomMember(existingRoom, playerId);
          }
        }
        playerActiveUnoRoomId.delete(playerId);
      }

      const prevCounts = removeFromUnoQueues(playerId);
      for (const cnt of prevCounts) {
        if (cnt !== targetCount) broadcastQueueStatus(cnt);
      }

      const queue = unoMatchmakingQueues[targetCount];
      // Purge stale offline/already-playing players from bucket before checking
      for (let i = queue.length - 1; i >= 0; i--) {
        const qPid = queue[i];
        const qRoomId = playerActiveUnoRoomId.get(qPid);
        const qRoom = qRoomId ? unoRoomsById.get(qRoomId) : null;
        if (!isHumanOnline(qPid) || (qRoom && qRoom.status === 'playing')) {
          queue.splice(i, 1);
        }
      }

      if (!queue.includes(playerId)) {
        queue.push(playerId);
      }

      if (queue.length >= targetCount) {
        const matchedIds = queue.splice(0, targetCount);
        for (const pid of matchedIds) {
          sendToPlayerDirect(pid, {
            type: 'UNO_MATCHMAKING_STATUS',
            status: {
              searching: false,
              playerCount: targetCount,
              foundCount: targetCount,
              targetCount,
            },
          });
        }
        // Broadcast remaining queue members updated count
        broadcastQueueStatus(targetCount);

        const room = await createUnoRoomInternal({
          mode: 'random',
          targetPlayerCount: targetCount,
          difficulty: null,
          humanPlayerIds: matchedIds,
          autoStart: true,
        });
        broadcastUnoRoomState(room);
      } else {
        broadcastQueueStatus(targetCount);
      }
      return true;
    }

    case 'UNO_LEAVE_MATCHMAKING': {
      const affected = removeFromUnoQueues(playerId);
      sendWsDirect(ws, {
        type: 'UNO_MATCHMAKING_STATUS',
        status: {
          searching: false,
          playerCount: null,
          foundCount: 0,
          targetCount: null,
        },
      });
      for (const cnt of affected) {
        broadcastQueueStatus(cnt);
      }
      return true;
    }

    case 'UNO_CREATE_BOT_GAME': {
      if (!(await isPlayerSubscriptionSatisfied(playerId))) {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Для игры необходимо подписаться на обязательные Telegram-каналы.',
        });
        return true;
      }

      const playerCount = normalizePlayerCount(rawMsg.playerCount);
      if (!playerCount) {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: 'Выберите количество игроков: 2, 3 или 4.',
        });
        return true;
      }
      const difficulty = normalizeBotDifficulty(rawMsg.difficulty);

      const affected = removeFromUnoQueues(playerId);
      for (const cnt of affected) broadcastQueueStatus(cnt);

      const prevId = playerActiveUnoRoomId.get(playerId);
      if (prevId) {
        const prev = unoRoomsById.get(prevId);
        if (prev && prev.status === 'waiting') {
          if (prev.creatorPlayerId === playerId) {
            cancelWaitingUnoRoom(prev, 'cancelled');
          } else {
            leaveWaitingUnoRoomMember(prev, playerId);
          }
        }
      }

      const room = await createUnoRoomInternal({
        mode: 'bots',
        targetPlayerCount: playerCount,
        difficulty,
        humanPlayerIds: [playerId],
        autoStart: true,
      });
      broadcastUnoRoomState(room);
      return true;
    }

    case 'UNO_REJOIN_ROOM': {
      const room = unoRoomsById.get(rawMsg.roomId);
      if (!room || room.status === 'cancelled') {
        sendWsDirect(ws, { type: 'UNO_ROOM_CANCELLED', roomId: rawMsg.roomId });
        return true;
      }
      if (!room.players.some((p) => p.playerId === playerId)) {
        sendWsDirect(ws, { type: 'ERROR', message: 'Нет доступа к комнате UNO.' });
        return true;
      }
      const timer = room.disconnectTimers.get(playerId);
      if (timer) {
        clearTimeout(timer);
        room.disconnectTimers.delete(playerId);
      }
      sendWsDirect(ws, {
        type: 'UNO_ROOM_STATE',
        room: serializeUnoRoomForPlayer(room, playerId),
      });
      return true;
    }

    case 'UNO_LEAVE_ROOM': {
      const room = unoRoomsById.get(rawMsg.roomId);
      if (playerActiveUnoRoomId.get(playerId) === rawMsg.roomId) {
        playerActiveUnoRoomId.delete(playerId);
      }
      if (!room) return true;

      if (room.status === 'waiting') {
        if (room.creatorPlayerId === playerId) {
          cancelWaitingUnoRoom(
            room,
            'cancelled',
            'Создатель комнаты закрыл лобби UNO.',
          );
        } else {
          leaveWaitingUnoRoomMember(room, playerId);
        }
        return true;
      }

      if (room.status === 'finished') {
        if (room.mode !== 'bots') {
          const leaver = room.players.find((p) => p.playerId === playerId);
          room.rematchVotes.delete(playerId);
          if (!room.rematchDeclinedBy && leaver) {
            room.rematchDeclinedBy = leaver.displayName;
            room.updatedAt = Date.now();
          }
          for (const p of room.players) {
            if (
              !p.isBot &&
              p.playerId !== playerId &&
              playerActiveUnoRoomId.get(p.playerId) === room.roomId
            ) {
              sendToPlayerDirect(p.playerId, {
                type: 'UNO_ROOM_STATE',
                room: serializeUnoRoomForPlayer(room, p.playerId),
              });
            }
          }
        }
        return true;
      }

      if (room.status === 'playing') {
        if (room.mode === 'bots') {
          clearRoomTimers(room);
          room.status = 'cancelled';
          unoRoomsById.delete(room.roomId);
          unoRoomsByCode.delete(room.roomCode);
          unoRoomsByInviteToken.delete(room.inviteToken.toLowerCase());
          sendWsDirect(ws, { type: 'UNO_ROOM_CANCELLED', roomId: room.roomId });
          return true;
        }

        const remainingHumans = room.players.filter(
          (p) => !p.isBot && p.playerId !== playerId && playerActiveUnoRoomId.get(p.playerId) === room.roomId,
        );
        if (remainingHumans.length === 1 && room.players.length === 2) {
          await finishUnoGame(
            room,
            remainingHumans[0],
            `${remainingHumans[0].displayName} победил — соперник покинул стол.`,
          );
        } else if (remainingHumans.length === 0) {
          clearRoomTimers(room);
          clearAllDisconnectTimers(room);
          room.status = 'cancelled';
        } else {
          broadcastUnoRoomState(room);
        }
      }
      return true;
    }

    case 'UNO_PLAY_CARD': {
      const room = unoRoomsById.get(rawMsg.roomId);
      if (!room) {
        sendWsDirect(ws, { type: 'ERROR', message: 'Комната UNO не найдена.' });
        return true;
      }
      if (
        typeof rawMsg.expectedTurnSeq === 'number' &&
        rawMsg.expectedTurnSeq !== room.turnSeq
      ) {
        sendWsDirect(ws, {
          type: 'UNO_ROOM_STATE',
          room: serializeUnoRoomForPlayer(room, playerId),
        });
        return true;
      }
      const res = applyPlayCard(
        room,
        playerId,
        String(rawMsg.cardId ?? ''),
        rawMsg.chosenColor,
      );
      if (!res.ok) {
        sendWsDirect(ws, { type: 'ERROR', message: res.error });
        sendWsDirect(ws, {
          type: 'UNO_ROOM_STATE',
          room: serializeUnoRoomForPlayer(room, playerId),
        });
      }
      return true;
    }

    case 'UNO_DRAW_CARD': {
      const room = unoRoomsById.get(rawMsg.roomId);
      if (!room) {
        sendWsDirect(ws, { type: 'ERROR', message: 'Комната UNO не найдена.' });
        return true;
      }
      if (
        typeof rawMsg.expectedTurnSeq === 'number' &&
        rawMsg.expectedTurnSeq !== room.turnSeq
      ) {
        sendWsDirect(ws, {
          type: 'UNO_ROOM_STATE',
          room: serializeUnoRoomForPlayer(room, playerId),
        });
        return true;
      }
      const res = applyDrawCard(room, playerId);
      if (!res.ok) {
        sendWsDirect(ws, { type: 'ERROR', message: res.error });
      }
      return true;
    }

    case 'UNO_PASS_TURN': {
      const room = unoRoomsById.get(rawMsg.roomId);
      if (!room) {
        sendWsDirect(ws, { type: 'ERROR', message: 'Комната UNO не найдена.' });
        return true;
      }
      if (
        typeof rawMsg.expectedTurnSeq === 'number' &&
        rawMsg.expectedTurnSeq !== room.turnSeq
      ) {
        sendWsDirect(ws, {
          type: 'UNO_ROOM_STATE',
          room: serializeUnoRoomForPlayer(room, playerId),
        });
        return true;
      }
      const res = applyPassTurn(room, playerId, false);
      if (!res.ok) {
        sendWsDirect(ws, { type: 'ERROR', message: res.error });
      }
      return true;
    }

    case 'UNO_CALL_UNO': {
      const room = unoRoomsById.get(rawMsg.roomId);
      if (!room) return true;
      const res = applyCallUno(room, playerId);
      if (!res.ok) {
        sendWsDirect(ws, { type: 'ERROR', message: res.error });
      }
      return true;
    }

    case 'UNO_CATCH_UNO': {
      const room = unoRoomsById.get(rawMsg.roomId);
      if (!room) return true;
      const res = applyCatchUno(room, playerId, Number(rawMsg.targetSeat));
      if (!res.ok) {
        sendWsDirect(ws, { type: 'ERROR', message: res.error });
      }
      return true;
    }

    case 'UNO_RESPOND_WILD4': {
      const room = unoRoomsById.get(rawMsg.roomId);
      if (!room) return true;
      const res = applyWild4Decision(room, playerId, Boolean(rawMsg.challenge));
      if (!res.ok) {
        sendWsDirect(ws, { type: 'ERROR', message: res.error });
      }
      return true;
    }

    case 'UNO_OFFER_REMATCH': {
      const room = unoRoomsById.get(rawMsg.roomId);
      if (!room || room.status !== 'finished') return true;
      const participant = room.players.find((p) => p.playerId === playerId);
      if (!participant || participant.isBot) return true;

      if (room.rematchDeclinedBy) {
        sendWsDirect(ws, {
          type: 'ERROR',
          message: `${room.rematchDeclinedBy} уже отклонил реванш.`,
        });
        sendWsDirect(ws, {
          type: 'UNO_ROOM_STATE',
          room: serializeUnoRoomForPlayer(room, playerId),
        });
        return true;
      }

      // Strict idempotency: never process duplicate rematch offers from the same player
      if (room.rematchVotes.has(playerId)) {
        return true;
      }

      room.rematchVotes.add(playerId);
      const humanPlayers = room.players.filter((p) => !p.isBot);
      const allHumansAccepted = humanPlayers.every((p) =>
        room.rematchVotes.has(p.playerId),
      );

      if (allHumansAccepted) {
        room.matchSeq += 1;
        for (const p of humanPlayers) {
          playerActiveUnoRoomId.set(p.playerId, room.roomId);
        }
        dealInitialCardsForRoom(room);
        advanceTurnOrSchedule(room);
        updateUnoTableStatus({
          tableId: room.roomId,
          status: 'playing',
          joinedPlayerIds: room.players.map((p) => p.playerId),
        }).catch(() => {});
      }

      broadcastUnoRoomState(room);
      return true;
    }

    case 'UNO_DECLINE_REMATCH': {
      const room = unoRoomsById.get(rawMsg.roomId);
      if (!room || room.status !== 'finished') return true;
      const participant = room.players.find((p) => p.playerId === playerId);
      if (!participant || participant.isBot) return true;

      if (!room.rematchDeclinedBy) {
        room.rematchVotes.clear();
        room.rematchDeclinedBy = participant.displayName;
        room.updatedAt = Date.now();
        broadcastUnoRoomState(room);
      }
      return true;
    }

    case 'UNO_SET_PAUSED': {
      const room = unoRoomsById.get(rawMsg.roomId);
      if (!room || room.status !== 'playing' || room.mode !== 'bots') return true;
      if (!room.players.some((p) => p.playerId === playerId)) return true;

      const wantPause = Boolean(rawMsg.paused);
      if (wantPause && !room.paused) {
        const elapsed = room.turnStartedAt
          ? Math.max(0, Date.now() - room.turnStartedAt)
          : 0;
        room.pausedRemainingMs = Math.max(1500, room.turnDurationMs - elapsed);
        room.paused = true;
        room.thinkingSeat = null;
        clearRoomTimers(room);
        room.updatedAt = Date.now();
        broadcastUnoRoomState(room);
      } else if (!wantPause && room.paused) {
        const remaining = room.pausedRemainingMs ?? room.turnDurationMs;
        room.paused = false;
        room.pausedRemainingMs = null;
        room.updatedAt = Date.now();
        advanceTurnOrSchedule(room, remaining);
        broadcastUnoRoomState(room);
      }
      return true;
    }

    default:
      return false;
  }
}

// Sweep expired waiting UNO rooms periodically
setInterval(() => {
  const now = Date.now();
  for (const room of unoRoomsById.values()) {
    if (room.status === 'waiting' && now > room.expiresAt) {
      cancelWaitingUnoRoom(
        room,
        'expired',
        'Срок ожидания комнаты UNO истёк.',
      );
    }
  }
}, 5000);
