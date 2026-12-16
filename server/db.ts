import crypto from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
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
  ReferralCompetitionData,
  ReferralInvitePreview,
  ReferralLeaderEntry,
  ReferralPrizesConfig,
  ReferralStats,
  UserProfile,
} from '../src/shared/types.ts';
import type { MoveHistoryEntry, PlayerColor } from '../src/shared/checkersEngine.ts';

let pool: Pool | null = null;
let schemaInitialized = false;
let schemaInitPromise: Promise<void> | null = null;
let resolvedBotUsernameCache: string | null = null;

export function setResolvedBotUsername(username: string | null | undefined): void {
  const clean = typeof username === 'string' ? username.replace(/^@+/, '').trim() : '';
  if (clean) {
    resolvedBotUsernameCache = clean;
  }
}

export function getEffectiveBotUsername(): string | null {
  if (resolvedBotUsernameCache) return resolvedBotUsernameCache;
  const fromEnv = process.env.TELEGRAM_BOT_USERNAME?.replace(/^@+/, '').trim();
  return fromEnv || null;
}

export function buildUserReferralCode(
  playerId: string,
  telegramId: number | null,
): string {
  if (telegramId && telegramId > 0) {
    return `ref_${telegramId}`;
  }
  return `ref_${playerId}`;
}

export function buildReferralLinkFromCode(
  referralCode: string,
  originFallback?: string | null,
): string {
  const botUsername = getEffectiveBotUsername();
  if (botUsername) {
    return `https://t.me/${encodeURIComponent(botUsername)}?start=${encodeURIComponent(referralCode)}`;
  }
  const cleanOrigin = originFallback ? originFallback.replace(/\/+$/, '') : '';
  if (cleanOrigin) {
    return `${cleanOrigin}/?startapp=${encodeURIComponent(referralCode)}`;
  }
  return `/?startapp=${encodeURIComponent(referralCode)}`;
}

export function buildTableInviteLink(
  inviteToken: string,
  originFallback?: string | null,
): string {
  const botUsername = getEffectiveBotUsername();
  if (botUsername) {
    return `https://t.me/${encodeURIComponent(botUsername)}?start=${encodeURIComponent(inviteToken)}`;
  }
  const cleanOrigin = originFallback ? originFallback.replace(/\/+$/, '') : '';
  if (cleanOrigin) {
    return `${cleanOrigin}/?startapp=${encodeURIComponent(inviteToken)}`;
  }
  return `/?startapp=${encodeURIComponent(inviteToken)}`;
}

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function getPool(): Pool {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required for PostgreSQL');
  }

  const isLocal =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1');

  pool = new Pool({
    connectionString,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  pool.on('error', (err) => {
    console.error('Unexpected PostgreSQL pool error:', err);
  });

  return pool;
}

async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback failure
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function checkDatabaseHealth(): Promise<boolean> {
  if (!isDatabaseConfigured()) return false;
  try {
    await getPool().query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export async function initDatabase(): Promise<void> {
  if (schemaInitialized) return;
  if (schemaInitPromise) return schemaInitPromise;

  schemaInitPromise = (async () => {
    const db = getPool();

    await db.query(`
      CREATE TABLE IF NOT EXISTS playx_users (
        player_id TEXT PRIMARY KEY,
        public_id TEXT UNIQUE NOT NULL,
        telegram_id BIGINT UNIQUE,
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

      CREATE TABLE IF NOT EXISTS playx_matches (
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

      CREATE TABLE IF NOT EXISTS playx_rating_transactions (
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

      CREATE TABLE IF NOT EXISTS playx_friendships (
        user_a TEXT NOT NULL,
        user_b TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_a, user_b)
      );

      CREATE TABLE IF NOT EXISTS playx_friend_requests (
        id TEXT PRIMARY KEY,
        from_player_id TEXT NOT NULL,
        to_player_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playx_notifications (
        id TEXT PRIMARY KEY,
        player_id TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        data_json TEXT,
        is_read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playx_subscription_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled INTEGER NOT NULL DEFAULT 1,
        required_count INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playx_subscription_channels (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        logo_url TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playx_channel_logos (
        filename TEXT PRIMARY KEY,
        mime_type TEXT NOT NULL,
        data BYTEA NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playx_admin_credentials (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        password_hash TEXT NOT NULL,
        claimed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playx_subscription_verifications (
        player_id TEXT PRIMARY KEY,
        is_subscribed INTEGER NOT NULL DEFAULT 0,
        verified_channels_json TEXT NOT NULL DEFAULT '[]',
        checked_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playx_referrals (
        id TEXT PRIMARY KEY,
        referrer_player_id TEXT NOT NULL,
        referred_player_id TEXT UNIQUE NOT NULL,
        referred_telegram_id BIGINT UNIQUE,
        referral_code TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playx_pending_referrals (
        telegram_id BIGINT PRIMARY KEY,
        referrer_player_id TEXT NOT NULL,
        referral_code TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playx_game_tables (
        table_id TEXT PRIMARY KEY,
        room_code TEXT UNIQUE NOT NULL,
        invite_token TEXT UNIQUE NOT NULL,
        game_id TEXT NOT NULL DEFAULT 'checkers',
        is_private INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'waiting',
        host_player_id TEXT NOT NULL,
        guest_player_id TEXT,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playx_pending_table_invites (
        telegram_id BIGINT PRIMARY KEY,
        table_id TEXT NOT NULL,
        invite_token TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playx_referral_prizes (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        first_prize TEXT NOT NULL DEFAULT '',
        second_prize TEXT NOT NULL DEFAULT '',
        third_prize TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_playx_users_rating ON playx_users (rating DESC, wins DESC);
      CREATE INDEX IF NOT EXISTS idx_playx_users_username_lower ON playx_users (LOWER(username));
      CREATE INDEX IF NOT EXISTS idx_playx_matches_players ON playx_matches (white_player_id, black_player_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_playx_matches_created ON playx_matches (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_playx_rating_tx_player ON playx_rating_transactions (player_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_playx_friend_req_to ON playx_friend_requests (to_player_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_playx_friend_req_from ON playx_friend_requests (from_player_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_playx_notif_player ON playx_notifications (player_id, is_read, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_playx_sub_channels_order ON playx_subscription_channels (sort_order ASC, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_playx_referrals_referrer ON playx_referrals (referrer_player_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_playx_game_tables_token ON playx_game_tables (invite_token);
      CREATE INDEX IF NOT EXISTS idx_playx_game_tables_status ON playx_game_tables (status, expires_at);
    `);

    // Safe additive column migrations for pre-existing tables
    await db.query(`
      ALTER TABLE playx_users ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT '';
      ALTER TABLE playx_users ADD COLUMN IF NOT EXISTS profile_customized INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE playx_users ADD COLUMN IF NOT EXISTS is_telegram_verified INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE playx_users ADD COLUMN IF NOT EXISTS is_bot INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE playx_users ADD COLUMN IF NOT EXISTS first_name TEXT NOT NULL DEFAULT '';
      ALTER TABLE playx_users ADD COLUMN IF NOT EXISTS welcome_shown INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE playx_users ADD COLUMN IF NOT EXISTS welcome_shown_at TEXT;
      ALTER TABLE playx_users ADD COLUMN IF NOT EXISTS referred_by_player_id TEXT;
    `);

    // Ensure subscription_settings row exists without ever hardcoding or overwriting channels
    const seedNow = new Date().toISOString();
    await db.query(
      `INSERT INTO playx_subscription_settings (id, enabled, required_count, updated_at)
       VALUES (1, 1, 1, $1)
       ON CONFLICT (id) DO NOTHING`,
      [seedNow],
    );

    // Ensure empty referral prizes row exists without any predefined prizes or overwriting admin values
    await db.query(
      `INSERT INTO playx_referral_prizes (id, first_prize, second_prize, third_prize, updated_at)
       VALUES (1, '', '', '', $1)
       ON CONFLICT (id) DO NOTHING`,
      [seedNow],
    );

    // Any in-memory game tables from a prior process lifecycle are no longer active in RAM
    await db.query(
      `UPDATE playx_game_tables
       SET status = 'expired', updated_at = $1
       WHERE status IN ('waiting', 'playing')`,
      [seedNow],
    );

    schemaInitialized = true;
  })().catch((err) => {
    schemaInitPromise = null;
    throw err;
  });

  return schemaInitPromise;
}

interface UserRow {
  player_id: string;
  public_id: string;
  telegram_id: string | number | null;
  username: string;
  first_name: string;
  display_name: string;
  bio: string;
  avatar_url: string | null;
  profile_customized: number;
  is_telegram_verified: number;
  is_bot: number;
  welcome_shown: number;
  referred_by_player_id: string | null;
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

function parseTelegramId(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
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
  AND player_id LIKE 'tg\\_%' ESCAPE '\\'
  AND player_id NOT LIKE 'bot\\_%' ESCAPE '\\'
  AND player_id NOT LIKE 'guest\\_%' ESCAPE '\\'
  AND player_id NOT LIKE 'test\\_%' ESCAPE '\\'
  AND player_id NOT LIKE 'e2e\\_%' ESCAPE '\\'
  AND player_id NOT LIKE 'stress\\_%' ESCAPE '\\'
  AND player_id NOT LIKE 'dbg\\_%' ESCAPE '\\'
`;

function isVerifiedHumanRow(
  row: Pick<UserRow, 'player_id' | 'telegram_id' | 'is_telegram_verified' | 'is_bot'>,
): boolean {
  const tgId = parseTelegramId(row.telegram_id);
  return (
    Number(row.is_telegram_verified) === 1 &&
    Number(row.is_bot) === 0 &&
    tgId !== null &&
    tgId > 0 &&
    row.player_id.startsWith('tg_')
  );
}

export async function getUserGlobalRank(playerId: string): Promise<number> {
  const { rows } = await getPool().query<UserRow>(
    `SELECT player_id, telegram_id, is_telegram_verified, is_bot, rating, wins, total_games, created_at
     FROM playx_users WHERE player_id = $1`,
    [playerId],
  );
  const user = rows[0];
  if (!user || !isVerifiedHumanRow(user)) return 0;

  const countRes = await getPool().query<{ ahead: string | number }>(
    `SELECT COUNT(*) AS ahead
     FROM playx_users
     WHERE ${VERIFIED_HUMAN_SQL}
       AND (
         rating > $1
         OR (rating = $1 AND wins > $2)
         OR (rating = $1 AND wins = $2 AND total_games > $3)
         OR (rating = $1 AND wins = $2 AND total_games = $3 AND created_at < $4)
       )`,
    [user.rating, user.wins, user.total_games, user.created_at],
  );

  return Number(countRes.rows[0]?.ahead ?? 0) + 1;
}

export async function getFriendIds(playerId: string): Promise<string[]> {
  const { rows } = await getPool().query<{ friend_id: string }>(
    `SELECT CASE WHEN user_a = $1 THEN user_b ELSE user_a END AS friend_id
     FROM playx_friendships
     WHERE user_a = $1 OR user_b = $1`,
    [playerId],
  );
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

export async function getReferralStats(playerId: string): Promise<ReferralStats> {
  const db = getPool();
  const [countsRes, recentRes] = await Promise.all([
    db.query<{ total_cnt: string | number; verified_cnt: string | number }>(
      `SELECT
         COUNT(*) AS total_cnt,
         COUNT(*) FILTER (WHERE u.is_telegram_verified = 1) AS verified_cnt
       FROM playx_referrals r
       JOIN playx_users u ON u.player_id = r.referred_player_id
       WHERE r.referrer_player_id = $1
         AND u.is_bot = 0`,
      [playerId],
    ),
    db.query<{
      display_name: string;
      username: string;
      avatar_url: string | null;
      created_at: string;
    }>(
      `SELECT u.display_name, u.username, u.avatar_url, r.created_at
       FROM playx_referrals r
       JOIN playx_users u ON u.player_id = r.referred_player_id
       WHERE r.referrer_player_id = $1
         AND u.is_bot = 0
       ORDER BY r.created_at DESC
       LIMIT 10`,
      [playerId],
    ),
  ]);

  const recentInvites: ReferralInvitePreview[] = recentRes.rows.map((r) => ({
    displayName: r.display_name,
    username: r.username,
    avatarUrl: r.avatar_url,
    joinedAt: r.created_at,
  }));

  return {
    totalInvited: Number(countsRes.rows[0]?.total_cnt ?? 0),
    verifiedInvited: Number(countsRes.rows[0]?.verified_cnt ?? 0),
    recentInvites,
  };
}

function sanitizePrizeDescription(raw: unknown, placeLabel: string): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    throw new Error(`Некорректное описание приза для ${placeLabel}`);
  }
  const trimmed = raw.trim();
  if (trimmed.length > 240) {
    throw new Error(`Описание приза для ${placeLabel} не должно превышать 240 символов`);
  }
  return trimmed;
}

export async function getReferralPrizes(): Promise<ReferralPrizesConfig> {
  const { rows } = await getPool().query<{
    first_prize: string;
    second_prize: string;
    third_prize: string;
    updated_at: string;
  }>(
    `SELECT first_prize, second_prize, third_prize, updated_at
     FROM playx_referral_prizes
     WHERE id = 1
     LIMIT 1`,
  );

  const row = rows[0];
  if (!row) {
    return {
      firstPrize: '',
      secondPrize: '',
      thirdPrize: '',
      updatedAt: null,
    };
  }

  return {
    firstPrize: row.first_prize ?? '',
    secondPrize: row.second_prize ?? '',
    thirdPrize: row.third_prize ?? '',
    updatedAt: row.updated_at ?? null,
  };
}

export async function updateReferralPrizes(input: {
  firstPrize: unknown;
  secondPrize: unknown;
  thirdPrize: unknown;
}): Promise<ReferralPrizesConfig> {
  const firstPrize = sanitizePrizeDescription(input.firstPrize, '1-го места');
  const secondPrize = sanitizePrizeDescription(input.secondPrize, '2-го места');
  const thirdPrize = sanitizePrizeDescription(input.thirdPrize, '3-го места');
  const now = new Date().toISOString();

  await getPool().query(
    `INSERT INTO playx_referral_prizes (id, first_prize, second_prize, third_prize, updated_at)
     VALUES (1, $1, $2, $3, $4)
     ON CONFLICT (id) DO UPDATE SET
       first_prize = EXCLUDED.first_prize,
       second_prize = EXCLUDED.second_prize,
       third_prize = EXCLUDED.third_prize,
       updated_at = EXCLUDED.updated_at`,
    [firstPrize, secondPrize, thirdPrize, now],
  );

  return {
    firstPrize,
    secondPrize,
    thirdPrize,
    updatedAt: now,
  };
}

export async function getReferralCompetitionLeaders(
  limit = 10,
): Promise<ReferralLeaderEntry[]> {
  const db = getPool();
  const safeLimit = Math.max(1, Math.min(50, Math.trunc(limit)));
  const { rows } = await db.query<{
    player_id: string;
    display_name: string;
    username: string;
    avatar_url: string | null;
    invited_count: string | number;
  }>(
    `SELECT
       referrer.player_id,
       referrer.display_name,
       referrer.username,
       referrer.avatar_url,
       COUNT(r.id) AS invited_count
     FROM playx_referrals r
     JOIN playx_users referrer ON referrer.player_id = r.referrer_player_id
     JOIN playx_users referred ON referred.player_id = r.referred_player_id
     WHERE referrer.is_telegram_verified = 1
       AND referrer.is_bot = 0
       AND referrer.telegram_id IS NOT NULL
       AND referrer.telegram_id > 0
       AND referrer.player_id LIKE 'tg\\_%' ESCAPE '\\'
       AND referrer.player_id NOT LIKE 'bot\\_%' ESCAPE '\\'
       AND referrer.player_id NOT LIKE 'guest\\_%' ESCAPE '\\'
       AND referred.is_bot = 0
     GROUP BY referrer.player_id, referrer.display_name, referrer.username, referrer.avatar_url
     HAVING COUNT(r.id) > 0
     ORDER BY COUNT(r.id) DESC, MAX(r.created_at) ASC
     LIMIT $1`,
    [safeLimit],
  );

  return rows.map((row, idx) => ({
    rank: idx + 1,
    playerId: row.player_id,
    displayName: row.display_name,
    username: row.username,
    avatarUrl: row.avatar_url,
    invitedCount: Number(row.invited_count ?? 0),
  }));
}

export async function getReferralCompetitionData(): Promise<ReferralCompetitionData> {
  const [prizes, leaders] = await Promise.all([
    getReferralPrizes(),
    getReferralCompetitionLeaders(10),
  ]);
  return { prizes, leaders };
}

async function rowToUserProfile(
  row: UserRow,
  isTelegramVerified?: boolean,
): Promise<UserProfile> {
  const winRate =
    row.total_games > 0 ? Math.round((row.wins / row.total_games) * 100) : 0;
  const telegramId = parseTelegramId(row.telegram_id);
  const [globalRank, friendIds, referralStats] = await Promise.all([
    getUserGlobalRank(row.player_id),
    getFriendIds(row.player_id),
    getReferralStats(row.player_id),
  ]);
  const verified =
    typeof isTelegramVerified === 'boolean'
      ? isTelegramVerified && Number(row.is_telegram_verified) === 1
      : Number(row.is_telegram_verified) === 1;

  const referralCode = buildUserReferralCode(row.player_id, telegramId);
  const firstName =
    (row.first_name ?? '').trim() ||
    row.display_name.split(/\s+/)[0] ||
    row.username;

  return {
    playerId: row.player_id,
    publicId: row.public_id,
    telegramId,
    username: row.username,
    firstName,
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
    welcomeShown: Number(row.welcome_shown) === 1,
    referralCode,
    referralLink: buildReferralLinkFromCode(referralCode),
    referredByPlayerId: row.referred_by_player_id ?? null,
    referralStats,
    achievements: computeUserAchievements(row, friendIds.length),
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

export function normalizeReferralCodeInput(
  rawCode: unknown,
): { normalizedCode: string; token: string } | null {
  if (typeof rawCode !== 'string') return null;
  const trimmed = rawCode.trim();
  const match = /^ref_([a-zA-Z0-9_-]{2,64})$/i.exec(trimmed);
  if (!match) return null;
  const token = match[1];
  return {
    normalizedCode: `ref_${token}`,
    token,
  };
}

async function resolveReferrerPlayerIdInExecutor(
  executor: Pick<PoolClient, 'query'> | Pool,
  rawCode: unknown,
  excludePlayerId?: string,
  excludeTelegramId?: number | null,
): Promise<{ referrerPlayerId: string; referralCode: string } | null> {
  const parsed = normalizeReferralCodeInput(rawCode);
  if (!parsed) return null;

  const numericId = /^\d{1,18}$/.test(parsed.token) ? Number(parsed.token) : null;
  const candidatePlayerIds = Array.from(
    new Set(
      numericId
        ? [parsed.token, `tg_${numericId}`]
        : [parsed.token],
    ),
  );

  const { rows } = await executor.query<{
    player_id: string;
    telegram_id: string | number | null;
    is_bot: number;
  }>(
    `SELECT player_id, telegram_id, is_bot
     FROM playx_users
     WHERE is_bot = 0
       AND player_id NOT LIKE 'bot\\_%' ESCAPE '\\'
       AND (
         player_id = ANY($1::text[])
         OR ($2::bigint IS NOT NULL AND telegram_id = $2::bigint)
       )
     LIMIT 1`,
    [candidatePlayerIds, numericId && Number.isSafeInteger(numericId) ? numericId : null],
  );

  const referrer = rows[0];
  if (!referrer) return null;

  const referrerTgId = parseTelegramId(referrer.telegram_id);
  if (excludePlayerId && referrer.player_id === excludePlayerId) {
    return null;
  }
  if (
    excludeTelegramId &&
    referrerTgId !== null &&
    referrerTgId === excludeTelegramId
  ) {
    return null;
  }

  return {
    referrerPlayerId: referrer.player_id,
    referralCode: parsed.normalizedCode,
  };
}

export async function recordPendingTelegramReferral(params: {
  telegramId: number;
  rawCode: string;
}): Promise<{
  status: 'recorded' | 'existing_user' | 'invalid_or_self';
  referrerPlayerId?: string;
}> {
  if (!Number.isSafeInteger(params.telegramId) || params.telegramId <= 0) {
    return { status: 'invalid_or_self' };
  }

  const db = getPool();
  const tgPlayerId = `tg_${params.telegramId}`;

  // Never attribute existing registered users as new referrals
  const existingRes = await db.query<{ player_id: string }>(
    `SELECT player_id
     FROM playx_users
     WHERE player_id = $1 OR telegram_id = $2
     LIMIT 1`,
    [tgPlayerId, params.telegramId],
  );
  if (existingRes.rows.length > 0) {
    return { status: 'existing_user' };
  }

  const resolved = await resolveReferrerPlayerIdInExecutor(
    db,
    params.rawCode,
    tgPlayerId,
    params.telegramId,
  );
  if (!resolved) {
    return { status: 'invalid_or_self' };
  }

  const now = new Date().toISOString();
  await db.query(
    `INSERT INTO playx_pending_referrals (telegram_id, referrer_player_id, referral_code, created_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (telegram_id) DO NOTHING`,
    [params.telegramId, resolved.referrerPlayerId, resolved.referralCode, now],
  );

  return { status: 'recorded', referrerPlayerId: resolved.referrerPlayerId };
}

export async function upsertUser(input: {
  playerId: string;
  telegramId: number | null;
  username: string;
  firstName: string;
  displayName: string;
  avatarUrl: string | null;
  isTelegramVerified: boolean;
  referralCode?: string | null;
  onReferralCreated?: (
    referrerPlayerId: string,
    notification: AppNotification,
  ) => void;
}): Promise<UserProfile> {
  const now = new Date().toISOString();
  const verifiedInt = input.isTelegramVerified ? 1 : 0;
  const cleanFirstName = input.firstName.trim().slice(0, 64);

  type CreatedReferralEvent = {
    referrerPlayerId: string;
    notification: AppNotification;
  };

  const { userRow, createdReferralEvent } = await withTransaction<{
    userRow: UserRow;
    createdReferralEvent: CreatedReferralEvent | null;
  }>(async (client) => {
    let createdReferralEventInner: CreatedReferralEvent | null = null;
    const existingRes = await client.query<UserRow>(
      'SELECT * FROM playx_users WHERE player_id = $1 FOR UPDATE',
      [input.playerId],
    );
    const existing = existingRes.rows[0];

    if (existing) {
      // Existing user: never attribute as a new referral and preserve welcome_shown state
      if (input.telegramId) {
        await client.query(
          'DELETE FROM playx_pending_referrals WHERE telegram_id = $1',
          [input.telegramId],
        );
      }

      if (existing.profile_customized) {
        await client.query(
          `UPDATE playx_users
           SET telegram_id = COALESCE($1, telegram_id),
               first_name = CASE WHEN $2 <> '' THEN $2 ELSE first_name END,
               is_telegram_verified = CASE WHEN $3 = 1 THEN 1 ELSE is_telegram_verified END,
               updated_at = $4
           WHERE player_id = $5`,
          [input.telegramId, cleanFirstName, verifiedInt, now, input.playerId],
        );
      } else {
        await client.query(
          `UPDATE playx_users
           SET username = $1,
               first_name = CASE WHEN $2 <> '' THEN $2 ELSE first_name END,
               display_name = $3,
               avatar_url = COALESCE(avatar_url, $4),
               telegram_id = COALESCE($5, telegram_id),
               is_telegram_verified = CASE WHEN $6 = 1 THEN 1 ELSE is_telegram_verified END,
               updated_at = $7
           WHERE player_id = $8`,
          [
            input.username,
            cleanFirstName,
            input.displayName,
            input.avatarUrl,
            input.telegramId,
            verifiedInt,
            now,
            input.playerId,
          ],
        );
      }

      const updatedRes = await client.query<UserRow>(
        'SELECT * FROM playx_users WHERE player_id = $1',
        [input.playerId],
      );
      return { userRow: updatedRes.rows[0], createdReferralEvent: null };
    }

    // Brand-new user registration: determine optional referral attribution once
    let referralCandidate: string | null = input.referralCode ?? null;
    let referralSource = 'startapp_link';

    if (!referralCandidate && input.telegramId) {
      const pendingRes = await client.query<{
        referral_code: string;
        referrer_player_id: string;
      }>(
        'SELECT referral_code, referrer_player_id FROM playx_pending_referrals WHERE telegram_id = $1',
        [input.telegramId],
      );
      if (pendingRes.rows[0]) {
        referralCandidate = pendingRes.rows[0].referral_code;
        referralSource = 'bot_start';
      }
    }

    const resolvedReferral = referralCandidate
      ? await resolveReferrerPlayerIdInExecutor(
          client,
          referralCandidate,
          input.playerId,
          input.telegramId,
        )
      : null;

    let publicId = makePublicId(input.playerId);
    const conflictRes = await client.query(
      'SELECT 1 FROM playx_users WHERE public_id = $1',
      [publicId],
    );
    if (conflictRes.rows.length > 0) {
      publicId = `PX-${Math.floor(100000 + Math.random() * 899999)}`;
    }

    await client.query(
      `INSERT INTO playx_users (
        player_id, public_id, telegram_id, username, first_name, display_name, bio, avatar_url, profile_customized,
        is_telegram_verified, is_bot, welcome_shown, referred_by_player_id,
        rating, total_games, wins, losses, draws, best_streak, current_streak, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, '', $7, 0, $8, 0, 0, $9, 1200, 0, 0, 0, 0, 0, 0, $10, $11)`,
      [
        input.playerId,
        publicId,
        input.telegramId,
        input.username,
        cleanFirstName || input.displayName,
        input.displayName,
        input.avatarUrl,
        verifiedInt,
        resolvedReferral?.referrerPlayerId ?? null,
        now,
        now,
      ],
    );

    if (resolvedReferral) {
      const referralId = `ref_${crypto.randomUUID()}`;
      const insertRefRes = await client.query<{ id: string }>(
        `INSERT INTO playx_referrals (
          id, referrer_player_id, referred_player_id, referred_telegram_id, referral_code, source, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT DO NOTHING
        RETURNING id`,
        [
          referralId,
          resolvedReferral.referrerPlayerId,
          input.playerId,
          input.telegramId,
          resolvedReferral.referralCode,
          referralSource,
          now,
        ],
      );

      if (insertRefRes.rows.length > 0) {
        const notifId = `ntf_${crypto.randomUUID()}`;
        const notifTitle = 'Новый друг по приглашению!';
        const notifMessage = `${input.displayName} зарегистрировался в PLAYX GAME по вашей ссылке.`;
        const notifData = {
          fromPlayerId: input.playerId,
          fromDisplayName: input.displayName,
        };
        await client.query(
          `INSERT INTO playx_notifications (id, player_id, type, title, message, data_json, is_read, created_at)
           VALUES ($1, $2, 'system', $3, $4, $5, 0, $6)`,
          [
            notifId,
            resolvedReferral.referrerPlayerId,
            notifTitle,
            notifMessage,
            JSON.stringify(notifData),
            now,
          ],
        );
        createdReferralEventInner = {
          referrerPlayerId: resolvedReferral.referrerPlayerId,
          notification: {
            id: notifId,
            type: 'system',
            title: notifTitle,
            message: notifMessage,
            read: false,
            createdAt: now,
            data: notifData,
          },
        };
      }
    }

    if (input.telegramId) {
      await client.query(
        'DELETE FROM playx_pending_referrals WHERE telegram_id = $1',
        [input.telegramId],
      );
    }

    const createdRes = await client.query<UserRow>(
      'SELECT * FROM playx_users WHERE player_id = $1',
      [input.playerId],
    );
    return {
      userRow: createdRes.rows[0],
      createdReferralEvent: createdReferralEventInner,
    };
  });

  if (createdReferralEvent && input.onReferralCreated) {
    input.onReferralCreated(
      createdReferralEvent.referrerPlayerId,
      createdReferralEvent.notification,
    );
  }

  return rowToUserProfile(userRow, input.isTelegramVerified);
}

export async function markWelcomeShown(
  playerId: string,
  isTelegramVerified?: boolean,
): Promise<UserProfile> {
  const now = new Date().toISOString();
  await getPool().query(
    `UPDATE playx_users
     SET welcome_shown = 1,
         welcome_shown_at = COALESCE(welcome_shown_at, $1),
         updated_at = $1
     WHERE player_id = $2`,
    [now, playerId],
  );
  const { rows } = await getPool().query<UserRow>(
    'SELECT * FROM playx_users WHERE player_id = $1',
    [playerId],
  );
  if (!rows[0]) {
    throw new Error('Профиль игрока не найден');
  }
  return rowToUserProfile(rows[0], isTelegramVerified);
}

export async function getUserById(
  playerId: string,
  isTelegramVerified?: boolean,
): Promise<UserProfile | null> {
  const { rows } = await getPool().query<UserRow>(
    'SELECT * FROM playx_users WHERE player_id = $1',
    [playerId],
  );
  return rows[0] ? rowToUserProfile(rows[0], isTelegramVerified) : null;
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

export async function updateUserProfile(
  playerId: string,
  isTelegramVerified: boolean,
  updates: {
    displayName?: unknown;
    username?: unknown;
    bio?: unknown;
    avatarUrl?: unknown;
  },
): Promise<UserProfile> {
  const db = getPool();
  const existingRes = await db.query<UserRow>(
    'SELECT * FROM playx_users WHERE player_id = $1',
    [playerId],
  );
  const existing = existingRes.rows[0];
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
    const takenRes = await db.query<{ player_id: string }>(
      'SELECT player_id FROM playx_users WHERE LOWER(username) = LOWER($1) AND player_id != $2',
      [cleanUser, playerId],
    );
    if (takenRes.rows.length > 0) {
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
  await db.query(
    `UPDATE playx_users
     SET display_name = $1, username = $2, bio = $3, avatar_url = $4, profile_customized = 1, updated_at = $5
     WHERE player_id = $6`,
    [nextDisplayName, nextUsername, nextBio, nextAvatar, now, playerId],
  );

  const updatedRes = await db.query<UserRow>(
    'SELECT * FROM playx_users WHERE player_id = $1',
    [playerId],
  );
  return rowToUserProfile(updatedRes.rows[0], isTelegramVerified);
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

export async function getTopLeaderboard(
  limit = 3,
  isOnline: (playerId: string) => boolean = () => false,
): Promise<LeaderboardEntry[]> {
  const { rows } = await getPool().query<UserRow>(
    `SELECT *
     FROM playx_users
     WHERE ${VERIFIED_HUMAN_SQL}
     ORDER BY rating DESC, wins DESC, total_games DESC, created_at ASC
     LIMIT $1`,
    [limit],
  );

  return rows.map((row, idx) =>
    rowToLeaderboardEntry(row, idx + 1, idx + 1, isOnline),
  );
}

export async function getLeaderboardByCategory(
  category: LeaderboardCategory,
  currentPlayerId: string,
  isOnline: (playerId: string) => boolean = () => false,
  limit = 100,
): Promise<LeaderboardResponse> {
  const db = getPool();

  if (category === 'global') {
    const { rows } = await db.query<UserRow>(
      `SELECT *
       FROM playx_users
       WHERE ${VERIFIED_HUMAN_SQL}
       ORDER BY rating DESC, wins DESC, total_games DESC, created_at ASC
       LIMIT $1`,
      [limit],
    );

    const entries = rows.map((row, idx) =>
      rowToLeaderboardEntry(row, idx + 1, idx + 1, isOnline),
    );

    let currentUser =
      entries.find((e) => e.playerId === currentPlayerId) ?? null;

    if (!currentUser) {
      const meRes = await db.query<UserRow>(
        `SELECT * FROM playx_users WHERE player_id = $1 AND ${VERIFIED_HUMAN_SQL}`,
        [currentPlayerId],
      );
      const me = meRes.rows[0];
      if (me) {
        const gRank = await getUserGlobalRank(me.player_id);
        currentUser = rowToLeaderboardEntry(me, gRank, gRank, isOnline);
      }
    }

    return { category: 'global', entries, currentUser };
  }

  if (category === 'friends') {
    const friendIds = await getFriendIds(currentPlayerId);
    const ids = Array.from(new Set([currentPlayerId, ...friendIds]));
    const { rows } = await db.query<UserRow>(
      `SELECT *
       FROM playx_users
       WHERE player_id = ANY($1::text[])
         AND ${VERIFIED_HUMAN_SQL}
       ORDER BY rating DESC, wins DESC, total_games DESC, created_at ASC`,
      [ids],
    );

    const globalRanks = await Promise.all(
      rows.map((r) => getUserGlobalRank(r.player_id)),
    );
    const entries = rows.map((row, idx) =>
      rowToLeaderboardEntry(row, idx + 1, globalRanks[idx], isOnline),
    );
    const currentUser =
      entries.find((e) => e.playerId === currentPlayerId) ?? null;
    return { category: 'friends', entries, currentUser };
  }

  // Weekly ranking: last 7 days aggregated from real verified human matches
  const cutoffIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const weeklyRes = await db.query<{
    white_player_id: string;
    black_player_id: string;
    winner: string;
    white_rating_before: number;
    white_rating_after: number;
    black_rating_before: number;
    black_rating_after: number;
  }>(
    `SELECT white_player_id, black_player_id, winner,
            white_rating_before, white_rating_after,
            black_rating_before, black_rating_after
     FROM playx_matches
     WHERE created_at >= $1
       AND total_moves >= 1`,
    [cutoffIso],
  );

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

  for (const m of weeklyRes.rows) {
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

  const allUsersRes = await db.query<UserRow>(
    `SELECT *
     FROM playx_users
     WHERE ${VERIFIED_HUMAN_SQL}
     ORDER BY rating DESC, wins DESC, total_games DESC, created_at ASC`,
  );

  const sortedWeekly = allUsersRes.rows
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

export async function getFriendsList(
  playerId: string,
  isOnline: (id: string) => boolean,
): Promise<FriendInfo[]> {
  const friendIds = await getFriendIds(playerId);
  if (friendIds.length === 0) return [];

  const { rows } = await getPool().query<UserRow>(
    `SELECT *
     FROM playx_users
     WHERE player_id = ANY($1::text[])
     ORDER BY rating DESC, wins DESC`,
    [friendIds],
  );

  const globalRanks = await Promise.all(
    rows.map((r) => getUserGlobalRank(r.player_id)),
  );

  return rows
    .map((row, idx) => {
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
        globalRank: globalRanks[idx],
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

export async function getFriendRequests(playerId: string): Promise<{
  incoming: FriendRequestInfo[];
  outgoing: FriendRequestInfo[];
}> {
  const { rows } = await getPool().query<{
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
  }>(
    `SELECT r.id, r.from_player_id, r.to_player_id, r.status, r.created_at,
            fu.public_id AS from_public_id, fu.username AS from_username,
            fu.display_name AS from_display_name, fu.avatar_url AS from_avatar_url, fu.rating AS from_rating,
            tu.public_id AS to_public_id, tu.username AS to_username,
            tu.display_name AS to_display_name, tu.avatar_url AS to_avatar_url, tu.rating AS to_rating
     FROM playx_friend_requests r
     JOIN playx_users fu ON fu.player_id = r.from_player_id
     JOIN playx_users tu ON tu.player_id = r.to_player_id
     WHERE r.status = 'pending' AND (r.to_player_id = $1 OR r.from_player_id = $1)
     ORDER BY r.created_at DESC`,
    [playerId],
  );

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

export async function getPendingIncomingCount(
  playerId: string,
): Promise<number> {
  const { rows } = await getPool().query<{ cnt: string | number }>(
    `SELECT COUNT(*) AS cnt FROM playx_friend_requests WHERE to_player_id = $1 AND status = 'pending'`,
    [playerId],
  );
  return Number(rows[0]?.cnt ?? 0);
}

export async function searchPlayers(
  query: string,
  currentPlayerId: string,
  isOnline: (id: string) => boolean,
): Promise<PlayerSearchResult[]> {
  const clean = query.replace(/^@+/, '').trim();
  if (clean.length < 1) return [];

  const likePattern = `%${clean}%`;
  const { rows } = await getPool().query<UserRow>(
    `SELECT *
     FROM playx_users
     WHERE player_id != $1
       AND ${VERIFIED_HUMAN_SQL}
       AND (
         username ILIKE $2
         OR display_name ILIKE $2
         OR public_id ILIKE $2
       )
     ORDER BY rating DESC, wins DESC
     LIMIT 20`,
    [currentPlayerId, likePattern],
  );

  const [friendIds, pendingRes, globalRanks] = await Promise.all([
    getFriendIds(currentPlayerId),
    getPool().query<{ from_player_id: string; to_player_id: string }>(
      `SELECT from_player_id, to_player_id
       FROM playx_friend_requests
       WHERE status = 'pending' AND (from_player_id = $1 OR to_player_id = $1)`,
      [currentPlayerId],
    ),
    Promise.all(rows.map((r) => getUserGlobalRank(r.player_id))),
  ]);

  const friendSet = new Set(friendIds);
  const outgoingSet = new Set(
    pendingRes.rows
      .filter((r) => r.from_player_id === currentPlayerId)
      .map((r) => r.to_player_id),
  );
  const incomingSet = new Set(
    pendingRes.rows
      .filter((r) => r.to_player_id === currentPlayerId)
      .map((r) => r.from_player_id),
  );

  return rows.map((row, idx) => {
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
      globalRank: globalRanks[idx],
      wins: row.wins,
      totalGames: row.total_games,
      winRate,
      online: isOnline(row.player_id),
      relationship,
    };
  });
}

export async function createNotification(params: {
  playerId: string;
  type: AppNotification['type'];
  title: string;
  message: string;
  data?: AppNotification['data'];
}): Promise<AppNotification> {
  const id = `ntf_${crypto.randomUUID()}`;
  const createdAt = new Date().toISOString();
  await getPool().query(
    `INSERT INTO playx_notifications (id, player_id, type, title, message, data_json, is_read, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, 0, $7)`,
    [
      id,
      params.playerId,
      params.type,
      params.title,
      params.message,
      params.data ? JSON.stringify(params.data) : null,
      createdAt,
    ],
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

export async function getNotifications(
  playerId: string,
  limit = 30,
): Promise<AppNotification[]> {
  const { rows } = await getPool().query<{
    id: string;
    type: AppNotification['type'];
    title: string;
    message: string;
    data_json: string | null;
    is_read: number;
    created_at: string;
  }>(
    `SELECT id, type, title, message, data_json, is_read, created_at
     FROM playx_notifications
     WHERE player_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [playerId, limit],
  );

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

export async function getUnreadNotificationsCount(
  playerId: string,
): Promise<number> {
  const { rows } = await getPool().query<{ cnt: string | number }>(
    'SELECT COUNT(*) AS cnt FROM playx_notifications WHERE player_id = $1 AND is_read = 0',
    [playerId],
  );
  return Number(rows[0]?.cnt ?? 0);
}

export async function markNotificationsRead(
  playerId: string,
  id?: string,
): Promise<void> {
  if (id) {
    await getPool().query(
      'UPDATE playx_notifications SET is_read = 1 WHERE player_id = $1 AND id = $2',
      [playerId, id],
    );
  } else {
    await getPool().query(
      'UPDATE playx_notifications SET is_read = 1 WHERE player_id = $1',
      [playerId],
    );
  }
}

export async function sendFriendRequest(
  fromPlayerId: string,
  toPlayerId: string,
): Promise<{
  request: FriendRequestInfo;
  notification: AppNotification;
}> {
  if (fromPlayerId === toPlayerId) {
    throw new Error('Нельзя добавить себя в друзья');
  }
  const db = getPool();
  const [fromRes, toRes] = await Promise.all([
    db.query<UserRow>('SELECT * FROM playx_users WHERE player_id = $1', [fromPlayerId]),
    db.query<UserRow>('SELECT * FROM playx_users WHERE player_id = $1', [toPlayerId]),
  ]);
  const fromUser = fromRes.rows[0];
  const toUser = toRes.rows[0];

  if (!fromUser || !toUser || toPlayerId.startsWith('bot_')) {
    throw new Error('Игрок не найден');
  }

  const { reqId, now } = await withTransaction(async (client) => {
    const [uA, uB] = normalizePair(fromPlayerId, toPlayerId);
    const alreadyFriends = await client.query(
      'SELECT 1 FROM playx_friendships WHERE user_a = $1 AND user_b = $2',
      [uA, uB],
    );
    if (alreadyFriends.rows.length > 0) {
      throw new Error('Этот игрок уже в вашем списке друзей');
    }

    const existingReq = await client.query<{
      id: string;
      from_player_id: string;
      to_player_id: string;
    }>(
      `SELECT id, from_player_id, to_player_id
       FROM playx_friend_requests
       WHERE status = 'pending'
         AND ((from_player_id = $1 AND to_player_id = $2) OR (from_player_id = $2 AND to_player_id = $1))`,
      [fromPlayerId, toPlayerId],
    );

    if (existingReq.rows[0]) {
      if (existingReq.rows[0].from_player_id === fromPlayerId) {
        throw new Error('Заявка в друзья этому игроку уже отправлена');
      }
      throw new Error('Этот игрок уже отправил вам входящую заявку в друзья');
    }

    const nextReqId = `freq_${crypto.randomUUID()}`;
    const timestamp = new Date().toISOString();
    await client.query(
      `INSERT INTO playx_friend_requests (id, from_player_id, to_player_id, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'pending', $4, $5)`,
      [nextReqId, fromPlayerId, toPlayerId, timestamp, timestamp],
    );

    return { reqId: nextReqId, now: timestamp };
  });

  const notification = await createNotification({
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
}

export async function respondToFriendRequest(
  requestId: string,
  currentPlayerId: string,
  accept: boolean,
): Promise<{
  status: 'accepted' | 'rejected';
  fromPlayerId: string;
  notification?: AppNotification;
}> {
  const txRes = await withTransaction(async (client) => {
    const reqRes = await client.query<{
      id: string;
      from_player_id: string;
      to_player_id: string;
      status: string;
    }>(
      `SELECT id, from_player_id, to_player_id, status
       FROM playx_friend_requests
       WHERE id = $1
       FOR UPDATE`,
      [requestId],
    );
    const reqRow = reqRes.rows[0];

    if (!reqRow) {
      throw new Error('Заявка в друзья не найдена');
    }
    if (reqRow.to_player_id !== currentPlayerId) {
      throw new Error('Нет прав для ответа на эту заявку');
    }
    if (reqRow.status !== 'pending') {
      throw new Error('Заявка уже обработана');
    }

    const nextStatus: 'accepted' | 'rejected' = accept ? 'accepted' : 'rejected';
    const now = new Date().toISOString();

    await client.query(
      'UPDATE playx_friend_requests SET status = $1, updated_at = $2 WHERE id = $3',
      [nextStatus, now, requestId],
    );

    if (accept) {
      const [uA, uB] = normalizePair(reqRow.from_player_id, reqRow.to_player_id);
      await client.query(
        `INSERT INTO playx_friendships (user_a, user_b, created_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_a, user_b) DO NOTHING`,
        [uA, uB, now],
      );
    }

    await client.query(
      `UPDATE playx_notifications SET is_read = 1 WHERE player_id = $1 AND data_json LIKE $2`,
      [currentPlayerId, `%${requestId}%`],
    );

    return {
      status: nextStatus,
      fromPlayerId: reqRow.from_player_id,
    };
  });

  let notification: AppNotification | undefined;
  if (accept) {
    const responderRes = await getPool().query<{
      display_name: string;
      username: string;
    }>('SELECT display_name, username FROM playx_users WHERE player_id = $1', [
      currentPlayerId,
    ]);
    const responder = responderRes.rows[0];
    if (responder) {
      notification = await createNotification({
        playerId: txRes.fromPlayerId,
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
    status: txRes.status,
    fromPlayerId: txRes.fromPlayerId,
    notification,
  };
}

export async function removeFriend(
  currentPlayerId: string,
  friendPlayerId: string,
): Promise<void> {
  const [uA, uB] = normalizePair(currentPlayerId, friendPlayerId);
  await getPool().query(
    'DELETE FROM playx_friendships WHERE user_a = $1 AND user_b = $2',
    [uA, uB],
  );
}

export async function areFriends(
  playerA: string,
  playerB: string,
): Promise<boolean> {
  const [uA, uB] = normalizePair(playerA, playerB);
  const { rows } = await getPool().query(
    'SELECT 1 FROM playx_friendships WHERE user_a = $1 AND user_b = $2',
    [uA, uB],
  );
  return rows.length > 0;
}

export async function getPlayerMatchHistory(
  playerId: string,
  limit = 25,
): Promise<MatchRecord[]> {
  const { rows } = await getPool().query<MatchRow>(
    `SELECT id, game_id, mode, white_player_id, white_name, black_player_id, black_name,
            winner, win_reason, white_rating_before, white_rating_after,
            black_rating_before, black_rating_after, total_moves, duration_sec, created_at
     FROM playx_matches
     WHERE white_player_id = $1 OR black_player_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [playerId, limit],
  );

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

export async function finalizeMatchInDb(params: {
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
}): Promise<{ whiteDelta: number; blackDelta: number }> {
  if (params.whitePlayerId === params.blackPlayerId) {
    throw new Error('Нельзя засчитать матч с самим собой');
  }

  const now = new Date().toISOString();

  return withTransaction(async (client) => {
    const existingRes = await client.query<{
      white_rating_before: number;
      white_rating_after: number;
      black_rating_before: number;
      black_rating_after: number;
    }>(
      `SELECT white_rating_before, white_rating_after, black_rating_before, black_rating_after
       FROM playx_matches WHERE id = $1`,
      [params.matchId],
    );
    const existingMatch = existingRes.rows[0];
    if (existingMatch) {
      return {
        whiteDelta:
          existingMatch.white_rating_after - existingMatch.white_rating_before,
        blackDelta:
          existingMatch.black_rating_after - existingMatch.black_rating_before,
      };
    }

    // Lock rows in deterministic order to avoid deadlocks
    const orderedIds = [params.whitePlayerId, params.blackPlayerId].sort();
    const lockedRes = await client.query<UserRow>(
      `SELECT * FROM playx_users WHERE player_id = ANY($1::text[]) ORDER BY player_id ASC FOR UPDATE`,
      [orderedIds],
    );
    const rowById = new Map(lockedRes.rows.map((r) => [r.player_id, r]));
    const whiteRow = rowById.get(params.whitePlayerId);
    const blackRow = rowById.get(params.blackPlayerId);

    const whiteBefore = whiteRow?.rating ?? 1200;
    const blackBefore = blackRow?.rating ?? 1200;

    let whiteDelta = 0;
    let blackDelta = 0;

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

    const updatePlayer = async (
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

      if (delta !== 0) {
        await client.query(
          `INSERT INTO playx_rating_transactions (
            id, match_id, player_id, reason, rating_before, delta, rating_after, created_at
          ) VALUES ($1, $2, $3, 'match_result', $4, $5, $6, $7)`,
          [
            `rtx_${crypto.randomUUID()}`,
            params.matchId,
            row.player_id,
            beforeRating,
            delta,
            afterRating,
            now,
          ],
        );
      }

      await client.query(
        `UPDATE playx_users
         SET rating = $1,
             total_games = total_games + 1,
             wins = wins + $2,
             losses = losses + $3,
             draws = draws + $4,
             current_streak = $5,
             best_streak = $6,
             updated_at = $7
         WHERE player_id = $8`,
        [
          afterRating,
          won ? 1 : 0,
          lost ? 1 : 0,
          drew ? 1 : 0,
          nextStreak,
          nextBest,
          now,
          row.player_id,
        ],
      );
    };

    if (whiteRow) await updatePlayer(whiteRow, 'white', whiteBefore, whiteAfter);
    if (blackRow) await updatePlayer(blackRow, 'black', blackBefore, blackAfter);

    await client.query(
      `INSERT INTO playx_matches (
        id, game_id, mode, white_player_id, white_name, black_player_id, black_name,
        winner, win_reason, white_rating_before, white_rating_after,
        black_rating_before, black_rating_after, total_moves, duration_sec, moves_json, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
      [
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
      ],
    );

    return {
      whiteDelta: whiteAfter - whiteBefore,
      blackDelta: blackAfter - blackBefore,
    };
  });
}

// --- Mandatory Telegram Channel Subscription, Logo Storage & Admin Settings ---

export async function getAdminPasswordHash(): Promise<string | null> {
  const { rows } = await getPool().query<{ password_hash: string }>(
    'SELECT password_hash FROM playx_admin_credentials WHERE id = 1',
  );
  return rows[0]?.password_hash ?? null;
}

export async function claimAdminPasswordHash(
  passwordHash: string,
): Promise<boolean> {
  const now = new Date().toISOString();
  const result = await getPool().query(
    `INSERT INTO playx_admin_credentials (id, password_hash, claimed_at)
     VALUES (1, $1, $2)
     ON CONFLICT (id) DO NOTHING`,
    [passwordHash, now],
  );
  return (result.rowCount ?? 0) > 0;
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

  try {
    const parsed = new URL(normalizedUrl);
    const seg = parsed.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
    if (
      seg &&
      !seg.startsWith('+') &&
      seg !== 'joinchat' &&
      /^[a-zA-Z0-9_]{3,64}$/.test(seg)
    ) {
      return `@${seg}`;
    }
  } catch {
    // Ignore
  }

  throw new Error(
    'Для приватного канала (+ссылка) обязательно укажите числовой Chat ID (-100...)',
  );
}

export function sanitizeChannelLogoUrl(
  raw: unknown,
): string | null | undefined {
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

export async function saveChannelLogoBinary(
  filename: string,
  mimeType: string,
  data: Buffer,
): Promise<void> {
  const now = new Date().toISOString();
  await getPool().query(
    `INSERT INTO playx_channel_logos (filename, mime_type, data, created_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (filename) DO UPDATE SET mime_type = EXCLUDED.mime_type, data = EXCLUDED.data`,
    [filename, mimeType, data, now],
  );
}

export async function getChannelLogoBinary(
  filename: string,
): Promise<{ mimeType: string; data: Buffer } | null> {
  const { rows } = await getPool().query<{ mime_type: string; data: Buffer }>(
    'SELECT mime_type, data FROM playx_channel_logos WHERE filename = $1',
    [filename],
  );
  if (!rows[0]) return null;
  return { mimeType: rows[0].mime_type, data: rows[0].data };
}

export async function deleteChannelLogoByUrl(
  logoUrl: string | null | undefined,
): Promise<void> {
  if (!logoUrl || !logoUrl.startsWith('/uploads/channel-logos/')) return;
  const filename = logoUrl.slice('/uploads/channel-logos/'.length);
  if (!/^[a-z0-9-]+\.(png|jpg|webp)$/i.test(filename)) return;
  await getPool().query('DELETE FROM playx_channel_logos WHERE filename = $1', [
    filename,
  ]);
}

export async function getSubscriptionConfig(): Promise<AdminSubscriptionConfig> {
  const db = getPool();
  const [settingsRes, channelRes] = await Promise.all([
    db.query<{ enabled: number; required_count: number }>(
      'SELECT enabled, required_count FROM playx_subscription_settings WHERE id = 1',
    ),
    db.query<{
      id: string;
      title: string;
      url: string;
      chat_id: string;
      logo_url: string | null;
      sort_order: number;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, title, url, chat_id, logo_url, sort_order, created_at, updated_at
       FROM playx_subscription_channels
       ORDER BY sort_order ASC, created_at ASC`,
    ),
  ]);

  const settings = settingsRes.rows[0];
  const channels: AdminChannelConfig[] = channelRes.rows.map((c) => ({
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
    requiredCount: settings ? settings.required_count : 1,
    botConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
    channels,
  };
}

export async function clearSubscriptionVerifications(): Promise<void> {
  await getPool().query('DELETE FROM playx_subscription_verifications');
}

export async function updateSubscriptionSettings(params: {
  enabled?: unknown;
  requiredCount?: unknown;
}): Promise<AdminSubscriptionConfig> {
  const current = await getSubscriptionConfig();
  const nextEnabled =
    typeof params.enabled === 'boolean' ? params.enabled : current.enabled;
  let nextRequired = current.requiredCount;
  if (
    typeof params.requiredCount === 'number' &&
    Number.isFinite(params.requiredCount)
  ) {
    nextRequired = Math.max(0, Math.min(20, Math.floor(params.requiredCount)));
  }

  const now = new Date().toISOString();
  await getPool().query(
    `UPDATE playx_subscription_settings
     SET enabled = $1, required_count = $2, updated_at = $3
     WHERE id = 1`,
    [nextEnabled ? 1 : 0, nextRequired, now],
  );

  return getSubscriptionConfig();
}

export async function replacePrimarySubscriptionChannel(input: {
  title: unknown;
  url: unknown;
  chatId?: unknown;
  logoUrl?: unknown;
}): Promise<{ config: AdminSubscriptionConfig; removedLogoUrls: string[] }> {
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

  const existingLogos = await getPool().query<{ logo_url: string }>(
    'SELECT logo_url FROM playx_subscription_channels WHERE logo_url IS NOT NULL',
  );
  const removedLogoUrls = existingLogos.rows
    .map((r) => r.logo_url)
    .filter((l) => Boolean(l) && l !== logoUrl);

  const id = `ch_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();

  await withTransaction(async (client) => {
    await client.query('DELETE FROM playx_subscription_channels');
    await client.query(
      `INSERT INTO playx_subscription_channels (id, title, url, chat_id, logo_url, sort_order, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 1, $6, $7)`,
      [id, title, url, chatId, logoUrl, now, now],
    );
    await client.query(
      `UPDATE playx_subscription_settings
       SET enabled = 1, required_count = 1, updated_at = $1
       WHERE id = 1`,
      [now],
    );
    await client.query('DELETE FROM playx_subscription_verifications');
  });

  return { config: await getSubscriptionConfig(), removedLogoUrls };
}

export async function createSubscriptionChannel(input: {
  title: unknown;
  url: unknown;
  chatId?: unknown;
  logoUrl?: unknown;
}): Promise<AdminChannelConfig> {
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

  const maxOrderRes = await getPool().query<{ m: string | number }>(
    'SELECT COALESCE(MAX(sort_order), 0) AS m FROM playx_subscription_channels',
  );
  const sortOrder = Number(maxOrderRes.rows[0]?.m ?? 0) + 1;

  const id = `ch_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();

  await getPool().query(
    `INSERT INTO playx_subscription_channels (id, title, url, chat_id, logo_url, sort_order, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, title, url, chatId, logoUrl, sortOrder, now, now],
  );

  await clearSubscriptionVerifications();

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

export async function updateSubscriptionChannel(
  channelId: string,
  input: {
    title?: unknown;
    url?: unknown;
    chatId?: unknown;
    logoUrl?: unknown;
  },
): Promise<{ channel: AdminChannelConfig; previousLogoUrl: string | null }> {
  const db = getPool();
  const existingRes = await db.query<{
    id: string;
    title: string;
    url: string;
    chat_id: string;
    logo_url: string | null;
    sort_order: number;
    created_at: string;
    updated_at: string;
  }>('SELECT * FROM playx_subscription_channels WHERE id = $1', [channelId]);
  const existing = existingRes.rows[0];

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
  await db.query(
    `UPDATE playx_subscription_channels
     SET title = $1, url = $2, chat_id = $3, logo_url = $4, updated_at = $5
     WHERE id = $6`,
    [nextTitle, nextUrl, nextChatId, nextLogoUrl, now, channelId],
  );

  if (existing.chat_id !== nextChatId || existing.url !== nextUrl) {
    await clearSubscriptionVerifications();
  }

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

export async function deleteSubscriptionChannel(
  channelId: string,
): Promise<{ deletedLogoUrl: string | null }> {
  const existingRes = await getPool().query<{ logo_url: string | null }>(
    'SELECT logo_url FROM playx_subscription_channels WHERE id = $1',
    [channelId],
  );
  const existing = existingRes.rows[0];
  if (!existing) {
    throw new Error('Канал не найден');
  }
  await getPool().query('DELETE FROM playx_subscription_channels WHERE id = $1', [
    channelId,
  ]);
  await clearSubscriptionVerifications();
  return { deletedLogoUrl: existing.logo_url };
}

export async function recordPlayerSubscriptionVerification(
  playerId: string,
  isSubscribed: boolean,
  verifiedChannelIds: string[],
): Promise<string> {
  const now = new Date().toISOString();
  await getPool().query(
    `INSERT INTO playx_subscription_verifications (player_id, is_subscribed, verified_channels_json, checked_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (player_id) DO UPDATE SET
       is_subscribed = EXCLUDED.is_subscribed,
       verified_channels_json = EXCLUDED.verified_channels_json,
       checked_at = EXCLUDED.checked_at`,
    [playerId, isSubscribed ? 1 : 0, JSON.stringify(verifiedChannelIds), now],
  );
  return now;
}

export async function isPlayerSubscriptionSatisfied(
  playerId: string,
): Promise<boolean> {
  const config = await getSubscriptionConfig();
  const effectiveRequired = Math.min(config.requiredCount, config.channels.length);
  if (!config.enabled || effectiveRequired <= 0 || config.channels.length === 0) {
    return true;
  }

  const { rows } = await getPool().query<{
    is_subscribed: number;
    verified_channels_json: string;
  }>(
    'SELECT is_subscribed, verified_channels_json FROM playx_subscription_verifications WHERE player_id = $1',
    [playerId],
  );
  const row = rows[0];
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

export interface GameTableDbRecord {
  tableId: string;
  roomCode: string;
  inviteToken: string;
  gameId: string;
  isPrivate: boolean;
  status: 'waiting' | 'playing' | 'finished' | 'cancelled' | 'expired';
  hostPlayerId: string;
  guestPlayerId: string | null;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export function normalizeGameInviteToken(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = /^(game_[a-zA-Z0-9_-]{6,58})$/i.exec(trimmed);
  return match ? match[1] : null;
}

export async function createGameTableRecord(input: {
  tableId: string;
  roomCode: string;
  inviteToken: string;
  gameId?: string;
  isPrivate: boolean;
  status: 'waiting' | 'playing';
  hostPlayerId: string;
  guestPlayerId: string | null;
  expiresAt: string;
}): Promise<void> {
  const now = new Date().toISOString();
  await getPool().query(
    `INSERT INTO playx_game_tables (
      table_id, room_code, invite_token, game_id, is_private, status,
      host_player_id, guest_player_id, expires_at, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    ON CONFLICT (table_id) DO UPDATE SET
      status = EXCLUDED.status,
      guest_player_id = EXCLUDED.guest_player_id,
      expires_at = EXCLUDED.expires_at,
      updated_at = EXCLUDED.updated_at`,
    [
      input.tableId,
      input.roomCode,
      input.inviteToken,
      input.gameId ?? 'checkers',
      input.isPrivate ? 1 : 0,
      input.status,
      input.hostPlayerId,
      input.guestPlayerId,
      input.expiresAt,
      now,
      now,
    ],
  );
}

export async function updateGameTableStatus(input: {
  tableId: string;
  status: 'waiting' | 'playing' | 'finished' | 'cancelled' | 'expired';
  guestPlayerId?: string | null;
}): Promise<void> {
  const now = new Date().toISOString();
  if (input.guestPlayerId !== undefined) {
    await getPool().query(
      `UPDATE playx_game_tables
       SET status = $1, guest_player_id = $2, updated_at = $3
       WHERE table_id = $4`,
      [input.status, input.guestPlayerId, now, input.tableId],
    );
  } else {
    await getPool().query(
      `UPDATE playx_game_tables
       SET status = $1, updated_at = $2
       WHERE table_id = $3`,
      [input.status, now, input.tableId],
    );
  }
}

function rowToGameTableRecord(row: {
  table_id: string;
  room_code: string;
  invite_token: string;
  game_id: string;
  is_private: number;
  status: string;
  host_player_id: string;
  guest_player_id: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}): GameTableDbRecord {
  const status =
    row.status === 'waiting' ||
    row.status === 'playing' ||
    row.status === 'finished' ||
    row.status === 'cancelled' ||
    row.status === 'expired'
      ? row.status
      : 'expired';
  return {
    tableId: row.table_id,
    roomCode: row.room_code,
    inviteToken: row.invite_token,
    gameId: row.game_id,
    isPrivate: Boolean(row.is_private),
    status,
    hostPlayerId: row.host_player_id,
    guestPlayerId: row.guest_player_id,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getGameTableByInviteToken(
  rawToken: string,
): Promise<GameTableDbRecord | null> {
  const token = normalizeGameInviteToken(rawToken);
  if (!token) return null;
  const { rows } = await getPool().query<{
    table_id: string;
    room_code: string;
    invite_token: string;
    game_id: string;
    is_private: number;
    status: string;
    host_player_id: string;
    guest_player_id: string | null;
    expires_at: string;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT * FROM playx_game_tables WHERE LOWER(invite_token) = LOWER($1) LIMIT 1`,
    [token],
  );
  return rows[0] ? rowToGameTableRecord(rows[0]) : null;
}

export async function getGameTableByRoomCode(
  rawCode: string,
): Promise<GameTableDbRecord | null> {
  const clean = rawCode.trim().toUpperCase();
  if (!clean) return null;
  const { rows } = await getPool().query<{
    table_id: string;
    room_code: string;
    invite_token: string;
    game_id: string;
    is_private: number;
    status: string;
    host_player_id: string;
    guest_player_id: string | null;
    expires_at: string;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT * FROM playx_game_tables WHERE UPPER(room_code) = $1 ORDER BY created_at DESC LIMIT 1`,
    [clean],
  );
  return rows[0] ? rowToGameTableRecord(rows[0]) : null;
}

export async function recordPendingTelegramTableInvite(params: {
  telegramId: number;
  tableId: string;
  inviteToken: string;
}): Promise<void> {
  if (!Number.isSafeInteger(params.telegramId) || params.telegramId <= 0) return;
  const now = new Date().toISOString();
  await getPool().query(
    `INSERT INTO playx_pending_table_invites (telegram_id, table_id, invite_token, created_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (telegram_id) DO UPDATE SET
       table_id = EXCLUDED.table_id,
       invite_token = EXCLUDED.invite_token,
       created_at = EXCLUDED.created_at`,
    [params.telegramId, params.tableId, params.inviteToken, now],
  );
}

export async function consumePendingTelegramTableInvite(
  telegramId: number | null,
): Promise<{ tableId: string; inviteToken: string } | null> {
  if (!telegramId || !Number.isSafeInteger(telegramId) || telegramId <= 0) {
    return null;
  }
  const db = getPool();
  const { rows } = await db.query<{
    table_id: string;
    invite_token: string;
    created_at: string;
  }>(
    `DELETE FROM playx_pending_table_invites
     WHERE telegram_id = $1
     RETURNING table_id, invite_token, created_at`,
    [telegramId],
  );
  const row = rows[0];
  if (!row) return null;
  // Expire stale pending deep links older than 15 minutes
  const ageMs = Date.now() - Date.parse(row.created_at);
  if (Number.isFinite(ageMs) && ageMs > 15 * 60 * 1000) {
    return null;
  }
  return { tableId: row.table_id, inviteToken: row.invite_token };
}
