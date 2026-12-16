import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer } from 'ws';
import {
  hashAdminPassword,
  isTelegramAdminUser,
  requireAdminMiddleware,
  requireAuthMiddleware,
  signAdminToken,
  signSessionToken,
  verifyAdminPasswordHash,
  verifyAdminToken,
  verifyAndExtractTelegramIdentity,
  verifyEnvAdminPasscode,
  verifySessionToken,
  type AuthenticatedRequest,
} from './server/auth.ts';
import {
  claimAdminPasswordHash,
  createSubscriptionChannel,
  deleteSubscriptionChannel,
  getAdminPasswordHash,
  getFriendIds,
  getFriendRequests,
  getFriendsList,
  getLeaderboardByCategory,
  getNotifications,
  getPendingIncomingCount,
  getPlayerMatchHistory,
  getSubscriptionConfig,
  getTopLeaderboard,
  getUnreadNotificationsCount,
  getUserById,
  isPlayerSubscriptionSatisfied,
  markNotificationsRead,
  removeFriend,
  replacePrimarySubscriptionChannel,
  respondToFriendRequest,
  searchPlayers,
  sendFriendRequest,
  updateSubscriptionChannel,
  updateSubscriptionSettings,
  updateUserProfile,
  upsertUser,
} from './server/db.ts';
import {
  resignBotMatchSession,
  startBotMatchSession,
  submitBotPlayerMove,
} from './server/botSessions.ts';
import {
  getActiveRoomForPlayer,
  getOnlinePlayersCount,
  handleWsClientMessage,
  isPlayerOnline,
  pushNotificationToPlayer,
  registerPlayerSocket,
  unregisterPlayerSocket,
} from './server/multiplayer.ts';
import {
  checkBotAdminPermissionsOnChannels,
  evaluatePlayerSubscription,
  resolveTelegramChannelMetadata,
} from './server/telegramBot.ts';
import type {
  CheckersDifficulty,
  LeaderboardCategory,
  WsClientMessage,
} from './src/shared/types.ts';

const PORT = 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const CHANNEL_LOGO_UPLOAD_DIR = path.resolve(
  process.cwd(),
  'data',
  'uploads',
  'channel-logos',
);
if (!fs.existsSync(CHANNEL_LOGO_UPLOAD_DIR)) {
  fs.mkdirSync(CHANNEL_LOGO_UPLOAD_DIR, { recursive: true });
}

function deleteLocalLogoIfOwned(logoUrl: string | null | undefined): void {
  if (!logoUrl || !logoUrl.startsWith('/uploads/channel-logos/')) return;
  const filename = logoUrl.slice('/uploads/channel-logos/'.length);
  if (!/^[a-z0-9-]+\.(png|jpg|webp)$/i.test(filename)) return;
  const resolved = path.resolve(CHANNEL_LOGO_UPLOAD_DIR, filename);
  if (!resolved.startsWith(CHANNEL_LOGO_UPLOAD_DIR + path.sep)) return;
  try {
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch {
    // Ignore file cleanup errors
  }
}

function detectSafeImageFormat(buf: Buffer): {
  ext: 'png' | 'jpg' | 'webp';
  mime: string;
} | null {
  if (buf.length < 12) return null;
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  // JPEG signature: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // WEBP signature: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

async function bootstrapServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '3mb' }));

  // Serve uploaded channel logos safely with strict path confinement
  app.get('/uploads/channel-logos/:filename', (req, res) => {
    const filename = String(req.params.filename ?? '');
    if (!/^[a-z0-9-]+\.(png|jpg|webp)$/i.test(filename)) {
      res.status(404).end();
      return;
    }
    const resolved = path.resolve(CHANNEL_LOGO_UPLOAD_DIR, filename);
    if (!resolved.startsWith(CHANNEL_LOGO_UPLOAD_DIR + path.sep)) {
      res.status(403).end();
      return;
    }
    if (!fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }

    const ext = path.extname(filename).toLowerCase();
    const mime =
      ext === '.png'
        ? 'image/png'
        : ext === '.webp'
          ? 'image/webp'
          : 'image/jpeg';
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(resolved);
  });

  // 1. Telegram / Guest Auth & Session Bootstrap + Subscription Verification
  app.post('/api/auth/telegram', async (req, res) => {
    const body = req.body ?? {};
    const identity = verifyAndExtractTelegramIdentity({
      initDataRaw:
        typeof body.initDataRaw === 'string' ? body.initDataRaw : undefined,
      guestClientId:
        typeof body.guestClientId === 'string' ? body.guestClientId : undefined,
      guestProfile:
        body.guestProfile && typeof body.guestProfile === 'object'
          ? body.guestProfile
          : undefined,
    });

    const profile = upsertUser(identity);
    const token = signSessionToken({
      playerId: profile.playerId,
      telegramId: profile.telegramId,
      isTelegramVerified: profile.isTelegramVerified,
    });

    const subscriptionStatus = await evaluatePlayerSubscription({
      playerId: profile.playerId,
      telegramId: profile.telegramId,
      isTelegramVerified: profile.isTelegramVerified,
    });

    res.json({
      token,
      profile,
      subscriptionStatus,
      leaderboard: getTopLeaderboard(3, isPlayerOnline),
      history: getPlayerMatchHistory(profile.playerId, 25),
      onlinePlayers: getOnlinePlayersCount(),
      activeRoom: getActiveRoomForPlayer(profile.playerId),
      friendsCount: getFriendIds(profile.playerId).length,
      pendingRequestsCount: getPendingIncomingCount(profile.playerId),
      unreadNotificationsCount: getUnreadNotificationsCount(profile.playerId),
    });
  });

  // 2. Authenticated Platform Bootstrap, Subscription Verify, Profile, Leaderboard, Friends & Notifications
  app.get(
    '/api/bootstrap',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      const session = req.authSession!;
      const profile = getUserById(session.playerId, session.isTelegramVerified);
      if (!profile) {
        res.status(404).json({ error: 'Профиль игрока не найден' });
        return;
      }

      const subscriptionStatus = await evaluatePlayerSubscription({
        playerId: profile.playerId,
        telegramId: profile.telegramId,
        isTelegramVerified: session.isTelegramVerified,
      });

      res.json({
        profile,
        subscriptionStatus,
        leaderboard: getTopLeaderboard(3, isPlayerOnline),
        history: getPlayerMatchHistory(profile.playerId, 25),
        onlinePlayers: getOnlinePlayersCount(),
        activeRoom: getActiveRoomForPlayer(profile.playerId),
        friendsCount: getFriendIds(profile.playerId).length,
        pendingRequestsCount: getPendingIncomingCount(profile.playerId),
        unreadNotificationsCount: getUnreadNotificationsCount(profile.playerId),
      });
    },
  );

  app.post(
    '/api/subscription/verify',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      const session = req.authSession!;
      const profile = getUserById(session.playerId, session.isTelegramVerified);
      if (!profile) {
        res.status(404).json({ error: 'Профиль игрока не найден' });
        return;
      }

      const subscriptionStatus = await evaluatePlayerSubscription({
        playerId: profile.playerId,
        telegramId: profile.telegramId,
        isTelegramVerified: session.isTelegramVerified,
      });

      res.json({ subscriptionStatus });
    },
  );

  // --- Admin Auth & Channel Subscription Configuration Routes ---

  app.get('/api/admin/status', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const session = req.authSession!;
    const envConfigured = Boolean(process.env.ADMIN_PASSCODE?.trim());
    const dbHash = getAdminPasswordHash();
    const isTgAdmin = isTelegramAdminUser(session);

    const adminHeader = req.headers['x-admin-token'];
    const rawAdminToken =
      typeof adminHeader === 'string' ? adminHeader.trim() : null;
    const tokenValid = Boolean(verifyAdminToken(rawAdminToken));

    res.json({
      isTelegramAdmin: isTgAdmin,
      passcodeConfigured: envConfigured || Boolean(dbHash),
      needsFirstRunSetup: !envConfigured && !dbHash && !isTgAdmin,
      adminAuthenticated: isTgAdmin || tokenValid,
    });
  });

  app.post('/api/admin/claim', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    if (process.env.ADMIN_PASSCODE?.trim() || getAdminPasswordHash()) {
      res.status(409).json({
        error: 'Пароль администратора уже настроен. Используйте вход по паролю.',
      });
      return;
    }

    const passcode =
      typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 6 || passcode.length > 64) {
      res.status(400).json({
        error: 'Пароль администратора должен содержать от 6 до 64 символов',
      });
      return;
    }

    const hash = hashAdminPassword(passcode);
    const claimed = claimAdminPasswordHash(hash);
    if (!claimed) {
      res.status(409).json({ error: 'Пароль администратора уже настроен' });
      return;
    }

    const adminToken = signAdminToken(req.authSession!.playerId);
    res.json({ adminToken });
  });

  app.post('/api/admin/login', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const passcode =
      typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode) {
      res.status(400).json({ error: 'Введите пароль администратора' });
      return;
    }

    let valid = false;
    if (process.env.ADMIN_PASSCODE?.trim()) {
      valid = verifyEnvAdminPasscode(passcode);
    } else {
      const storedHash = getAdminPasswordHash();
      if (storedHash) {
        valid = verifyAdminPasswordHash(passcode, storedHash);
      }
    }

    if (!valid) {
      res.status(401).json({ error: 'Неверный пароль администратора' });
      return;
    }

    const adminToken = signAdminToken(req.authSession!.playerId);
    res.json({ adminToken });
  });

  app.get('/api/admin/subscription', requireAdminMiddleware, (_req, res) => {
    res.json({ config: getSubscriptionConfig() });
  });

  app.patch(
    '/api/admin/subscription/settings',
    requireAdminMiddleware,
    (req, res) => {
      try {
        const config = updateSubscriptionSettings({
          enabled: req.body?.enabled,
          requiredCount: req.body?.requiredCount,
        });
        res.json({ config });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Не удалось обновить настройки подписки',
        });
      }
    },
  );

  app.put(
    '/api/admin/subscription/channel',
    requireAdminMiddleware,
    async (req, res) => {
      try {
        const channelInput =
          typeof req.body?.channelInput === 'string'
            ? req.body.channelInput
            : typeof req.body?.chatId === 'string' && req.body.chatId.trim()
              ? req.body.chatId
              : typeof req.body?.url === 'string'
                ? req.body.url
                : '';

        const resolved = await resolveTelegramChannelMetadata({
          channelInput,
          title: typeof req.body?.title === 'string' ? req.body.title : undefined,
          url: typeof req.body?.url === 'string' ? req.body.url : undefined,
        });

        const { config, removedLogoUrls } = replacePrimarySubscriptionChannel({
          title: resolved.title,
          url: resolved.url,
          chatId: resolved.chatId,
          logoUrl: req.body?.logoUrl,
        });

        for (const logo of removedLogoUrls) {
          deleteLocalLogoIfOwned(logo);
        }

        res.json({ config });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Не удалось обновить обязательный канал',
        });
      }
    },
  );

  app.post('/api/admin/channels', requireAdminMiddleware, (req, res) => {
    try {
      createSubscriptionChannel({
        title: req.body?.title,
        url: req.body?.url,
        chatId: req.body?.chatId,
        logoUrl: req.body?.logoUrl,
      });
      res.json({ config: getSubscriptionConfig() });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Не удалось добавить канал',
      });
    }
  });

  app.patch(
    '/api/admin/channels/:channelId',
    requireAdminMiddleware,
    (req, res) => {
      try {
        const { previousLogoUrl } = updateSubscriptionChannel(
          String(req.params.channelId ?? ''),
          {
            title: req.body?.title,
            url: req.body?.url,
            chatId: req.body?.chatId,
            logoUrl: req.body?.logoUrl,
          },
        );
        if (previousLogoUrl) {
          deleteLocalLogoIfOwned(previousLogoUrl);
        }
        res.json({ config: getSubscriptionConfig() });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error ? err.message : 'Не удалось обновить канал',
        });
      }
    },
  );

  app.delete(
    '/api/admin/channels/:channelId',
    requireAdminMiddleware,
    (req, res) => {
      try {
        const { deletedLogoUrl } = deleteSubscriptionChannel(
          String(req.params.channelId ?? ''),
        );
        if (deletedLogoUrl) {
          deleteLocalLogoIfOwned(deletedLogoUrl);
        }
        res.json({ config: getSubscriptionConfig() });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error ? err.message : 'Не удалось удалить канал',
        });
      }
    },
  );

  app.post('/api/admin/channels/logo', requireAdminMiddleware, (req, res) => {
    const rawData =
      typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64.trim() : '';
    if (!rawData) {
      res.status(400).json({ error: 'Файл изображения не передан' });
      return;
    }

    const base64Body = rawData.includes(',')
      ? rawData.slice(rawData.indexOf(',') + 1)
      : rawData;

    const buf = Buffer.from(base64Body, 'base64');
    if (buf.length === 0 || buf.length > 1.5 * 1024 * 1024) {
      res.status(400).json({
        error: 'Размер логотипа не должен превышать 1.5 МБ',
      });
      return;
    }

    const detected = detectSafeImageFormat(buf);
    if (!detected) {
      res.status(400).json({
        error: 'Поддерживаются только изображения PNG, JPG или WEBP',
      });
      return;
    }

    const filename = `${crypto.randomUUID()}.${detected.ext}`;
    const resolved = path.resolve(CHANNEL_LOGO_UPLOAD_DIR, filename);
    if (!resolved.startsWith(CHANNEL_LOGO_UPLOAD_DIR + path.sep)) {
      res.status(400).json({ error: 'Некорректный путь сохранения файла' });
      return;
    }

    fs.writeFileSync(resolved, buf);
    res.json({ logoUrl: `/uploads/channel-logos/${filename}` });
  });

  app.post(
    '/api/admin/channels/check-bot',
    requireAdminMiddleware,
    async (_req, res) => {
      const report = await checkBotAdminPermissionsOnChannels();
      res.json(report);
    },
  );

  app.patch('/api/profile', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const session = req.authSession!;
    try {
      const body = req.body ?? {};
      const profile = updateUserProfile(session.playerId, session.isTelegramVerified, {
        displayName: body.displayName,
        username: body.username,
        bio: body.bio,
        avatarUrl: body.avatarUrl,
      });
      res.json({ profile });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось обновить профиль',
      });
    }
  });

  app.get('/api/leaderboard', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const session = req.authSession!;
    const rawCat = String(req.query.category ?? 'global');
    const category: LeaderboardCategory =
      rawCat === 'friends' || rawCat === 'weekly' ? rawCat : 'global';
    const data = getLeaderboardByCategory(
      category,
      session.playerId,
      isPlayerOnline,
      100,
    );
    res.json(data);
  });

  app.get('/api/profile/history', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const session = req.authSession!;
    res.json({ history: getPlayerMatchHistory(session.playerId, 30) });
  });

  app.get('/api/friends', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const session = req.authSession!;
    const friends = getFriendsList(session.playerId, isPlayerOnline);
    const { incoming, outgoing } = getFriendRequests(session.playerId);
    res.json({
      friends,
      incomingRequests: incoming,
      outgoingRequests: outgoing,
    });
  });

  app.get('/api/players/search', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const session = req.authSession!;
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const results = searchPlayers(q, session.playerId, isPlayerOnline);
    res.json({ results });
  });

  app.post('/api/friends/request', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const session = req.authSession!;
    const targetPlayerId =
      typeof req.body?.targetPlayerId === 'string' ? req.body.targetPlayerId.trim() : '';
    if (!targetPlayerId) {
      res.status(400).json({ error: 'Не указан игрок для заявки' });
      return;
    }
    try {
      const { request, notification } = sendFriendRequest(
        session.playerId,
        targetPlayerId,
      );
      pushNotificationToPlayer(targetPlayerId, notification);
      res.json({ request });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось отправить заявку',
      });
    }
  });

  app.post('/api/friends/respond', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const session = req.authSession!;
    const requestId =
      typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
    const accept = Boolean(req.body?.accept);
    if (!requestId) {
      res.status(400).json({ error: 'Не указан идентификатор заявки' });
      return;
    }
    try {
      const result = respondToFriendRequest(requestId, session.playerId, accept);
      if (result.notification) {
        pushNotificationToPlayer(result.fromPlayerId, result.notification);
      }
      res.json({ status: result.status });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось обработать заявку',
      });
    }
  });

  app.delete('/api/friends/:friendId', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const session = req.authSession!;
    const friendId = String(req.params.friendId ?? '').trim();
    if (!friendId) {
      res.status(400).json({ error: 'Не указан идентификатор друга' });
      return;
    }
    removeFriend(session.playerId, friendId);
    res.json({ ok: true });
  });

  app.get('/api/notifications', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const session = req.authSession!;
    res.json({
      notifications: getNotifications(session.playerId, 30),
      unreadCount: getUnreadNotificationsCount(session.playerId),
    });
  });

  app.post('/api/notifications/read', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const session = req.authSession!;
    const id = typeof req.body?.id === 'string' ? req.body.id : undefined;
    markNotificationsRead(session.playerId, id);
    res.json({
      unreadCount: getUnreadNotificationsCount(session.playerId),
    });
  });

  // 3. Server-Verified Checkers Bot Endpoints (gated by mandatory subscription)
  app.post('/api/bot/start', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const session = req.authSession!;
    if (!isPlayerSubscriptionSatisfied(session.playerId)) {
      res.status(403).json({
        error: 'Для начала игры подпишитесь на обязательные Telegram-каналы',
      });
      return;
    }
    const difficulty: CheckersDifficulty =
      req.body?.difficulty === 'easy' ? 'easy' : 'medium';
    const match = startBotMatchSession(session.playerId, difficulty);
    res.json({
      sessionId: match.sessionId,
      board: match.board,
      currentTurn: match.currentTurn,
      difficulty: match.difficulty,
    });
  });

  app.post('/api/bot/move', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const session = req.authSession!;
    const { sessionId, from, to } = req.body ?? {};
    if (
      typeof sessionId !== 'string' ||
      !from ||
      typeof from.row !== 'number' ||
      typeof from.col !== 'number' ||
      !to ||
      typeof to.row !== 'number' ||
      typeof to.col !== 'number'
    ) {
      res.status(400).json({ error: 'Некорректные данные хода' });
      return;
    }

    try {
      const result = submitBotPlayerMove(sessionId, session.playerId, from, to);
      const profile = getUserById(session.playerId, session.isTelegramVerified);
      res.json({
        board: result.session.board,
        currentTurn: result.session.currentTurn,
        mustContinueFrom: result.session.mustContinueFrom,
        moveCount: result.session.moveCount,
        capturedByWhite: result.session.capturedByWhite,
        capturedByBlack: result.session.capturedByBlack,
        kingsPromoted: result.session.kingsPromoted,
        moveHistory: result.session.moveHistory,
        finished: result.session.finished,
        winner: result.session.winner,
        winReason: result.session.winReason,
        aiSteps: result.aiSteps,
        profile,
        history: result.session.finished
          ? getPlayerMatchHistory(session.playerId, 25)
          : undefined,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Ход отклонён сервером',
      });
    }
  });

  app.post('/api/bot/resign', requireAuthMiddleware, (req: AuthenticatedRequest, res) => {
    const session = req.authSession!;
    const sessionId = req.body?.sessionId;
    if (typeof sessionId !== 'string') {
      res.status(400).json({ error: 'Не указан идентификатор партии' });
      return;
    }
    try {
      const result = resignBotMatchSession(sessionId, session.playerId);
      const profile = getUserById(session.playerId, session.isTelegramVerified);
      res.json({
        winner: result.winner,
        winReason: result.winReason,
        profile,
        history: getPlayerMatchHistory(session.playerId, 25),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось завершить партию',
      });
    }
  });

  // 4. Mount Vite dev middlewares or production static bundle
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const wsAlive = new WeakMap<object, boolean>();

  httpServer.on('upgrade', (request, socket, head) => {
    socket.on('error', () => {
      // Ignore abrupt client TCP resets on mobile networks
    });

    const reqUrl = new URL(request.url ?? '/', `http://${request.headers.host || 'localhost'}`);
    if (reqUrl.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    const token = reqUrl.searchParams.get('token');
    const auth = verifySessionToken(token);
    if (!auth) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wsAlive.set(ws, true);
      registerPlayerSocket(auth.playerId, ws);

      const activeRoom = getActiveRoomForPlayer(auth.playerId);
      if (activeRoom && ws.readyState === 1) {
        try {
          ws.send(JSON.stringify({ type: 'ROOM_STATE', room: activeRoom }));
        } catch {
          // Ignore send during abrupt socket close
        }
      }

      ws.on('pong', () => {
        wsAlive.set(ws, true);
      });

      ws.on('message', (data) => {
        wsAlive.set(ws, true);
        try {
          const parsed = JSON.parse(String(data)) as WsClientMessage;
          if (!parsed || typeof parsed.type !== 'string') return;
          handleWsClientMessage(auth.playerId, ws, parsed);
        } catch {
          if (ws.readyState === 1) {
            ws.send(JSON.stringify({ type: 'ERROR', message: 'Некорректный формат сообщения' }));
          }
        }
      });

      ws.on('error', () => {
        unregisterPlayerSocket(auth.playerId, ws);
      });

      ws.on('close', () => {
        unregisterPlayerSocket(auth.playerId, ws);
      });
    });
  });

  setInterval(() => {
    for (const client of wss.clients) {
      if (wsAlive.get(client) === false) {
        try {
          client.terminate();
        } catch {
          // Ignore
        }
        continue;
      }
      wsAlive.set(client, false);
      try {
        client.ping();
      } catch {
        // Ignore
      }
    }
  }, 25000);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`PLAYX GAME server running at http://0.0.0.0:${PORT}`);
  });
}

bootstrapServer().catch((err) => {
  console.error('Failed to start PLAYX GAME server:', err);
  process.exit(1);
});
