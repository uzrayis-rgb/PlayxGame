import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AchievementItem,
  AdminChannelConfig,
  AdminSubscriptionConfig,
  AppNotification,
  CheckersPlayMode,
  FriendInfo,
  FriendRequestInfo,
  GameModuleId,
  LeaderboardCategory,
  LeaderboardEntry,
  LeaderboardResponse,
  MatchRecord,
  PlayerSearchResult,
  UserProfile,
} from '../src/shared/types.ts';
import type { MoveHistoryEntry, PlayerColor } from '../src/shared/checkersEngine.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'playx.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    player_id TEXT PRIMARY KEY,
    public_id TEXT UNIQUE NOT NULL,
    telegram_id INTEGER UNIQUE,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    avatar_url TEXT,
    profile_customized INTEGER NOT NULL DEFAULT 0,
    is_telegram_verified INTEGER NOT NULL DEFAULT 0,
    is_bot INTEGER NOT NULL DEFAULT 0,
    rating INTEGER NOT NULL DEFAULT 1200,
    total_games INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    draws INTEGER NOT NULL DEFAULT 0,
    best_streak INTEGER NOT NULL DEFAULT 0,
    current_streak INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    white_player_id TEXT NOT NULL,
    white_name TEXT NOT NULL,
    black_player_id TEXT NOT NULL,
    black_name TEXT NOT NULL,
    winner TEXT NOT NULL,
    win_reason TEXT NOT NULL,
    white_rating_before INTEGER NOT NULL,
    white_rating_after INTEGER NOT NULL,
    black_rating_before INTEGER NOT NULL,
    black_rating_after INTEGER NOT NULL,
    total_moves INTEGER NOT NULL,
    duration_sec INTEGER NOT NULL,
    moves_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rating_transactions (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL,
    player_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    rating_before INTEGER NOT NULL,
    delta INTEGER NOT NULL,
    rating_after INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(match_id, player_id, reason)
  );

  CREATE TABLE IF NOT EXISTS friendships (
    user_a TEXT NOT NULL,
    user_b TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_a, user_b)
  );

  CREATE TABLE IF NOT EXISTS friend_requests (
    id TEXT PRIMARY KEY,
    from_player_id TEXT NOT NULL,
    to_player_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    data_json TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS subscription_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 1,
    required_count INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS subscription_channels (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    logo_url TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_credentials (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    password_hash TEXT NOT NULL,
    claimed_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS subscription_verifications (
    player_id TEXT PRIMARY KEY,
    is_subscribed INTEGER NOT NULL DEFAULT 0,
    verified_channels_json TEXT NOT NULL DEFAULT '[]',
    checked_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_users_rating ON users (rating DESC, wins DESC);
  CREATE INDEX IF NOT EXISTS idx_users_username ON users (username COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_matches_players ON matches (white_player_id, black_player_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_matches_created ON matches (created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_rating_tx_player ON rating_transactions (player_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_friend_req_to ON friend_requests (to_player_id, status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_friend_req_from ON friend_requests (from_player_id, status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_notif_player ON notifications (player_id, is_read, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_sub_channels_order ON subscription_channels (sort_order ASC, created_at ASC);
`);

// Ensure subscription settings row exists without ever hardcoding or overwriting channels
const existingSettingsRow = db
  .prepare('SELECT id FROM subscription_settings WHERE id = 1')
  .get() as { id: number } | undefined;
if (!existingSettingsRow) {
  const seedNow = new Date().toISOString();
  db.prepare(
    `INSERT INTO subscription_settings (id, enabled, required_count, updated_at)
     VALUES (1, 1, 1, ?)`,
  ).run(seedNow);
}

// Safe additive migration for existing SQLite databases
const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
const existingColNames = new Set(userCols.map((c) => c.name));
if (!existingColNames.has('bio')) {
  db.exec(`ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''`);
}
if (!existingColNames.has('profile_customized')) {
  db.exec(`ALTER TABLE users ADD COLUMN profile_customized INTEGER NOT NULL DEFAULT 0`);
}
if (!existingColNames.has('is_telegram_verified')) {
  db.exec(`ALTER TABLE users ADD COLUMN is_telegram_verified INTEGER NOT NULL DEFAULT 0`);
}
if (!existingColNames.has('is_bot')) {
  db.exec(`ALTER TABLE users ADD COLUMN is_bot INTEGER NOT NULL DEFAULT 0`);
}

// Remove leftover synthetic test harness users/matches and legacy hardcoded placeholder channels once
db.exec(`
  DELETE FROM subscription_channels
  WHERE (id = 'ch_playx_news' AND chat_id = '@playxgame_news')
     OR (id = 'ch_playx_club' AND chat_id = '@playxgame_club');

  DELETE FROM matches
  WHERE white_player_id LIKE 'stress_%' OR black_player_id LIKE 'stress_%'
     OR white_player_id LIKE 'dbg_%' OR black_player_id LIKE 'dbg_%'
     OR white_player_id LIKE 'e2e_%' OR black_player_id LIKE 'e2e_%'
     OR white_player_id LIKE 'test_%' OR black_player_id LIKE 'test_%';

  DELETE FROM friendships
  WHERE user_a LIKE 'stress_%' OR user_b LIKE 'stress_%'
     OR user_a LIKE 'dbg_%' OR user_b LIKE 'dbg_%'
     OR user_a LIKE 'e2e_%' OR user_b LIKE 'e2e_%'
     OR user_a LIKE 'test_%' OR user_b LIKE 'test_%';

  DELETE FROM friend_requests
  WHERE from_player_id LIKE 'stress_%' OR to_player_id LIKE 'stress_%'
     OR from_player_id LIKE 'dbg_%' OR to_player_id LIKE 'dbg_%'
     OR from_player_id LIKE 'e2e_%' OR to_player_id LIKE 'e2e_%'
     OR from_player_id LIKE 'test_%' OR to_player_id LIKE 'test_%';

  DELETE FROM notifications
  WHERE player_id LIKE 'stress_%' OR player_id LIKE 'dbg_%'
     OR player_id LIKE 'e2e_%' OR player_id LIKE 'test_%';

  DELETE FROM subscription_verifications
  WHERE player_id LIKE 'stress_%' OR player_id LIKE 'dbg_%'
     OR player_id LIKE 'e2e_%' OR player_id LIKE 'test_%';

  DELETE FROM users
  WHERE player_id LIKE 'stress_%'
     OR player_id LIKE 'dbg_%'
     OR player_id LIKE 'e2e_%'
     OR player_id LIKE 'test_%'
     OR player_id LIKE 'bot_%';
`);

interface UserRow {
  player_id: string;
  public_id: string;
  telegram_id: number | null;
  username: string;
  display_name: string;
  bio: string;
  avatar_url: string | null;
  profile_customized: number;
  is_telegram_verified: number;
  is_bot: number;
  rating: number;
  total_games: number;
  wins: number;
  losses: number;
  draws: number;
  best_streak: number;
  current_streak: number;
  created_at: string;
}

interface MatchRow {
  id: string;
  game_id: string;
  mode: string;
  white_player_id: string;
  white_name: string;
  black_player_id: string;
  black_name: string;
  winner: string;
  win_reason: string;
  white_rating_before: number;
  white_rating_after: number;
  black_rating_before: number;
  black_rating_after: number;
  total_moves: number;
  duration_sec: number;
  created_at: string;
}

function normalizePair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

// Only cryptographically verified human Telegram users may appear in rankings
const VERIFIED_HUMAN_SQL = `
  is_telegram_verified = 1
  AND is_bot = 0
  AND telegram_id IS NOT NULL
  AND telegram_id > 0
  AND player_id LIKE 'tg_%'
  AND player_id NOT LIKE 'bot_%'
  AND player_id NOT LIKE 'guest_%'
  AND player_id NOT LIKE 'test_%'
  AND player_id NOT LIKE 'e2e_%'
  AND player_id NOT LIKE 'stress_%'
  AND player_id NOT LIKE 'dbg_%'
`;

function isVerifiedHumanRow(row: Pick<UserRow, 'player_id' | 'telegram_id' | 'is_telegram_verified' | 'is_bot'>): boolean {
  return (
    row.is_telegram_verified === 1 &&
    row.is_bot === 0 &&
    typeof row.telegram_id === 'number' &&
    row.telegram_id > 0 &&
    row.player_id.startsWith('tg_')
  );
}

export function getUserGlobalRank(playerId: string): number {
  const user = db
    .prepare(
      'SELECT player_id, telegram_id, is_telegram_verified, is_bot, rating, wins, total_games, created_at FROM users WHERE player_id = ?',
    )
    .get(playerId) as
    | {
        player_id: string;
        telegram_id: number | null;
        is_telegram_verified: number;
        is_bot: number;
        rating: number;
        wins: number;
        total_games: number;
        created_at: string;
      }
    | undefined;
  if (!user || !isVerifiedHumanRow(user)) return 0;

  const row = db
    .prepare(
      `SELECT COUNT(*) AS ahead
       FROM users
       WHERE ${VERIFIED_HUMAN_SQL}
         AND (
           rating > ?
           OR (rating = ? AND wins > ?)
           OR (rating = ? AND wins = ? AND total_games > ?)
           OR (rating = ? AND wins = ? AND total_games = ? AND created_at < ?)
         )`,
    )
    .get(
      user.rating,
      user.rating,
      user.wins,
      user.rating,
      user.wins,
      user.total_games,
      user.rating,
      user.wins,
      user.total_games,
      user.created_at,
    ) as { ahead: number } | undefined;

  return (row?.ahead ?? 0) + 1;
}

export function getFriendIds(playerId: string): string[] {
  const rows = db
    .prepare(
      `SELECT CASE WHEN user_a = ? THEN user_b ELSE user_a END AS friend_id
       FROM friendships
       WHERE user_a = ? OR user_b = ?`,
    )
    .all(playerId, playerId, playerId) as Array<{ friend_id: string }>;
  return rows.map((r) => r.friend_id);
}

export function computeUserAchievements(
  row: Pick<UserRow, 'total_games' | 'wins' | 'best_streak' | 'rating'>,
  friendsCount: number,
): AchievementItem[] {
  return [
    {
      id: 'first_win',
      title: 'Первая победа',
      description: 'Выиграйте свою первую партию в PLAYX GAME.',
      unlocked: row.wins >= 1,
      progress: Math.min(row.wins, 1),
      target: 1,
      tier: 'bronze',
    },
    {
      id: 'ten_games',
      title: 'Боевое крещение',
      description: 'Сыграйте 10 официальных или тренировочных партий.',
      unlocked: row.total_games >= 10,
      progress: Math.min(row.total_games, 10),
      target: 10,
      tier: 'bronze',
    },
    {
      id: 'streak_3',
      title: 'Хет-трик',
      description: 'Одержите 3 победы подряд без поражений.',
      unlocked: row.best_streak >= 3,
      progress: Math.min(row.best_streak, 3),
      target: 3,
      tier: 'silver',
    },
    {
      id: 'elo_1300',
      title: 'Кандидат арены',
      description: 'Поднимите серверный рейтинг до 1300 ELO.',
      unlocked: row.rating >= 1300,
      progress: Math.min(row.rating, 1300),
      target: 1300,
      tier: 'silver',
    },
    {
      id: 'social_player',
      title: 'Командный игрок',
      description: 'Добавьте хотя бы одного друга для совместных партий.',
      unlocked: friendsCount >= 1,
      progress: Math.min(friendsCount, 1),
      target: 1,
      tier: 'bronze',
    },
    {
      id: 'master_25',
      title: 'Гроссмейстер PLAYX',
      description: 'Одержите 25 побед на платформе.',
      unlocked: row.wins >= 25,
      progress: Math.min(row.wins, 25),
      target: 25,
      tier: 'gold',
    },
  ];
}

function rowToUserProfile(
  row: UserRow,
  isTelegramVerified?: boolean,
): UserProfile {
  const winRate =
    row.total_games > 0 ? Math.round((row.wins / row.total_games) * 100) : 0;
  const globalRank = getUserGlobalRank(row.player_id);
  const friendsCount = getFriendIds(row.player_id).length;
  const verified =
    typeof isTelegramVerified === 'boolean'
      ? isTelegramVerified && row.is_telegram_verified === 1
      : row.is_telegram_verified === 1;

  return {
    playerId: row.player_id,
    publicId: row.public_id,
    telegramId: row.telegram_id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio ?? '',
    avatarUrl: row.avatar_url,
    rating: row.rating,
    globalRank,
    totalGames: row.total_games,
    wins: row.wins,
    losses: row.losses,
    draws: row.draws,
    winRate,
    bestStreak: row.best_streak,
    currentStreak: row.current_streak,
    isTelegramVerified: verified,
    achievements: computeUserAchievements(row, friendsCount),
  };
}

function makePublicId(playerId: string): string {
  let hash = 2166136261;
  for (let i = 0; i < playerId.length; i++) {
    hash ^= playerId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const num = (Math.abs(hash) % 900000) + 100000;
  return `PX-${num}`;
}

export function upsertUser(input: {
  playerId: string;
  telegramId: number | null;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isTelegramVerified: boolean;
}): UserProfile {
  const now = new Date().toISOString();
  const verifiedInt = input.isTelegramVerified ? 1 : 0;
  const existing = db
    .prepare('SELECT * FROM users WHERE player_id = ?')
    .get(input.playerId) as UserRow | undefined;

  if (existing) {
    if (existing.profile_customized) {
      db.prepare(
        `UPDATE users
         SET telegram_id = COALESCE(?, telegram_id),
             is_telegram_verified = CASE WHEN ? = 1 THEN 1 ELSE is_telegram_verified END,
             updated_at = ?
         WHERE player_id = ?`,
      ).run(input.telegramId, verifiedInt, now, input.playerId);
    } else {
      db.prepare(
        `UPDATE users
         SET username = ?,
             display_name = ?,
             avatar_url = COALESCE(avatar_url, ?),
             telegram_id = COALESCE(?, telegram_id),
             is_telegram_verified = CASE WHEN ? = 1 THEN 1 ELSE is_telegram_verified END,
             updated_at = ?
         WHERE player_id = ?`,
      ).run(
        input.username,
        input.displayName,
        input.avatarUrl,
        input.telegramId,
        verifiedInt,
        now,
        input.playerId,
      );
    }

    const updated = db
      .prepare('SELECT * FROM users WHERE player_id = ?')
      .get(input.playerId) as unknown as UserRow;
    return rowToUserProfile(updated, input.isTelegramVerified);
  }

  let publicId = makePublicId(input.playerId);
  const conflict = db
    .prepare('SELECT 1 FROM users WHERE public_id = ?')
    .get(publicId);
  if (conflict) {
    publicId = `PX-${Math.floor(100000 + Math.random() * 899999)}`;
  }

  db.prepare(
    `INSERT INTO users (
      player_id, public_id, telegram_id, username, display_name, bio, avatar_url, profile_customized,
      is_telegram_verified, is_bot,
      rating, total_games, wins, losses, draws, best_streak, current_streak, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, '', ?, 0, ?, 0, 1200, 0, 0, 0, 0, 0, 0, ?, ?)`,
  ).run(
    input.playerId,
    publicId,
    input.telegramId,
    input.username,
    input.displayName,
    input.avatarUrl,
    verifiedInt,
    now,
    now,
  );

  const created = db
    .prepare('SELECT * FROM users WHERE player_id = ?')
    .get(input.playerId) as unknown as UserRow;
  return rowToUserProfile(created, input.isTelegramVerified);
}

export function getUserById(
  playerId: string,
  isTelegramVerified?: boolean,
): UserProfile | null {
  const row = db
    .prepare('SELECT * FROM users WHERE player_id = ?')
    .get(playerId) as UserRow | undefined;
  return row ? rowToUserProfile(row, isTelegramVerified) : null;
}

const ALLOWED_AVATAR_PRESETS = new Set([
  'preset:crown',
  'preset:knight',
  'preset:flame',
  'preset:cyber',
  'preset:star',
  'preset:shield',
]);

export function sanitizeAvatarUrl(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (ALLOWED_AVATAR_PRESETS.has(trimmed)) return trimmed;
  if (/^https:\/\/[^\s<>"']{5,300}$/i.test(trimmed)) return trimmed;
  return undefined;
}

export function updateUserProfile(
  playerId: string,
  isTelegramVerified: boolean,
  updates: {
    displayName?: unknown;
    username?: unknown;
    bio?: unknown;
    avatarUrl?: unknown;
  },
): UserProfile {
  const existing = db
    .prepare('SELECT * FROM users WHERE player_id = ?')
    .get(playerId) as UserRow | undefined;
  if (!existing) {
    throw new Error('Профиль игрока не найден');
  }

  let nextDisplayName = existing.display_name;
  if (typeof updates.displayName === 'string') {
    const clean = updates.displayName.replace(/\s+/g, ' ').trim();
    if (clean.length < 2 || clean.length > 32) {
      throw new Error('Имя должно содержать от 2 до 32 символов');
    }
    nextDisplayName = clean;
  }

  let nextUsername = existing.username;
  if (typeof updates.username === 'string') {
    const cleanUser = updates.username.replace(/^@+/, '').trim();
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(cleanUser)) {
      throw new Error('Никнейм: 3–24 латинских символа, цифры или _');
    }
    const taken = db
      .prepare(
        'SELECT player_id FROM users WHERE LOWER(username) = LOWER(?) AND player_id != ?',
      )
      .get(cleanUser, playerId) as { player_id: string } | undefined;
    if (taken) {
      throw new Error('Этот никнейм уже занят другим игроком');
    }
    nextUsername = cleanUser;
  }

  let nextBio = existing.bio ?? '';
  if (typeof updates.bio === 'string') {
    nextBio = updates.bio.replace(/\s+/g, ' ').trim().slice(0, 140);
  }

  const parsedAvatar = sanitizeAvatarUrl(updates.avatarUrl);
  const nextAvatar =
    parsedAvatar !== undefined ? parsedAvatar : existing.avatar_url;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE users
     SET display_name = ?, username = ?, bio = ?, avatar_url = ?, profile_customized = 1, updated_at = ?
     WHERE player_id = ?`,
  ).run(nextDisplayName, nextUsername, nextBio, nextAvatar, now, playerId);

  const updated = db
    .prepare('SELECT * FROM users WHERE player_id = ?')
    .get(playerId) as unknown as UserRow;
  return rowToUserProfile(updated, isTelegramVerified);
}

function rowToLeaderboardEntry(
  row: UserRow,
  rank: number,
  globalRank: number,
  isOnline: (playerId: string) => boolean,
  weeklyStats?: { weeklyPoints: number; weeklyWins: number },
): LeaderboardEntry {
  const winRate =
    row.total_games > 0 ? Math.round((row.wins / row.total_games) * 100) : 0;
  return {
    rank,
    globalRank,
    playerId: row.player_id,
    publicId: row.public_id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    rating: row.rating,
    wins: row.wins,
    totalGames: row.total_games,
    winRate,
    online: isOnline(row.player_id),
    weeklyPoints: weeklyStats?.weeklyPoints,
    weeklyWins: weeklyStats?.weeklyWins,
  };
}

export function getTopLeaderboard(
  limit = 3,
  isOnline: (playerId: string) => boolean = () => false,
): LeaderboardEntry[] {
  const rows = db
    .prepare(
      `SELECT *
       FROM users
       WHERE ${VERIFIED_HUMAN_SQL}
       ORDER BY rating DESC, wins DESC, total_games DESC, created_at ASC
       LIMIT ?`,
    )
    .all(limit) as unknown as UserRow[];

  return rows.map((row, idx) =>
    rowToLeaderboardEntry(row, idx + 1, idx + 1, isOnline),
  );
}

export function getLeaderboardByCategory(
  category: LeaderboardCategory,
  currentPlayerId: string,
  isOnline: (playerId: string) => boolean = () => false,
  limit = 100,
): LeaderboardResponse {
  if (category === 'global') {
    const rows = db
      .prepare(
        `SELECT *
         FROM users
         WHERE ${VERIFIED_HUMAN_SQL}
         ORDER BY rating DESC, wins DESC, total_games DESC, created_at ASC
         LIMIT ?`,
      )
      .all(limit) as unknown as UserRow[];

    const entries = rows.map((row, idx) =>
      rowToLeaderboardEntry(row, idx + 1, idx + 1, isOnline),
    );

    let currentUser =
      entries.find((e) => e.playerId === currentPlayerId) ?? null;

    if (!currentUser) {
      const me = db
        .prepare(`SELECT * FROM users WHERE player_id = ? AND ${VERIFIED_HUMAN_SQL}`)
        .get(currentPlayerId) as UserRow | undefined;
      if (me) {
        const gRank = getUserGlobalRank(me.player_id);
        currentUser = rowToLeaderboardEntry(me, gRank, gRank, isOnline);
      }
    }

    return { category: 'global', entries, currentUser };
  }

  if (category === 'friends') {
    const friendIds = getFriendIds(currentPlayerId);
    const ids = Array.from(new Set([currentPlayerId, ...friendIds]));
    const placeholders = ids.map(() => '?').join(',');
    const rows = db
      .prepare(
        `SELECT *
         FROM users
         WHERE player_id IN (${placeholders})
           AND ${VERIFIED_HUMAN_SQL}
         ORDER BY rating DESC, wins DESC, total_games DESC, created_at ASC`,
      )
      .all(...ids) as unknown as UserRow[];

    const entries = rows.map((row, idx) =>
      rowToLeaderboardEntry(
        row,
        idx + 1,
        getUserGlobalRank(row.player_id),
        isOnline,
      ),
    );
    const currentUser =
      entries.find((e) => e.playerId === currentPlayerId) ?? null;
    return { category: 'friends', entries, currentUser };
  }

  // Weekly ranking: last 7 days aggregated from real verified human matches
  const cutoffIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const weeklyRows = db
    .prepare(
      `SELECT white_player_id, black_player_id, winner,
              white_rating_before, white_rating_after,
              black_rating_before, black_rating_after
       FROM matches
       WHERE created_at >= ?
         AND total_moves >= 1`,
    )
    .all(cutoffIso) as Array<{
    white_player_id: string;
    black_player_id: string;
    winner: string;
    white_rating_before: number;
    white_rating_after: number;
    black_rating_before: number;
    black_rating_after: number;
  }>;

  const weeklyMap = new Map<
    string,
    { weeklyWins: number; weeklyGames: number; weeklyPoints: number }
  >();

  const bump = (
    pid: string,
    won: boolean,
    drew: boolean,
    eloDelta: number,
  ) => {
    if (!pid.startsWith('tg_') || pid.startsWith('bot_')) return;
    const curr = weeklyMap.get(pid) ?? {
      weeklyWins: 0,
      weeklyGames: 0,
      weeklyPoints: 0,
    };
    curr.weeklyGames += 1;
    if (won) curr.weeklyWins += 1;
    curr.weeklyPoints +=
      (won ? 25 : drew ? 10 : 4) + Math.max(0, eloDelta);
    weeklyMap.set(pid, curr);
  };

  for (const m of weeklyRows) {
    bump(
      m.white_player_id,
      m.winner === 'white',
      m.winner === 'draw',
      m.white_rating_after - m.white_rating_before,
    );
    bump(
      m.black_player_id,
      m.winner === 'black',
      m.winner === 'draw',
      m.black_rating_after - m.black_rating_before,
    );
  }

  const allUsers = db
    .prepare(
      `SELECT *
       FROM users
       WHERE ${VERIFIED_HUMAN_SQL}
       ORDER BY rating DESC, wins DESC, total_games DESC, created_at ASC`,
    )
    .all() as unknown as UserRow[];

  const sortedWeekly = allUsers
    .map((u, globalIdx) => {
      const w = weeklyMap.get(u.player_id) ?? {
        weeklyWins: 0,
        weeklyGames: 0,
        weeklyPoints: 0,
      };
      return { user: u, globalRank: globalIdx + 1, w };
    })
    .sort((a, b) => {
      if (b.w.weeklyPoints !== a.w.weeklyPoints) {
        return b.w.weeklyPoints - a.w.weeklyPoints;
      }
      if (b.w.weeklyWins !== a.w.weeklyWins) {
        return b.w.weeklyWins - a.w.weeklyWins;
      }
      if (b.user.rating !== a.user.rating) {
        return b.user.rating - a.user.rating;
      }
      return b.user.wins - a.user.wins;
    });

  const entries = sortedWeekly
    .slice(0, limit)
    .map((item, idx) =>
      rowToLeaderboardEntry(item.user, idx + 1, item.globalRank, isOnline, {
        weeklyPoints: item.w.weeklyPoints,
        weeklyWins: item.w.weeklyWins,
      }),
    );

  const meIdx = sortedWeekly.findIndex(
    (item) => item.user.player_id === currentPlayerId,
  );
  const currentUser =
    meIdx >= 0
      ? rowToLeaderboardEntry(
          sortedWeekly[meIdx].user,
          meIdx + 1,
          sortedWeekly[meIdx].globalRank,
          isOnline,
          {
            weeklyPoints: sortedWeekly[meIdx].w.weeklyPoints,
            weeklyWins: sortedWeekly[meIdx].w.weeklyWins,
          },
        )
      : null;

  return { category: 'weekly', entries, currentUser };
}

export function getFriendsList(
  playerId: string,
  isOnline: (id: string) => boolean,
): FriendInfo[] {
  const friendIds = getFriendIds(playerId);
  if (friendIds.length === 0) return [];
  const placeholders = friendIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT *
       FROM users
       WHERE player_id IN (${placeholders})
       ORDER BY rating DESC, wins DESC`,
    )
    .all(...friendIds) as unknown as UserRow[];

  return rows
    .map((row) => {
      const winRate =
        row.total_games > 0
          ? Math.round((row.wins / row.total_games) * 100)
          : 0;
      return {
        playerId: row.player_id,
        publicId: row.public_id,
        username: row.username,
        displayName: row.display_name,
        avatarUrl: row.avatar_url,
        rating: row.rating,
        globalRank: getUserGlobalRank(row.player_id),
        wins: row.wins,
        totalGames: row.total_games,
        winRate,
        online: isOnline(row.player_id),
      };
    })
    .sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return b.rating - a.rating;
    });
}

export function getFriendRequests(playerId: string): {
  incoming: FriendRequestInfo[];
  outgoing: FriendRequestInfo[];
} {
  const rows = db
    .prepare(
      `SELECT r.id, r.from_player_id, r.to_player_id, r.status, r.created_at,
              fu.public_id AS from_public_id, fu.username AS from_username,
              fu.display_name AS from_display_name, fu.avatar_url AS from_avatar_url, fu.rating AS from_rating,
              tu.public_id AS to_public_id, tu.username AS to_username,
              tu.display_name AS to_display_name, tu.avatar_url AS to_avatar_url, tu.rating AS to_rating
       FROM friend_requests r
       JOIN users fu ON fu.player_id = r.from_player_id
       JOIN users tu ON tu.player_id = r.to_player_id
       WHERE r.status = 'pending' AND (r.to_player_id = ? OR r.from_player_id = ?)
       ORDER BY r.created_at DESC`,
    )
    .all(playerId, playerId) as Array<{
    id: string;
    from_player_id: string;
    to_player_id: string;
    status: 'pending' | 'accepted' | 'rejected';
    created_at: string;
    from_public_id: string;
    from_username: string;
    from_display_name: string;
    from_avatar_url: string | null;
    from_rating: number;
    to_public_id: string;
    to_username: string;
    to_display_name: string;
    to_avatar_url: string | null;
    to_rating: number;
  }>;

  const mapped: FriendRequestInfo[] = rows.map((r) => ({
    id: r.id,
    fromPlayerId: r.from_player_id,
    fromPublicId: r.from_public_id,
    fromUsername: r.from_username,
    fromDisplayName: r.from_display_name,
    fromAvatarUrl: r.from_avatar_url,
    fromRating: r.from_rating,
    toPlayerId: r.to_player_id,
    toPublicId: r.to_public_id,
    toUsername: r.to_username,
    toDisplayName: r.to_display_name,
    toAvatarUrl: r.to_avatar_url,
    toRating: r.to_rating,
    status: r.status,
    createdAt: r.created_at,
  }));

  return {
    incoming: mapped.filter((r) => r.toPlayerId === playerId),
    outgoing: mapped.filter((r) => r.fromPlayerId === playerId),
  };
}

export function getPendingIncomingCount(playerId: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM friend_requests WHERE to_player_id = ? AND status = 'pending'`,
    )
    .get(playerId) as { cnt: number } | undefined;
  return row?.cnt ?? 0;
}

export function searchPlayers(
  query: string,
  currentPlayerId: string,
  isOnline: (id: string) => boolean,
): PlayerSearchResult[] {
  const clean = query.replace(/^@+/, '').trim();
  if (clean.length < 1) return [];

  const likePattern = `%${clean}%`;
  const rows = db
    .prepare(
      `SELECT *
       FROM users
       WHERE player_id != ?
         AND ${VERIFIED_HUMAN_SQL}
         AND (
           username LIKE ? COLLATE NOCASE
           OR display_name LIKE ? COLLATE NOCASE
           OR public_id LIKE ? COLLATE NOCASE
         )
       ORDER BY rating DESC, wins DESC
       LIMIT 20`,
    )
    .all(currentPlayerId, likePattern, likePattern, likePattern) as unknown as UserRow[];

  const friendSet = new Set(getFriendIds(currentPlayerId));
  const pendingRows = db
    .prepare(
      `SELECT from_player_id, to_player_id
       FROM friend_requests
       WHERE status = 'pending' AND (from_player_id = ? OR to_player_id = ?)`,
    )
    .all(currentPlayerId, currentPlayerId) as Array<{
    from_player_id: string;
    to_player_id: string;
  }>;

  const outgoingSet = new Set(
    pendingRows
      .filter((r) => r.from_player_id === currentPlayerId)
      .map((r) => r.to_player_id),
  );
  const incomingSet = new Set(
    pendingRows
      .filter((r) => r.to_player_id === currentPlayerId)
      .map((r) => r.from_player_id),
  );

  return rows.map((row) => {
    const winRate =
      row.total_games > 0 ? Math.round((row.wins / row.total_games) * 100) : 0;
    let relationship: PlayerSearchResult['relationship'] = 'none';
    if (friendSet.has(row.player_id)) relationship = 'friend';
    else if (outgoingSet.has(row.player_id)) relationship = 'outgoing_pending';
    else if (incomingSet.has(row.player_id)) relationship = 'incoming_pending';

    return {
      playerId: row.player_id,
      publicId: row.public_id,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      rating: row.rating,
      globalRank: getUserGlobalRank(row.player_id),
      wins: row.wins,
      totalGames: row.total_games,
      winRate,
      online: isOnline(row.player_id),
      relationship,
    };
  });
}

export function createNotification(params: {
  playerId: string;
  type: AppNotification['type'];
  title: string;
  message: string;
  data?: AppNotification['data'];
}): AppNotification {
  const id = `ntf_${crypto.randomUUID()}`;
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO notifications (id, player_id, type, title, message, data_json, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
  ).run(
    id,
    params.playerId,
    params.type,
    params.title,
    params.message,
    params.data ? JSON.stringify(params.data) : null,
    createdAt,
  );

  return {
    id,
    type: params.type,
    title: params.title,
    message: params.message,
    read: false,
    createdAt,
    data: params.data,
  };
}

export function getNotifications(
  playerId: string,
  limit = 30,
): AppNotification[] {
  const rows = db
    .prepare(
      `SELECT id, type, title, message, data_json, is_read, created_at
       FROM notifications
       WHERE player_id = ?
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .all(playerId, limit) as Array<{
    id: string;
    type: AppNotification['type'];
    title: string;
    message: string;
    data_json: string | null;
    is_read: number;
    created_at: string;
  }>;

  return rows.map((r) => {
    let data: AppNotification['data'];
    if (r.data_json) {
      try {
        data = JSON.parse(r.data_json) as AppNotification['data'];
      } catch {
        data = undefined;
      }
    }
    return {
      id: r.id,
      type: r.type,
      title: r.title,
      message: r.message,
      read: Boolean(r.is_read),
      createdAt: r.created_at,
      data,
    };
  });
}

export function getUnreadNotificationsCount(playerId: string): number {
  const row = db
    .prepare(
      'SELECT COUNT(*) AS cnt FROM notifications WHERE player_id = ? AND is_read = 0',
    )
    .get(playerId) as { cnt: number } | undefined;
  return row?.cnt ?? 0;
}

export function markNotificationsRead(playerId: string, id?: string): void {
  if (id) {
    db.prepare(
      'UPDATE notifications SET is_read = 1 WHERE player_id = ? AND id = ?',
    ).run(playerId, id);
  } else {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE player_id = ?').run(
      playerId,
    );
  }
}

export function sendFriendRequest(
  fromPlayerId: string,
  toPlayerId: string,
): {
  request: FriendRequestInfo;
  notification: AppNotification;
} {
  if (fromPlayerId === toPlayerId) {
    throw new Error('Нельзя добавить себя в друзья');
  }
  const fromUser = db
    .prepare('SELECT * FROM users WHERE player_id = ?')
    .get(fromPlayerId) as UserRow | undefined;
  const toUser = db
    .prepare('SELECT * FROM users WHERE player_id = ?')
    .get(toPlayerId) as UserRow | undefined;

  if (!fromUser || !toUser || toPlayerId.startsWith('bot_')) {
    throw new Error('Игрок не найден');
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const [uA, uB] = normalizePair(fromPlayerId, toPlayerId);
    const alreadyFriends = db
      .prepare('SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ?')
      .get(uA, uB);
    if (alreadyFriends) {
      throw new Error('Этот игрок уже в вашем списке друзей');
    }

    const existingReq = db
      .prepare(
        `SELECT id, from_player_id, to_player_id
         FROM friend_requests
         WHERE status = 'pending'
           AND ((from_player_id = ? AND to_player_id = ?) OR (from_player_id = ? AND to_player_id = ?))`,
      )
      .get(fromPlayerId, toPlayerId, toPlayerId, fromPlayerId) as
      | { id: string; from_player_id: string; to_player_id: string }
      | undefined;

    if (existingReq) {
      if (existingReq.from_player_id === fromPlayerId) {
        throw new Error('Заявка в друзья этому игроку уже отправлена');
      }
      throw new Error('Этот игрок уже отправил вам входящую заявку в друзья');
    }

    const reqId = `freq_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO friend_requests (id, from_player_id, to_player_id, status, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', ?, ?)`,
    ).run(reqId, fromPlayerId, toPlayerId, now, now);

    db.exec('COMMIT');

    const notification = createNotification({
      playerId: toPlayerId,
      type: 'friend_request',
      title: 'Новая заявка в друзья',
      message: `${fromUser.display_name} (@${fromUser.username}) хочет добавить вас в друзья.`,
      data: {
        requestId: reqId,
        fromPlayerId: fromUser.player_id,
        fromDisplayName: fromUser.display_name,
      },
    });

    const request: FriendRequestInfo = {
      id: reqId,
      fromPlayerId: fromUser.player_id,
      fromPublicId: fromUser.public_id,
      fromUsername: fromUser.username,
      fromDisplayName: fromUser.display_name,
      fromAvatarUrl: fromUser.avatar_url,
      fromRating: fromUser.rating,
      toPlayerId: toUser.player_id,
      toPublicId: toUser.public_id,
      toUsername: toUser.username,
      toDisplayName: toUser.display_name,
      toAvatarUrl: toUser.avatar_url,
      toRating: toUser.rating,
      status: 'pending',
      createdAt: now,
    };

    return { request, notification };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore if already committed/rolled back
    }
    throw err;
  }
}

export function respondToFriendRequest(
  requestId: string,
  currentPlayerId: string,
  accept: boolean,
): {
  status: 'accepted' | 'rejected';
  fromPlayerId: string;
  notification?: AppNotification;
} {
  db.exec('BEGIN IMMEDIATE');
  try {
    const reqRow = db
      .prepare(
        `SELECT id, from_player_id, to_player_id, status
         FROM friend_requests
         WHERE id = ?`,
      )
      .get(requestId) as
      | {
          id: string;
          from_player_id: string;
          to_player_id: string;
          status: string;
        }
      | undefined;

    if (!reqRow) {
      throw new Error('Заявка в друзья не найдена');
    }
    if (reqRow.to_player_id !== currentPlayerId) {
      throw new Error('Нет прав для ответа на эту заявку');
    }
    if (reqRow.status !== 'pending') {
      throw new Error('Заявка уже обработана');
    }

    const nextStatus = accept ? 'accepted' : 'rejected';
    const now = new Date().toISOString();

    db.prepare(
      'UPDATE friend_requests SET status = ?, updated_at = ? WHERE id = ?',
    ).run(nextStatus, now, requestId);

    if (accept) {
      const [uA, uB] = normalizePair(reqRow.from_player_id, reqRow.to_player_id);
      db.prepare(
        `INSERT OR IGNORE INTO friendships (user_a, user_b, created_at)
         VALUES (?, ?, ?)`,
      ).run(uA, uB, now);
    }

    // Mark related friend_request notification as read
    db.prepare(
      `UPDATE notifications SET is_read = 1 WHERE player_id = ? AND data_json LIKE ?`,
    ).run(currentPlayerId, `%${requestId}%`);

    db.exec('COMMIT');

    let notification: AppNotification | undefined;
    if (accept) {
      const responder = db
        .prepare('SELECT display_name, username FROM users WHERE player_id = ?')
        .get(currentPlayerId) as { display_name: string; username: string } | undefined;
      if (responder) {
        notification = createNotification({
          playerId: reqRow.from_player_id,
          type: 'friend_accepted',
          title: 'Заявка принята',
          message: `${responder.display_name} (@${responder.username}) теперь в списке ваших друзей.`,
          data: {
            fromPlayerId: currentPlayerId,
            fromDisplayName: responder.display_name,
          },
        });
      }
    }

    return {
      status: nextStatus,
      fromPlayerId: reqRow.from_player_id,
      notification,
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore
    }
    throw err;
  }
}

export function removeFriend(
  currentPlayerId: string,
  friendPlayerId: string,
): void {
  const [uA, uB] = normalizePair(currentPlayerId, friendPlayerId);
  db.prepare('DELETE FROM friendships WHERE user_a = ? AND user_b = ?').run(
    uA,
    uB,
  );
}

export function areFriends(playerA: string, playerB: string): boolean {
  const [uA, uB] = normalizePair(playerA, playerB);
  const row = db
    .prepare('SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ?')
    .get(uA, uB);
  return Boolean(row);
}

export function getPlayerMatchHistory(
  playerId: string,
  limit = 25,
): MatchRecord[] {
  const rows = db
    .prepare(
      `SELECT id, game_id, mode, white_player_id, white_name, black_player_id, black_name,
              winner, win_reason, white_rating_before, white_rating_after,
              black_rating_before, black_rating_after, total_moves, duration_sec, created_at
       FROM matches
       WHERE white_player_id = ? OR black_player_id = ?
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .all(playerId, playerId, limit) as unknown as MatchRow[];

  return rows.map((row) => ({
    id: row.id,
    gameId: row.game_id as GameModuleId,
    mode: row.mode as CheckersPlayMode,
    whitePlayerId: row.white_player_id,
    whiteName: row.white_name,
    blackPlayerId: row.black_player_id,
    blackName: row.black_name,
    winner: row.winner as PlayerColor | 'draw',
    winReason: row.win_reason,
    whiteRatingBefore: row.white_rating_before,
    whiteRatingAfter: row.white_rating_after,
    blackRatingBefore: row.black_rating_before,
    blackRatingAfter: row.black_rating_after,
    totalMoves: row.total_moves,
    durationSec: row.duration_sec,
    createdAt: row.created_at,
  }));
}

function calculateEloDelta(
  ratingA: number,
  ratingB: number,
  scoreA: number,
): number {
  const K = 32;
  const expectedA = 1 / (1 + 10 ** ((ratingB - ratingA) / 400));
  return Math.round(K * (scoreA - expectedA));
}

export function finalizeMatchInDb(params: {
  matchId: string;
  gameId: GameModuleId;
  mode: CheckersPlayMode;
  whitePlayerId: string;
  whiteName: string;
  blackPlayerId: string;
  blackName: string;
  winner: PlayerColor | 'draw';
  winReason: string;
  totalMoves: number;
  durationSec: number;
  moveHistory: MoveHistoryEntry[];
  isRanked: boolean;
}): { whiteDelta: number; blackDelta: number } {
  if (params.whitePlayerId === params.blackPlayerId) {
    throw new Error('Нельзя засчитать матч с самим собой');
  }

  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    // Idempotency guard: prevent duplicate point or match transactions
    const existingMatch = db
      .prepare(
        `SELECT white_rating_before, white_rating_after, black_rating_before, black_rating_after
         FROM matches WHERE id = ?`,
      )
      .get(params.matchId) as
      | {
          white_rating_before: number;
          white_rating_after: number;
          black_rating_before: number;
          black_rating_after: number;
        }
      | undefined;

    if (existingMatch) {
      db.exec('COMMIT');
      return {
        whiteDelta:
          existingMatch.white_rating_after - existingMatch.white_rating_before,
        blackDelta:
          existingMatch.black_rating_after - existingMatch.black_rating_before,
      };
    }

    const whiteRow = db
      .prepare('SELECT * FROM users WHERE player_id = ?')
      .get(params.whitePlayerId) as UserRow | undefined;
    const blackRow = db
      .prepare('SELECT * FROM users WHERE player_id = ?')
      .get(params.blackPlayerId) as UserRow | undefined;

    const whiteBefore = whiteRow?.rating ?? 1200;
    const blackBefore = blackRow?.rating ?? 1200;

    let whiteDelta = 0;
    let blackDelta = 0;

    // Points only change after a valid ranked game with at least 1 move played between two non-bot accounts
    const canAwardRankedPoints =
      params.isRanked &&
      params.totalMoves >= 1 &&
      Boolean(whiteRow) &&
      Boolean(blackRow) &&
      !params.whitePlayerId.startsWith('bot_') &&
      !params.blackPlayerId.startsWith('bot_');

    if (canAwardRankedPoints) {
      const scoreWhite =
        params.winner === 'white' ? 1 : params.winner === 'draw' ? 0.5 : 0;
      const scoreBlack = 1 - scoreWhite;
      whiteDelta = calculateEloDelta(whiteBefore, blackBefore, scoreWhite);
      blackDelta = calculateEloDelta(blackBefore, whiteBefore, scoreBlack);

      if (whiteBefore + whiteDelta < 400) whiteDelta = 400 - whiteBefore;
      if (blackBefore + blackDelta < 400) blackDelta = 400 - blackBefore;
    }

    const whiteAfter = Math.max(400, whiteBefore + whiteDelta);
    const blackAfter = Math.max(400, blackBefore + blackDelta);

    const updatePlayer = (
      row: UserRow | undefined,
      color: PlayerColor,
      beforeRating: number,
      afterRating: number,
    ) => {
      if (!row) return;
      const won = params.winner === color;
      const drew = params.winner === 'draw';
      const lost = !won && !drew;
      const nextStreak = won ? row.current_streak + 1 : 0;
      const nextBest = Math.max(row.best_streak, nextStreak);
      const delta = afterRating - beforeRating;

      // Record immutable rating transaction first (UNIQUE(match_id, player_id, reason) prevents duplicates)
      if (delta !== 0) {
        db.prepare(
          `INSERT INTO rating_transactions (
            id, match_id, player_id, reason, rating_before, delta, rating_after, created_at
          ) VALUES (?, ?, ?, 'match_result', ?, ?, ?, ?)`,
        ).run(
          `rtx_${crypto.randomUUID()}`,
          params.matchId,
          row.player_id,
          beforeRating,
          delta,
          afterRating,
          now,
        );
      }

      db.prepare(
        `UPDATE users
         SET rating = ?,
             total_games = total_games + 1,
             wins = wins + ?,
             losses = losses + ?,
             draws = draws + ?,
             current_streak = ?,
             best_streak = ?,
             updated_at = ?
         WHERE player_id = ?`,
      ).run(
        afterRating,
        won ? 1 : 0,
        lost ? 1 : 0,
        drew ? 1 : 0,
        nextStreak,
        nextBest,
        now,
        row.player_id,
      );
    };

    if (whiteRow) updatePlayer(whiteRow, 'white', whiteBefore, whiteAfter);
    if (blackRow) updatePlayer(blackRow, 'black', blackBefore, blackAfter);

    db.prepare(
      `INSERT INTO matches (
        id, game_id, mode, white_player_id, white_name, black_player_id, black_name,
        winner, win_reason, white_rating_before, white_rating_after,
        black_rating_before, black_rating_after, total_moves, duration_sec, moves_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      params.matchId,
      params.gameId,
      params.mode,
      params.whitePlayerId,
      params.whiteName,
      params.blackPlayerId,
      params.blackName,
      params.winner,
      params.winReason,
      whiteBefore,
      whiteAfter,
      blackBefore,
      blackAfter,
      params.totalMoves,
      params.durationSec,
      JSON.stringify(params.moveHistory),
      now,
    );

    db.exec('COMMIT');
    return {
      whiteDelta: whiteAfter - whiteBefore,
      blackDelta: blackAfter - blackBefore,
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore
    }
    throw err;
  }
}

// --- Mandatory Telegram Channel Subscription & Admin Storage ---

export function getAdminPasswordHash(): string | null {
  const row = db
    .prepare('SELECT password_hash FROM admin_credentials WHERE id = 1')
    .get() as { password_hash: string } | undefined;
  return row?.password_hash ?? null;
}

export function claimAdminPasswordHash(passwordHash: string): boolean {
  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO admin_credentials (id, password_hash, claimed_at)
       VALUES (1, ?, ?)`,
    )
    .run(passwordHash, now);
  return result.changes > 0;
}

export function normalizeTelegramChannelUrl(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new Error('Укажите ссылку на Telegram-канал');
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Укажите ссылку на Telegram-канал');
  }

  if (trimmed.startsWith('@')) {
    const handle = trimmed.slice(1).trim();
    if (!/^[a-zA-Z0-9_]{3,64}$/.test(handle)) {
      throw new Error('Некорректный @username канала');
    }
    return `https://t.me/${handle}`;
  }

  const withProto = /^t\.me\//i.test(trimmed)
    ? `https://${trimmed}`
    : trimmed.replace(/^http:\/\//i, 'https://');

  let parsed: URL;
  try {
    parsed = new URL(withProto);
  } catch {
    throw new Error('Некорректная ссылка на Telegram-канал');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    parsed.protocol !== 'https:' ||
    (host !== 't.me' && host !== 'telegram.me' && host !== 'www.t.me')
  ) {
    throw new Error('Ссылка должна вести на t.me (например, https://t.me/channel)');
  }

  return parsed.toString();
}

export function normalizeTelegramChatId(
  rawChatId: unknown,
  normalizedUrl: string,
): string {
  const str = typeof rawChatId === 'string' ? rawChatId.trim() : '';
  if (str) {
    if (/^-100\d{5,20}$/.test(str) || /^-\d{5,20}$/.test(str)) {
      return str;
    }
    const cleanHandle = str.replace(/^@+/, '');
    if (/^[a-zA-Z0-9_]{3,64}$/.test(cleanHandle)) {
      return `@${cleanHandle}`;
    }
    throw new Error(
      'Chat ID должен быть в формате @username или числового ID (-100...)',
    );
  }

  // Derive @username from public t.me/<username> URL if chatId omitted
  try {
    const parsed = new URL(normalizedUrl);
    const seg = parsed.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
    if (seg && !seg.startsWith('+') && seg !== 'joinchat' && /^[a-zA-Z0-9_]{3,64}$/.test(seg)) {
      return `@${seg}`;
    }
  } catch {
    // Ignore
  }

  throw new Error(
    'Для приватного канала (+ссылка) обязательно укажите числовой Chat ID (-100...)',
  );
}

export function sanitizeChannelLogoUrl(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (/^\/uploads\/channel-logos\/[a-z0-9-]+\.(png|jpg|webp)$/i.test(trimmed)) {
    return trimmed;
  }
  if (/^https:\/\/[^\s<>"']{5,300}$/i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

export function getSubscriptionConfig(): AdminSubscriptionConfig {
  const settings = db
    .prepare('SELECT enabled, required_count FROM subscription_settings WHERE id = 1')
    .get() as { enabled: number; required_count: number } | undefined;

  const channelRows = db
    .prepare(
      `SELECT id, title, url, chat_id, logo_url, sort_order, created_at, updated_at
       FROM subscription_channels
       ORDER BY sort_order ASC, created_at ASC`,
    )
    .all() as Array<{
    id: string;
    title: string;
    url: string;
    chat_id: string;
    logo_url: string | null;
    sort_order: number;
    created_at: string;
    updated_at: string;
  }>;

  const channels: AdminChannelConfig[] = channelRows.map((c) => ({
    id: c.id,
    title: c.title,
    url: c.url,
    chatId: c.chat_id,
    logoUrl: c.logo_url,
    sortOrder: c.sort_order,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
  }));

  return {
    enabled: Boolean(settings ? settings.enabled : 1),
    requiredCount: settings ? settings.required_count : 2,
    botConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
    channels,
  };
}

function flushDatabaseCheckpoint(): void {
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    // Ignore checkpoint errors
  }
}

export function clearSubscriptionVerifications(): void {
  db.prepare('DELETE FROM subscription_verifications').run();
}

export function updateSubscriptionSettings(params: {
  enabled?: unknown;
  requiredCount?: unknown;
}): AdminSubscriptionConfig {
  const current = getSubscriptionConfig();
  const nextEnabled =
    typeof params.enabled === 'boolean' ? params.enabled : current.enabled;
  let nextRequired = current.requiredCount;
  if (typeof params.requiredCount === 'number' && Number.isFinite(params.requiredCount)) {
    nextRequired = Math.max(0, Math.min(20, Math.floor(params.requiredCount)));
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE subscription_settings
     SET enabled = ?, required_count = ?, updated_at = ?
     WHERE id = 1`,
  ).run(nextEnabled ? 1 : 0, nextRequired, now);

  flushDatabaseCheckpoint();
  return getSubscriptionConfig();
}

/**
 * Replaces the active mandatory Telegram channel with a new channel configured by Admin.
 * Clears previous verification records so all users must be checked against the new channel.
 */
export function replacePrimarySubscriptionChannel(input: {
  title: unknown;
  url: unknown;
  chatId?: unknown;
  logoUrl?: unknown;
}): { config: AdminSubscriptionConfig; removedLogoUrls: string[] } {
  const title =
    typeof input.title === 'string'
      ? input.title.replace(/\s+/g, ' ').trim()
      : '';
  if (title.length < 2 || title.length > 64) {
    throw new Error('Название канала должно быть от 2 до 64 символов');
  }

  const url = normalizeTelegramChannelUrl(input.url);
  const chatId = normalizeTelegramChatId(input.chatId, url);
  const logoUrl = sanitizeChannelLogoUrl(input.logoUrl) ?? null;

  const existingLogos = db
    .prepare('SELECT logo_url FROM subscription_channels WHERE logo_url IS NOT NULL')
    .all() as Array<{ logo_url: string }>;

  const removedLogoUrls = existingLogos
    .map((r) => r.logo_url)
    .filter((l) => Boolean(l) && l !== logoUrl);

  const id = `ch_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM subscription_channels').run();
    db.prepare(
      `INSERT INTO subscription_channels (id, title, url, chat_id, logo_url, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(id, title, url, chatId, logoUrl, now, now);

    db.prepare(
      `UPDATE subscription_settings
       SET enabled = 1, required_count = 1, updated_at = ?
       WHERE id = 1`,
    ).run(now);

    db.prepare('DELETE FROM subscription_verifications').run();
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore
    }
    throw err;
  }

  flushDatabaseCheckpoint();
  return { config: getSubscriptionConfig(), removedLogoUrls };
}

export function createSubscriptionChannel(input: {
  title: unknown;
  url: unknown;
  chatId?: unknown;
  logoUrl?: unknown;
}): AdminChannelConfig {
  const title =
    typeof input.title === 'string'
      ? input.title.replace(/\s+/g, ' ').trim()
      : '';
  if (title.length < 2 || title.length > 64) {
    throw new Error('Название канала должно быть от 2 до 64 символов');
  }

  const url = normalizeTelegramChannelUrl(input.url);
  const chatId = normalizeTelegramChatId(input.chatId, url);
  const logoUrl = sanitizeChannelLogoUrl(input.logoUrl) ?? null;

  const maxOrderRow = db
    .prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM subscription_channels')
    .get() as { m: number } | undefined;
  const sortOrder = (maxOrderRow?.m ?? 0) + 1;

  const id = `ch_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO subscription_channels (id, title, url, chat_id, logo_url, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, title, url, chatId, logoUrl, sortOrder, now, now);

  clearSubscriptionVerifications();
  flushDatabaseCheckpoint();

  return {
    id,
    title,
    url,
    chatId,
    logoUrl,
    sortOrder,
    createdAt: now,
    updatedAt: now,
  };
}

export function updateSubscriptionChannel(
  channelId: string,
  input: {
    title?: unknown;
    url?: unknown;
    chatId?: unknown;
    logoUrl?: unknown;
  },
): { channel: AdminChannelConfig; previousLogoUrl: string | null } {
  const existing = db
    .prepare('SELECT * FROM subscription_channels WHERE id = ?')
    .get(channelId) as
    | {
        id: string;
        title: string;
        url: string;
        chat_id: string;
        logo_url: string | null;
        sort_order: number;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  if (!existing) {
    throw new Error('Канал не найден');
  }

  let nextTitle = existing.title;
  if (typeof input.title === 'string') {
    const clean = input.title.replace(/\s+/g, ' ').trim();
    if (clean.length < 2 || clean.length > 64) {
      throw new Error('Название канала должно быть от 2 до 64 символов');
    }
    nextTitle = clean;
  }

  const nextUrl =
    input.url !== undefined
      ? normalizeTelegramChannelUrl(input.url)
      : existing.url;

  const nextChatId =
    input.chatId !== undefined || input.url !== undefined
      ? normalizeTelegramChatId(
          input.chatId !== undefined ? input.chatId : existing.chat_id,
          nextUrl,
        )
      : existing.chat_id;

  const parsedLogo = sanitizeChannelLogoUrl(input.logoUrl);
  const nextLogoUrl = parsedLogo !== undefined ? parsedLogo : existing.logo_url;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE subscription_channels
     SET title = ?, url = ?, chat_id = ?, logo_url = ?, updated_at = ?
     WHERE id = ?`,
  ).run(nextTitle, nextUrl, nextChatId, nextLogoUrl, now, channelId);

  if (existing.chat_id !== nextChatId || existing.url !== nextUrl) {
    clearSubscriptionVerifications();
  }
  flushDatabaseCheckpoint();

  return {
    channel: {
      id: existing.id,
      title: nextTitle,
      url: nextUrl,
      chatId: nextChatId,
      logoUrl: nextLogoUrl,
      sortOrder: existing.sort_order,
      createdAt: existing.created_at,
      updatedAt: now,
    },
    previousLogoUrl:
      parsedLogo !== undefined && existing.logo_url !== nextLogoUrl
        ? existing.logo_url
        : null,
  };
}

export function deleteSubscriptionChannel(channelId: string): {
  deletedLogoUrl: string | null;
} {
  const existing = db
    .prepare('SELECT logo_url FROM subscription_channels WHERE id = ?')
    .get(channelId) as { logo_url: string | null } | undefined;
  if (!existing) {
    throw new Error('Канал не найден');
  }
  db.prepare('DELETE FROM subscription_channels WHERE id = ?').run(channelId);
  clearSubscriptionVerifications();
  flushDatabaseCheckpoint();
  return { deletedLogoUrl: existing.logo_url };
}

export function recordPlayerSubscriptionVerification(
  playerId: string,
  isSubscribed: boolean,
  verifiedChannelIds: string[],
): string {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO subscription_verifications (player_id, is_subscribed, verified_channels_json, checked_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(player_id) DO UPDATE SET
       is_subscribed = excluded.is_subscribed,
       verified_channels_json = excluded.verified_channels_json,
       checked_at = excluded.checked_at`,
  ).run(playerId, isSubscribed ? 1 : 0, JSON.stringify(verifiedChannelIds), now);
  return now;
}

export function isPlayerSubscriptionSatisfied(playerId: string): boolean {
  const config = getSubscriptionConfig();
  const effectiveRequired = Math.min(config.requiredCount, config.channels.length);
  if (!config.enabled || effectiveRequired <= 0 || config.channels.length === 0) {
    return true;
  }

  const row = db
    .prepare(
      'SELECT is_subscribed, verified_channels_json FROM subscription_verifications WHERE player_id = ?',
    )
    .get(playerId) as
    | { is_subscribed: number; verified_channels_json: string }
    | undefined;
  if (!row || !row.is_subscribed) return false;

  try {
    const activeIds = new Set(config.channels.map((c) => c.id));
    const verified = JSON.parse(row.verified_channels_json) as unknown;
    if (!Array.isArray(verified)) return false;
    const validMatches = verified.filter(
      (id): id is string => typeof id === 'string' && activeIds.has(id),
    );
    return validMatches.length >= effectiveRequired;
  } catch {
    return false;
  }
}

