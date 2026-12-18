import type {
  BoardState,
  MoveHistoryEntry,
  PlayerColor,
  Position,
} from './checkersEngine.ts';
import type {
  UnoBotDifficulty,
  UnoBotPersona,
  UnoCard,
  UnoColor,
  UnoDirection,
  UnoMode,
  UnoPlayerCount,
} from './unoEngine.ts';

export type GameModuleId = 'checkers' | 'mafia' | 'hidden_word' | 'uno' | 'chess';
export type GameModuleStatus = 'playable' | 'coming_soon';

export type CheckersPlayMode =
  | 'online_ranked'
  | 'online_friend'
  | 'bot'
  | 'local';

export type CheckersDifficulty = 'easy' | 'medium';

export type LeaderboardCategory = 'global' | 'friends' | 'weekly';

export interface AchievementItem {
  id: string;
  title: string;
  description: string;
  unlocked: boolean;
  progress: number;
  target: number;
  tier: 'bronze' | 'silver' | 'gold';
}

export interface ReferralInvitePreview {
  displayName: string;
  username: string;
  avatarUrl: string | null;
  joinedAt: string;
}

export interface ReferralStats {
  totalInvited: number;
  verifiedInvited: number;
  recentInvites: ReferralInvitePreview[];
}

export interface ReferralPrizesConfig {
  firstPrize: string;
  secondPrize: string;
  thirdPrize: string;
  updatedAt: string | null;
}

export interface ReferralLeaderEntry {
  rank: number;
  playerId: string;
  displayName: string;
  username: string;
  avatarUrl: string | null;
  invitedCount: number;
}

export interface ReferralCompetitionData {
  prizes: ReferralPrizesConfig;
  leaders: ReferralLeaderEntry[];
}

export interface UserProfile {
  playerId: string;
  publicId: string;
  telegramId: number | null;
  username: string;
  firstName: string;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  rating: number;
  globalRank: number;
  totalGames: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number;
  bestStreak: number;
  currentStreak: number;
  isTelegramVerified: boolean;
  welcomeShown: boolean;
  referralCode: string;
  referralLink: string;
  referredByPlayerId: string | null;
  referralStats?: ReferralStats;
  achievements?: AchievementItem[];
  unoStats?: UnoPlayerStats;
}

export interface LeaderboardEntry {
  rank: number;
  globalRank: number;
  playerId: string;
  publicId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  rating: number;
  wins: number;
  totalGames: number;
  winRate: number;
  online: boolean;
  weeklyPoints?: number;
  weeklyWins?: number;
}

export interface LeaderboardResponse {
  category: LeaderboardCategory;
  entries: LeaderboardEntry[];
  currentUser: LeaderboardEntry | null;
}

export interface FriendInfo {
  playerId: string;
  publicId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  rating: number;
  globalRank: number;
  wins: number;
  totalGames: number;
  winRate: number;
  online: boolean;
}

export interface FriendRequestInfo {
  id: string;
  fromPlayerId: string;
  fromPublicId: string;
  fromUsername: string;
  fromDisplayName: string;
  fromAvatarUrl: string | null;
  fromRating: number;
  toPlayerId: string;
  toPublicId: string;
  toUsername: string;
  toDisplayName: string;
  toAvatarUrl: string | null;
  toRating: number;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: string;
}

export interface PlayerSearchResult {
  playerId: string;
  publicId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  rating: number;
  globalRank: number;
  wins: number;
  totalGames: number;
  winRate: number;
  online: boolean;
  relationship: 'self' | 'friend' | 'outgoing_pending' | 'incoming_pending' | 'none';
}

export interface AppNotification {
  id: string;
  type: 'friend_request' | 'friend_accepted' | 'game_invite' | 'system';
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
  data?: {
    requestId?: string;
    roomCode?: string;
    unoInviteToken?: string;
    fromPlayerId?: string;
    fromDisplayName?: string;
  };
}

export interface MatchRecord {
  id: string;
  gameId: GameModuleId;
  mode: CheckersPlayMode;
  whitePlayerId: string;
  whiteName: string;
  blackPlayerId: string;
  blackName: string;
  winner: PlayerColor | 'draw';
  winReason: string;
  whiteRatingBefore: number;
  whiteRatingAfter: number;
  blackRatingBefore: number;
  blackRatingAfter: number;
  totalMoves: number;
  durationSec: number;
  createdAt: string;
}

export interface RoomPlayerInfo {
  playerId: string;
  publicId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  rating: number;
  connected: boolean;
}

export interface OnlineCheckersRoomState {
  roomId: string;
  roomCode: string;
  inviteToken: string;
  inviteUrl: string;
  gameId: 'checkers';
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
  whitePlayer: RoomPlayerInfo | null;
  blackPlayer: RoomPlayerInfo | null;
  whiteTimeMs: number;
  blackTimeMs: number;
  turnStartedAt: number | null;
  drawOfferBy: PlayerColor | null;
  rematchVotes: {
    white?: boolean;
    black?: boolean;
  };
  winner: PlayerColor | 'draw' | null;
  winReason: string | null;
  ratingDelta: {
    white: number;
    black: number;
  } | null;
  matchSeq: number;
  serverTimeMs: number;
}

export type WsClientMessage =
  | { type: 'PING' }
  | { type: 'JOIN_MATCHMAKING' }
  | { type: 'LEAVE_MATCHMAKING' }
  | { type: 'CREATE_PRIVATE_ROOM' }
  | { type: 'JOIN_PRIVATE_ROOM'; roomCode: string }
  | { type: 'JOIN_TABLE_INVITE'; inviteToken: string }
  | { type: 'CHALLENGE_FRIEND'; targetPlayerId: string }
  | { type: 'REJOIN_ROOM'; roomId: string }
  | { type: 'LEAVE_ROOM'; roomId: string }
  | {
      type: 'MAKE_MOVE';
      roomId: string;
      from: Position;
      to: Position;
      expectedMoveCount?: number;
    }
  | { type: 'RESIGN'; roomId: string }
  | { type: 'OFFER_DRAW'; roomId: string }
  | { type: 'RESPOND_DRAW'; roomId: string; accept: boolean }
  | { type: 'OFFER_REMATCH'; roomId: string }
  | { type: 'WATCH_SOZ_GAME'; gameId: string }
  | { type: 'UNWATCH_SOZ_GAME'; gameId?: string }
  | { type: 'UNO_CREATE_FRIENDS_ROOM'; playerCount: UnoPlayerCount }
  | { type: 'UNO_JOIN_FRIENDS_ROOM'; roomCode?: string; inviteToken?: string }
  | { type: 'UNO_START_FRIENDS_GAME'; roomId: string }
  | { type: 'UNO_CANCEL_ROOM'; roomId: string }
  | { type: 'UNO_JOIN_MATCHMAKING'; playerCount: UnoPlayerCount }
  | { type: 'UNO_LEAVE_MATCHMAKING' }
  | {
      type: 'UNO_CREATE_BOT_GAME';
      playerCount: UnoPlayerCount;
      difficulty: UnoBotDifficulty;
    }
  | { type: 'UNO_REJOIN_ROOM'; roomId: string }
  | { type: 'UNO_LEAVE_ROOM'; roomId: string }
  | {
      type: 'UNO_PLAY_CARD';
      roomId: string;
      cardId: string;
      chosenColor?: UnoColor;
      expectedTurnSeq?: number;
    }
  | { type: 'UNO_DRAW_CARD'; roomId: string; expectedTurnSeq?: number }
  | { type: 'UNO_PASS_TURN'; roomId: string; expectedTurnSeq?: number }
  | { type: 'UNO_CALL_UNO'; roomId: string }
  | { type: 'UNO_CATCH_UNO'; roomId: string; targetSeat: number }
  | { type: 'UNO_RESPOND_WILD4'; roomId: string; challenge: boolean }
  | { type: 'UNO_OFFER_REMATCH'; roomId: string }
  | { type: 'UNO_DECLINE_REMATCH'; roomId: string }
  | { type: 'UNO_SET_PAUSED'; roomId: string; paused: boolean }
  | { type: 'UNO_CHALLENGE_FRIEND'; targetPlayerId: string; playerCount: UnoPlayerCount };

export type WsServerMessage =
  | { type: 'PONG'; serverTimeMs: number }
  | { type: 'ONLINE_COUNT'; onlinePlayers: number }
  | { type: 'MATCHMAKING_STATUS'; searching: boolean; queueSize: number }
  | { type: 'ROOM_STATE'; room: OnlineCheckersRoomState }
  | { type: 'ROOM_CANCELLED'; roomId: string }
  | { type: 'SOZ_GAME_STATE'; room: HiddenWordPublicRoomState | null }
  | { type: 'UNO_MATCHMAKING_STATUS'; status: UnoMatchmakingStatus }
  | { type: 'UNO_ROOM_STATE'; room: UnoClientRoomState }
  | { type: 'UNO_ROOM_CANCELLED'; roomId: string; reason?: string }
  | { type: 'UNO_STATS_SYNC'; stats: UnoPlayerStats }
  | { type: 'PROFILE_SYNC'; profile: UserProfile; leaderboard: LeaderboardEntry[] }
  | { type: 'NOTIFICATION_PUSH'; notification: AppNotification }
  | { type: 'FRIEND_STATUS_CHANGED'; playerId: string; online: boolean }
  | { type: 'ERROR'; message: string };

export interface SubscriptionChannelPublic {
  id: string;
  title: string;
  url: string;
  logoUrl: string | null;
  subscribed: boolean | null;
}

export interface SubscriptionStatus {
  enabled: boolean;
  requiredCount: number;
  isSubscribed: boolean;
  botConfigured: boolean;
  telegramUserVerified: boolean;
  errorMessage: string | null;
  checkedAt: string | null;
  channels: SubscriptionChannelPublic[];
}

export interface AdminChannelConfig {
  id: string;
  title: string;
  url: string;
  chatId: string;
  logoUrl: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminSubscriptionConfig {
  enabled: boolean;
  requiredCount: number;
  botConfigured: boolean;
  channels: AdminChannelConfig[];
}

export interface AdminChannelCheckResult {
  channelId: string;
  title: string;
  chatId: string;
  ok: boolean;
  botStatus: string | null;
  error: string | null;
}

export type MafiaRole = 'don' | 'mafia' | 'commissioner' | 'doctor' | 'civilian';
export type MafiaLanguage = 'ru' | 'uz';
export type MafiaGameStatus =
  | 'registration'
  | 'night'
  | 'day_discussion'
  | 'day_voting'
  | 'day_revote'
  | 'finished'
  | 'cancelled';

export interface MafiaOverviewPlayerStat {
  telegramId: number;
  username: string;
  displayName: string;
  gamesPlayed: number;
  wins: number;
  losses: number;
  civilianWins: number;
  mafiaWins: number;
  survivedGames: number;
}

export interface MafiaOverviewData {
  botUsername: string | null;
  addToGroupUrl: string | null;
  activeGroupGamesCount: number;
  totalFinishedGamesCount: number;
  myStats: MafiaOverviewPlayerStat | null;
  topPlayers: MafiaOverviewPlayerStat[];
}

export type HiddenWordGameStatus =
  | 'registration'
  | 'active'
  | 'paused'
  | 'finished'
  | 'cancelled';

export interface HiddenWordOverviewPlayerStat {
  telegramId: number;
  username: string;
  displayName: string;
  gamesPlayed: number;
  gamesWon: number;
  roundsWon: number;
  roundsDescribed: number;
  totalPoints: number;
}

export interface HiddenWordPublicRoomPlayer {
  telegramId: number;
  username: string;
  displayName: string;
  seatNumber: number;
  score: number;
  roundsWon: number;
  active: boolean;
}

export interface HiddenWordPublicRoomState {
  gameId: string;
  chatId: number;
  chatTitle: string;
  hostTelegramId: number;
  hostName: string;
  status: HiddenWordGameStatus;
  roundNumber: number;
  describerTelegramId: number | null;
  describerName: string | null;
  wordRevealed: boolean;
  roundStartedAt: string | null;
  lastFoundWord: string | null;
  lastWinnerTelegramId: number | null;
  lastWinnerName: string | null;
  lastElapsedSec: number | null;
  players: HiddenWordPublicRoomPlayer[];
}

export interface HiddenWordOverviewData {
  botUsername: string | null;
  addToGroupUrl: string | null;
  activeGroupGamesCount: number;
  totalFinishedGamesCount: number;
  myStats: HiddenWordOverviewPlayerStat | null;
  topPlayers: HiddenWordOverviewPlayerStat[];
  activeRoom?: HiddenWordPublicRoomState | null;
  myActorId?: number;
}

export interface UnoPlayerStats {
  gamesPlayed: number;
  wins: number;
  losses: number;
  winRate: number;
  totalPoints: number;
  unoRating: number;
  currentStreak: number;
  bestStreak: number;
  bestResultPoints: number;
}

export interface UnoLeaderboardEntry {
  rank: number;
  playerId: string;
  publicId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  unoRating: number;
  wins: number;
  gamesPlayed: number;
  winRate: number;
  totalPoints: number;
  bestStreak: number;
  online: boolean;
}

export interface UnoLeaderboardResponse {
  entries: UnoLeaderboardEntry[];
  currentUser: UnoLeaderboardEntry | null;
}

export interface UnoMatchmakingStatus {
  searching: boolean;
  playerCount: UnoPlayerCount | null;
  foundCount: number;
  targetCount: UnoPlayerCount | null;
}

export interface UnoClientPlayer {
  seat: number;
  playerId: string;
  publicId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isBot: boolean;
  botPersona: UnoBotPersona | null;
  connected: boolean;
  cardCount: number;
  saidUno: boolean;
  unoCatchable: boolean;
}

export interface UnoWild4ChallengeView {
  playedBySeat: number;
  playedByName: string;
  targetSeat: number;
  targetName: string;
  previousColor: UnoColor;
  chosenColor: UnoColor;
}

export interface UnoMatchResultEntry {
  seat: number;
  playerId: string;
  displayName: string;
  isBot: boolean;
  placement: number;
  remainingCards: number;
  remainingPoints: number;
  pointsEarned: number;
  ratingDelta: number;
}

export interface UnoClientRoomState {
  roomId: string;
  roomCode: string;
  inviteToken: string;
  inviteUrl: string;
  mode: UnoMode;
  targetPlayerCount: UnoPlayerCount;
  difficulty: UnoBotDifficulty | null;
  creatorPlayerId: string;
  status: 'waiting' | 'playing' | 'finished' | 'cancelled';
  players: UnoClientPlayer[];
  mySeat: number | null;
  myHand: UnoCard[];
  topCard: UnoCard | null;
  activeColor: UnoColor;
  direction: UnoDirection;
  currentTurnSeat: number;
  drawPileCount: number;
  discardPileCount: number;
  drawnPlayableCardId: string | null;
  wild4Challenge: UnoWild4ChallengeView | null;
  thinkingSeat: number | null;
  lastActionText: string;
  lastActionType:
    | 'start'
    | 'play'
    | 'draw'
    | 'pass'
    | 'skip'
    | 'reverse'
    | 'draw2'
    | 'wild'
    | 'wild4'
    | 'challenge'
    | 'uno'
    | 'penalty'
    | 'finish';
  turnSeq: number;
  turnStartedAt: number | null;
  turnDurationMs: number;
  matchStartedAt: number | null;
  durationSec: number;
  winnerSeat: number | null;
  winnerPlayerId: string | null;
  winnerName: string | null;
  results: UnoMatchResultEntry[];
  rematchVotes: string[];
  rematchDeclinedBy: string | null;
  matchSeq: number;
  paused: boolean;
  serverTimeMs: number;
}
