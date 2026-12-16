import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';

function resolveSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  try {
    const dataDir = path.resolve(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const secretFile = path.join(dataDir, '.session_secret');
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const created = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, created, { mode: 0o600 });
    return created;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = resolveSessionSecret();

const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7;
const ADMIN_TOKEN_TTL_MS = 1000 * 60 * 60 * 12;

export interface SessionPayload {
  playerId: string;
  telegramId: number | null;
  isTelegramVerified: boolean;
  exp: number;
}

export interface AdminSessionPayload {
  role: 'admin';
  subject: string;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  authSession?: SessionPayload;
  adminSession?: AdminSessionPayload;
}

export interface ParsedTelegramIdentity {
  playerId: string;
  telegramId: number | null;
  username: string;
  firstName: string;
  displayName: string;
  avatarUrl: string | null;
  isTelegramVerified: boolean;
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyAndExtractTelegramIdentity(input: {
  initDataRaw?: string;
  guestClientId?: string;
  guestProfile?: {
    firstName?: string;
    lastName?: string;
    username?: string;
    photoUrl?: string;
  };
}): ParsedTelegramIdentity {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();

  if (input.initDataRaw && typeof input.initDataRaw === 'string') {
    try {
      const params = new URLSearchParams(input.initDataRaw);
      const providedHash = params.get('hash') ?? '';
      const userJson = params.get('user');

      let verifiedByBotToken = false;
      if (botToken && providedHash && providedHash !== 'mock_hash_local_preview') {
        const pairs: string[] = [];
        params.forEach((val, key) => {
          if (key !== 'hash') {
            pairs.push(`${key}=${val}`);
          }
        });
        pairs.sort();
        const dataCheckString = pairs.join('\n');

        const secretKey = crypto
          .createHmac('sha256', 'WebAppData')
          .update(botToken)
          .digest();
        const computedHash = crypto
          .createHmac('sha256', secretKey)
          .update(dataCheckString)
          .digest('hex');

        const authDateSec = Number(params.get('auth_date') ?? '0');
        const isFresh =
          Number.isFinite(authDateSec) &&
          Math.abs(Date.now() / 1000 - authDateSec) < 86400;

        if (safeEqualString(computedHash, providedHash) && isFresh) {
          verifiedByBotToken = true;
        }
      }

      // Only trust Telegram user identity when cryptographically verified with TELEGRAM_BOT_TOKEN
      if (userJson && verifiedByBotToken) {
        const tgUser = JSON.parse(userJson) as {
          id?: number;
          is_bot?: boolean;
          first_name?: string;
          last_name?: string;
          username?: string;
          photo_url?: string;
        };

        if (
          tgUser.is_bot !== true &&
          typeof tgUser.id === 'number' &&
          Number.isFinite(tgUser.id) &&
          tgUser.id > 0
        ) {
          const firstName = tgUser.first_name?.trim() || '';
          const fullName = [tgUser.first_name, tgUser.last_name]
            .filter(Boolean)
            .join(' ')
            .trim();
          const username = tgUser.username?.trim() || `tg_${tgUser.id}`;

          return {
            playerId: `tg_${tgUser.id}`,
            telegramId: tgUser.id,
            username,
            firstName: firstName || fullName || username,
            displayName: fullName || username,
            avatarUrl: tgUser.photo_url ?? null,
            isTelegramVerified: true,
          };
        }
      }
    } catch {
      // Fall through to clean browser guest identity
    }
  }

  const rawGuestId =
    typeof input.guestClientId === 'string' &&
    /^[a-zA-Z0-9_-]{6,48}$/.test(input.guestClientId)
      ? input.guestClientId
      : `guest_${crypto.randomBytes(6).toString('hex')}`;

  const first = input.guestProfile?.firstName?.trim() || 'Игрок';
  const last = input.guestProfile?.lastName?.trim() || '';
  const displayName = [first, last].filter(Boolean).join(' ').slice(0, 32);
  const suffix = rawGuestId.slice(-4).toUpperCase();
  const username =
    input.guestProfile?.username?.trim().slice(0, 24) ||
    `player_${suffix.toLowerCase()}`;

  return {
    playerId: rawGuestId,
    telegramId: null,
    username,
    firstName: first.slice(0, 32),
    displayName,
    avatarUrl: null,
    isTelegramVerified: false,
  };
}

export function signSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const full: SessionPayload = {
    ...payload,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(
  token: string | null | undefined,
): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  if (!safeEqualString(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as SessionPayload;
    if (
      !parsed ||
      typeof parsed.playerId !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function requireAuthMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  const authHeader = req.headers.authorization;
  const token =
    authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;

  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Сессия не авторизована' });
    return;
  }

  req.authSession = session;
  next();
}

// --- Admin Authentication Helpers ---

export function isTelegramAdminUser(session: SessionPayload | undefined): boolean {
  if (!session || !session.isTelegramVerified || !session.telegramId) {
    return false;
  }
  const rawIds = process.env.ADMIN_TELEGRAM_IDS ?? '';
  const allowed = rawIds
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  return allowed.includes(session.telegramId);
}

export function hashAdminPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyAdminPasswordHash(
  password: string,
  storedHash: string,
): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return safeEqualString(derived, hexHash);
}

export function verifyEnvAdminPasscode(passcode: string): boolean {
  const configured = process.env.ADMIN_PASSCODE?.trim();
  if (!configured) return false;
  const digestInput = crypto.createHash('sha256').update(passcode).digest('hex');
  const digestConfigured = crypto
    .createHash('sha256')
    .update(configured)
    .digest('hex');
  return safeEqualString(digestInput, digestConfigured);
}

export function signAdminToken(subject: string): string {
  const full: AdminSessionPayload = {
    role: 'admin',
    subject,
    exp: Date.now() + ADMIN_TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`admin:${encoded}`)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAdminToken(
  token: string | null | undefined,
): AdminSessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`admin:${encoded}`)
    .digest('base64url');

  if (!safeEqualString(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as AdminSessionPayload;
    if (
      !parsed ||
      parsed.role !== 'admin' ||
      typeof parsed.subject !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function requireAdminMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  const adminHeader = req.headers['x-admin-token'];
  const rawAdminToken =
    typeof adminHeader === 'string' ? adminHeader.trim() : null;
  const adminPayload = verifyAdminToken(rawAdminToken);
  if (adminPayload) {
    req.adminSession = adminPayload;
    next();
    return;
  }

  // Also allow verified Telegram Admin ID via standard Bearer session
  const authHeader = req.headers.authorization;
  const userToken =
    authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;
  const userSession = verifySessionToken(userToken);
  if (isTelegramAdminUser(userSession ?? undefined)) {
    req.adminSession = {
      role: 'admin',
      subject: userSession!.playerId,
      exp: userSession!.exp,
    };
    next();
    return;
  }

  res.status(403).json({ error: 'Требуется авторизация администратора' });
}
