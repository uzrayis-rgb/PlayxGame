import 'dotenv/config';
import crypto from 'node:crypto';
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
  buildReferralLinkFromCode,
  buildTableInviteLink,
  checkDatabaseHealth,
  claimAdminPasswordHash,
  consumePendingTelegramTableInvite,
  consumePendingTelegramUnoInvite,
  createSubscriptionChannel,
  deleteChannelLogoByUrl,
  deleteSubscriptionChannel,
  getAdminPasswordHash,
  getChannelLogoBinary,
  getFriendIds,
  getFriendRequests,
  getFriendsList,
  getLeaderboardByCategory,
  getMafiaOverviewData,
  getNotifications,
  getPendingIncomingCount,
  getPlayerMatchHistory,
  getReferralCompetitionData,
  getReferralPrizes,
  getSozOverviewData,
  getSubscriptionConfig,
  getTopLeaderboard,
  getUnoLeaderboard,
  getUnoStatsForPlayer,
  getUnreadNotificationsCount,
  getUserById,
  initDatabase,
  isDatabaseConfigured,
  isPlayerSubscriptionSatisfied,
  markNotificationsRead,
  markWelcomeShown,
  removeFriend,
  replacePrimarySubscriptionChannel,
  respondToFriendRequest,
  getActiveSozPublicRoomForActor,
  getSozPublicRoomSnapshotById,
  saveChannelLogoBinary,
  searchPlayers,
  sendFriendRequest,
  updateReferralPrizes,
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
  broadcastSozGameRoom,
  getActiveRoomForPlayer,
  getOnlinePlayersCount,
  handleWsClientMessage,
  isPlayerOnline,
  pushNotificationToPlayer,
  registerPlayerSocket,
  unregisterPlayerSocket,
} from './server/multiplayer.ts';
import { getActiveUnoRoomForPlayer } from './server/unoManager.ts';
import {
  checkBotAdminPermissionsOnChannels,
  ensureTelegramBotWebhook,
  evaluatePlayerSubscription,
  getBotPublicIdentity,
  handleTelegramWebhookUpdate,
  resolveTelegramChannelMetadata,
  verifyTelegramWebhookSecret,
} from './server/telegramBot.ts';
import { rehydrateMafiaTimers } from './server/mafiaBot.ts';
import {
  advanceSozTurnFromApp,
  createMiniAppSozRoom,
  joinMiniAppSozRoom,
  rehydrateSozTimers,
  rerollSozWordFromApp,
  revealSozWordFromApp,
  setSozStateChangeListener,
  startMiniAppSozRoom,
  stopMiniAppSozRoom,
  submitSozGuessFromApp,
} from './server/sozBot.ts';
import type {
  CheckersDifficulty,
  LeaderboardCategory,
  OnlineCheckersRoomState,
  UnoClientRoomState,
  UserProfile,
  WsClientMessage,
} from './src/shared/types.ts';

const IS_PROD = process.env.NODE_ENV === 'production';
const PORT =
  process.env.NGINX_PORT && process.env.DEFAULT_APP_PORT
    ? Number(process.env.DEFAULT_APP_PORT) || 3000
    : Number(process.env.PORT) || 3000;

function getRequestOrigin(req: express.Request): string | null {
  const host = req.get('x-forwarded-host') || req.get('host');
  if (!host) return null;
  const protoHeader = req.get('x-forwarded-proto') || req.protocol || 'https';
  const proto = protoHeader.split(',')[0]?.trim() || 'https';
  return `${proto}://${host}`;
}

async function enrichProfileReferralLink(
  profile: UserProfile,
  req: express.Request,
): Promise<UserProfile> {
  await getBotPublicIdentity();
  return {
    ...profile,
    referralLink: buildReferralLinkFromCode(
      profile.referralCode,
      getRequestOrigin(req),
    ),
  };
}

function enrichActiveRoomLinks(
  room: OnlineCheckersRoomState | null,
  req: express.Request,
): OnlineCheckersRoomState | null {
  if (!room) return null;
  return {
    ...room,
    inviteUrl: buildTableInviteLink(room.inviteToken, getRequestOrigin(req)),
  };
}

function enrichActiveUnoRoomLinks(
  room: UnoClientRoomState | null,
  req: express.Request,
): UnoClientRoomState | null {
  if (!room) return null;
  return {
    ...room,
    inviteUrl: buildTableInviteLink(room.inviteToken, getRequestOrigin(req)),
  };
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

function getSozActorIdForSession(session: {
  playerId: string;
  telegramId: number | null;
}): number {
  if (typeof session.telegramId === 'number' && Number.isFinite(session.telegramId)) {
    return session.telegramId;
  }
  const digest = crypto.createHash('sha256').update(session.playerId).digest();
  const num = digest.readUInt32BE(0) % 900_000_000;
  return -(100_000 + num);
}

async function bootstrapServer() {
  setSozStateChangeListener((gameId) => {
    broadcastSozGameRoom(gameId).catch((err) => {
      console.error('Soz WS broadcast error:', err);
    });
  });

  if (isDatabaseConfigured()) {
    await initDatabase();
    await Promise.all([rehydrateMafiaTimers(), rehydrateSozTimers()]);
  } else if (IS_PROD) {
    throw new Error('DATABASE_URL environment variable is required in production');
  } else {
    console.warn(
      'Warning: DATABASE_URL is not configured. Database-backed API routes will return 503 until DATABASE_URL is set.',
    );
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '3mb' }));

  app.get('/api/health', async (_req, res) => {
    const dbConfigured = isDatabaseConfigured();
    const database = dbConfigured ? await checkDatabaseHealth() : false;
    res.json({ ok: true, databaseConfigured: dbConfigured, database });
  });

  app.use('/api', (req, res, next) => {
    if (req.path === '/health') {
      next();
      return;
    }
    if (!isDatabaseConfigured()) {
      res.status(503).json({
        error:
          'База данных PostgreSQL не подключена. Добавьте переменную окружения DATABASE_URL.',
      });
      return;
    }
    next();
  });

  // Serve uploaded channel logos from PostgreSQL BYTEA storage
  app.get('/uploads/channel-logos/:filename', async (req, res) => {
    try {
      const filename = String(req.params.filename ?? '');
      if (!/^[a-z0-9-]+\.(png|jpg|webp)$/i.test(filename)) {
        res.status(404).end();
        return;
      }
      if (!isDatabaseConfigured()) {
        res.status(404).end();
        return;
      }

      const logo = await getChannelLogoBinary(filename);
      if (!logo) {
        res.status(404).end();
        return;
      }

      res.setHeader('Content-Type', logo.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(logo.data);
    } catch (err) {
      console.error('Failed to serve channel logo:', err);
      res.status(500).end();
    }
  });

  // Telegram Bot Webhook for /start ref_<USER_ID> attribution & Mini App launch button
  app.post('/api/telegram/webhook', async (req, res) => {
    try {
      if (!process.env.TELEGRAM_BOT_TOKEN?.trim()) {
        res.status(503).json({ ok: false, error: 'Bot token not configured' });
        return;
      }
      const secretHeader = req.headers['x-telegram-bot-api-secret-token'];
      if (!verifyTelegramWebhookSecret(secretHeader)) {
        res.status(401).json({ ok: false, error: 'Unauthorized webhook' });
        return;
      }

      await handleTelegramWebhookUpdate(req.body ?? {}, getRequestOrigin(req));
      res.json({ ok: true });
    } catch (err) {
      console.error('Telegram webhook error:', err);
      res.status(500).json({ ok: false });
    }
  });

  // 1. Telegram / Guest Auth & Session Bootstrap + Subscription Verification
  app.post('/api/auth/telegram', async (req, res) => {
    try {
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

      const referralCode =
        typeof body.referralCode === 'string' ? body.referralCode.trim() : null;

      await getBotPublicIdentity();
      const rawProfile = await upsertUser({
        ...identity,
        referralCode,
        onReferralCreated: (referrerPlayerId, notification) => {
          pushNotificationToPlayer(referrerPlayerId, notification);
        },
      });
      const profile = await enrichProfileReferralLink(rawProfile, req);
      const token = signSessionToken({
        playerId: profile.playerId,
        telegramId: profile.telegramId,
        isTelegramVerified: profile.isTelegramVerified,
      });

      const [
        subscriptionStatus,
        leaderboard,
        history,
        activeRoom,
        activeUnoRoom,
        friendIds,
        pendingRequestsCount,
        unreadNotificationsCount,
        referralCompetition,
      ] = await Promise.all([
        evaluatePlayerSubscription({
          playerId: profile.playerId,
          telegramId: profile.telegramId,
          isTelegramVerified: profile.isTelegramVerified,
        }),
        getTopLeaderboard(3, isPlayerOnline),
        getPlayerMatchHistory(profile.playerId, 25),
        getActiveRoomForPlayer(profile.playerId),
        getActiveUnoRoomForPlayer(profile.playerId),
        getFriendIds(profile.playerId),
        getPendingIncomingCount(profile.playerId),
        getUnreadNotificationsCount(profile.playerId),
        getReferralCompetitionData(),
      ]);

      const [pendingGameInvite, pendingUnoInvite] = await Promise.all([
        !activeRoom && profile.telegramId
          ? consumePendingTelegramTableInvite(profile.telegramId)
          : Promise.resolve(null),
        !activeUnoRoom && profile.telegramId
          ? consumePendingTelegramUnoInvite(profile.telegramId)
          : Promise.resolve(null),
      ]);

      res.json({
        token,
        profile,
        subscriptionStatus,
        leaderboard,
        history,
        onlinePlayers: getOnlinePlayersCount(),
        activeRoom: enrichActiveRoomLinks(activeRoom, req),
        activeUnoRoom: enrichActiveUnoRoomLinks(activeUnoRoom, req),
        pendingGameInviteToken: pendingGameInvite?.inviteToken ?? null,
        pendingUnoInviteToken: pendingUnoInvite?.inviteToken ?? null,
        friendsCount: friendIds.length,
        pendingRequestsCount,
        unreadNotificationsCount,
        referralCompetition,
      });
    } catch (err) {
      console.error('Auth error:', err);
      res.status(500).json({ error: 'Ошибка авторизации на сервере' });
    }
  });

  // 2. Authenticated Platform Bootstrap, Subscription Verify, Profile, Leaderboard, Friends & Notifications
  app.get(
    '/api/bootstrap',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const rawProfile = await getUserById(
          session.playerId,
          session.isTelegramVerified,
        );
        if (!rawProfile) {
          res.status(404).json({ error: 'Профиль игрока не найден' });
          return;
        }
        const profile = await enrichProfileReferralLink(rawProfile, req);

        const [
          subscriptionStatus,
          leaderboard,
          history,
          activeRoom,
          activeUnoRoom,
          friendIds,
          pendingRequestsCount,
          unreadNotificationsCount,
          referralCompetition,
        ] = await Promise.all([
          evaluatePlayerSubscription({
            playerId: profile.playerId,
            telegramId: profile.telegramId,
            isTelegramVerified: session.isTelegramVerified,
          }),
          getTopLeaderboard(3, isPlayerOnline),
          getPlayerMatchHistory(profile.playerId, 25),
          getActiveRoomForPlayer(profile.playerId),
          getActiveUnoRoomForPlayer(profile.playerId),
          getFriendIds(profile.playerId),
          getPendingIncomingCount(profile.playerId),
          getUnreadNotificationsCount(profile.playerId),
          getReferralCompetitionData(),
        ]);

        const [pendingGameInvite, pendingUnoInvite] = await Promise.all([
          !activeRoom && profile.telegramId
            ? consumePendingTelegramTableInvite(profile.telegramId)
            : Promise.resolve(null),
          !activeUnoRoom && profile.telegramId
            ? consumePendingTelegramUnoInvite(profile.telegramId)
            : Promise.resolve(null),
        ]);

        res.json({
          profile,
          subscriptionStatus,
          leaderboard,
          history,
          onlinePlayers: getOnlinePlayersCount(),
          activeRoom: enrichActiveRoomLinks(activeRoom, req),
          activeUnoRoom: enrichActiveUnoRoomLinks(activeUnoRoom, req),
          pendingGameInviteToken: pendingGameInvite?.inviteToken ?? null,
          pendingUnoInviteToken: pendingUnoInvite?.inviteToken ?? null,
          friendsCount: friendIds.length,
          pendingRequestsCount,
          unreadNotificationsCount,
          referralCompetition,
        });
      } catch (err) {
        console.error('Bootstrap error:', err);
        res.status(500).json({ error: 'Ошибка загрузки данных профиля' });
      }
    },
  );

  app.post(
    '/api/subscription/verify',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const profile = await getUserById(
          session.playerId,
          session.isTelegramVerified,
        );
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
      } catch (err) {
        console.error('Subscription verify error:', err);
        res.status(500).json({ error: 'Не удалось проверить подписку' });
      }
    },
  );

  // --- Admin Auth & Channel Subscription Configuration Routes ---

  app.get(
    '/api/admin/status',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const envConfigured = Boolean(process.env.ADMIN_PASSCODE?.trim());
        const dbHash = await getAdminPasswordHash();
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
      } catch (err) {
        console.error('Admin status error:', err);
        res.status(500).json({ error: 'Ошибка проверки статуса администратора' });
      }
    },
  );

  app.post(
    '/api/admin/claim',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        if (process.env.ADMIN_PASSCODE?.trim() || (await getAdminPasswordHash())) {
          res.status(409).json({
            error:
              'Пароль администратора уже настроен. Используйте вход по паролю.',
          });
          return;
        }

        const passcode =
          typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
        if (passcode.length < 6 || passcode.length > 64) {
          res.status(400).json({
            error:
              'Пароль администратора должен содержать от 6 до 64 символов',
          });
          return;
        }

        const hash = hashAdminPassword(passcode);
        const claimed = await claimAdminPasswordHash(hash);
        if (!claimed) {
          res.status(409).json({ error: 'Пароль администратора уже настроен' });
          return;
        }

        const adminToken = signAdminToken(req.authSession!.playerId);
        res.json({ adminToken });
      } catch (err) {
        console.error('Admin claim error:', err);
        res.status(500).json({ error: 'Не удалось сохранить пароль администратора' });
      }
    },
  );

  app.post(
    '/api/admin/login',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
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
          const storedHash = await getAdminPasswordHash();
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
      } catch (err) {
        console.error('Admin login error:', err);
        res.status(500).json({ error: 'Ошибка входа администратора' });
      }
    },
  );

  app.get(
    '/api/admin/subscription',
    requireAdminMiddleware,
    async (_req, res) => {
      try {
        res.json({ config: await getSubscriptionConfig() });
      } catch (err) {
        console.error('Admin subscription get error:', err);
        res.status(500).json({ error: 'Не удалось загрузить настройки подписки' });
      }
    },
  );

  app.patch(
    '/api/admin/subscription/settings',
    requireAdminMiddleware,
    async (req, res) => {
      try {
        const config = await updateSubscriptionSettings({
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

        const { config, removedLogoUrls } =
          await replacePrimarySubscriptionChannel({
            title: resolved.title,
            url: resolved.url,
            chatId: resolved.chatId,
            logoUrl: req.body?.logoUrl,
          });

        for (const logo of removedLogoUrls) {
          await deleteChannelLogoByUrl(logo);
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

  app.post('/api/admin/channels', requireAdminMiddleware, async (req, res) => {
    try {
      await createSubscriptionChannel({
        title: req.body?.title,
        url: req.body?.url,
        chatId: req.body?.chatId,
        logoUrl: req.body?.logoUrl,
      });
      res.json({ config: await getSubscriptionConfig() });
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
    async (req, res) => {
      try {
        const { previousLogoUrl } = await updateSubscriptionChannel(
          String(req.params.channelId ?? ''),
          {
            title: req.body?.title,
            url: req.body?.url,
            chatId: req.body?.chatId,
            logoUrl: req.body?.logoUrl,
          },
        );
        if (previousLogoUrl) {
          await deleteChannelLogoByUrl(previousLogoUrl);
        }
        res.json({ config: await getSubscriptionConfig() });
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
    async (req, res) => {
      try {
        const { deletedLogoUrl } = await deleteSubscriptionChannel(
          String(req.params.channelId ?? ''),
        );
        if (deletedLogoUrl) {
          await deleteChannelLogoByUrl(deletedLogoUrl);
        }
        res.json({ config: await getSubscriptionConfig() });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error ? err.message : 'Не удалось удалить канал',
        });
      }
    },
  );

  app.post(
    '/api/admin/channels/logo',
    requireAdminMiddleware,
    async (req, res) => {
      try {
        const rawData =
          typeof req.body?.dataBase64 === 'string'
            ? req.body.dataBase64.trim()
            : '';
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
        await saveChannelLogoBinary(filename, detected.mime, buf);
        res.json({ logoUrl: `/uploads/channel-logos/${filename}` });
      } catch (err) {
        console.error('Logo upload error:', err);
        res.status(500).json({ error: 'Не удалось сохранить логотип канала' });
      }
    },
  );

  app.post(
    '/api/admin/channels/check-bot',
    requireAdminMiddleware,
    async (_req, res) => {
      try {
        const report = await checkBotAdminPermissionsOnChannels();
        res.json(report);
      } catch (err) {
        console.error('Check bot permissions error:', err);
        res.status(500).json({ error: 'Не удалось проверить права бота' });
      }
    },
  );

  app.get(
    '/api/admin/referral-prizes',
    requireAdminMiddleware,
    async (_req, res) => {
      try {
        const prizes = await getReferralPrizes();
        res.json({ prizes });
      } catch (err) {
        console.error('Admin referral prizes get error:', err);
        res.status(500).json({ error: 'Не удалось загрузить призы конкурса' });
      }
    },
  );

  app.put(
    '/api/admin/referral-prizes',
    requireAdminMiddleware,
    async (req, res) => {
      try {
        const prizes = await updateReferralPrizes({
          firstPrize: req.body?.firstPrize,
          secondPrize: req.body?.secondPrize,
          thirdPrize: req.body?.thirdPrize,
        });
        res.json({ prizes });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Не удалось сохранить призы конкурса',
        });
      }
    },
  );

  app.get(
    '/api/referral-competition',
    requireAuthMiddleware,
    async (_req, res) => {
      try {
        const referralCompetition = await getReferralCompetitionData();
        res.json({ referralCompetition });
      } catch (err) {
        console.error('Referral competition get error:', err);
        res.status(500).json({
          error: 'Не удалось загрузить данные реферального конкурса',
        });
      }
    },
  );

  app.get(
    '/api/mafia/overview',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const [bot, overview] = await Promise.all([
          getBotPublicIdentity(),
          getMafiaOverviewData(session.telegramId),
        ]);
        const botUsername = bot.username;
        res.json({
          mafiaOverview: {
            ...overview,
            botUsername,
            addToGroupUrl: botUsername
              ? `https://t.me/${encodeURIComponent(botUsername)}?startgroup=mafia`
              : null,
          },
        });
      } catch (err) {
        console.error('Mafia overview error:', err);
        res.status(500).json({
          error: 'Не удалось загрузить данные игры Мафия',
        });
      }
    },
  );

  app.get(
    '/api/soz/overview',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const actorId = getSozActorIdForSession(session);
        const [bot, overview, activeRoom] = await Promise.all([
          getBotPublicIdentity(),
          getSozOverviewData(session.telegramId),
          getActiveSozPublicRoomForActor(actorId),
        ]);
        const botUsername = bot.username;
        res.json({
          sozOverview: {
            ...overview,
            botUsername,
            addToGroupUrl: botUsername
              ? `https://t.me/${encodeURIComponent(botUsername)}?startgroup=soz`
              : null,
            activeRoom,
            myActorId: actorId,
          },
        });
      } catch (err) {
        console.error('Hidden Word overview error:', err);
        res.status(500).json({
          error: 'Yashirin So‘z o‘yini ma’lumotlarini yuklab bo‘lmadi',
        });
      }
    },
  );

  app.post(
    '/api/soz/room/create',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const user = await getUserById(session.playerId);
        const actorId = getSozActorIdForSession(session);
        const room = await createMiniAppSozRoom({
          actorId,
          username: user?.username ?? '',
          displayName: user?.displayName ?? 'Ishtirokchi',
        });
        res.json({ room });
      } catch (err) {
        console.error('Create Soz room error:', err);
        res.status(500).json({ error: 'Yashirin So‘z xonasini yaratib bo‘lmadi' });
      }
    },
  );

  app.get(
    '/api/soz/room/:gameId',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const gameId = String(req.params.gameId ?? '').trim();
        const room = gameId ? await getSozPublicRoomSnapshotById(gameId) : null;
        if (!room) {
          res.status(404).json({ error: 'O‘yin topilmadi' });
          return;
        }
        res.json({ room });
      } catch (err) {
        console.error('Get Soz room error:', err);
        res.status(500).json({ error: 'O‘yin ma’lumotlarini yuklab bo‘lmadi' });
      }
    },
  );

  app.post(
    '/api/soz/room/:gameId/join',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const user = await getUserById(session.playerId);
        const actorId = getSozActorIdForSession(session);
        const result = await joinMiniAppSozRoom(String(req.params.gameId ?? ''), {
          actorId,
          username: user?.username ?? '',
          displayName: user?.displayName ?? 'Ishtirokchi',
        });
        if (!result.ok) {
          res.status(result.statusCode ?? 400).json({ error: result.error });
          return;
        }
        res.json({ room: result.room });
      } catch (err) {
        console.error('Join Soz room error:', err);
        res.status(500).json({ error: 'Xonaga qo‘shilib bo‘lmadi' });
      }
    },
  );

  app.post(
    '/api/soz/room/:gameId/start',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const actorId = getSozActorIdForSession(req.authSession!);
        const result = await startMiniAppSozRoom(
          String(req.params.gameId ?? ''),
          actorId,
        );
        if (!result.ok) {
          res.status(result.statusCode ?? 400).json({ error: result.error });
          return;
        }
        res.json({ room: result.room });
      } catch (err) {
        console.error('Start Soz room error:', err);
        res.status(500).json({ error: 'O‘yinni boshlab bo‘lmadi' });
      }
    },
  );

  app.post(
    '/api/soz/room/:gameId/reveal',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const actorId = getSozActorIdForSession(req.authSession!);
        const result = await revealSozWordFromApp(
          String(req.params.gameId ?? ''),
          actorId,
        );
        if (!result.ok) {
          res.status(result.statusCode ?? 403).json({ error: result.error });
          return;
        }
        res.json({
          secretWord: result.secretWord,
          secretCategory: result.secretCategory ?? null,
          room: result.room,
        });
      } catch (err) {
        console.error('Reveal Soz word error:', err);
        res.status(500).json({ error: 'So‘zni ochib bo‘lmadi' });
      }
    },
  );

  app.post(
    '/api/soz/room/:gameId/reroll',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const actorId = getSozActorIdForSession(req.authSession!);
        const result = await rerollSozWordFromApp(
          String(req.params.gameId ?? ''),
          actorId,
        );
        if (!result.ok) {
          res.status(result.statusCode ?? 403).json({ error: result.error });
          return;
        }
        res.json({
          secretWord: result.secretWord,
          secretCategory: result.secretCategory ?? null,
          room: result.room,
        });
      } catch (err) {
        console.error('Reroll Soz word error:', err);
        res.status(500).json({ error: 'Yangi so‘z tanlab bo‘lmadi' });
      }
    },
  );

  app.post(
    '/api/soz/room/:gameId/next',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const actorId = getSozActorIdForSession(req.authSession!);
        const result = await advanceSozTurnFromApp(
          String(req.params.gameId ?? ''),
          actorId,
        );
        if (!result.ok) {
          res.status(result.statusCode ?? 403).json({ error: result.error });
          return;
        }
        res.json({ room: result.room });
      } catch (err) {
        console.error('Next Soz turn error:', err);
        res.status(500).json({ error: 'Navbatni o‘tkazib bo‘lmadi' });
      }
    },
  );

  app.post(
    '/api/soz/room/:gameId/guess',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const actorId = getSozActorIdForSession(req.authSession!);
        const guessText = String(req.body?.guess ?? '');
        const result = await submitSozGuessFromApp(
          String(req.params.gameId ?? ''),
          actorId,
          guessText,
        );
        if (!result.ok) {
          res.status(result.statusCode ?? 400).json({ error: result.error });
          return;
        }
        res.json({
          guessed: result.guessed ?? false,
          cheated: result.cheated ?? false,
          room: result.room,
        });
      } catch (err) {
        console.error('Guess Soz word error:', err);
        res.status(500).json({ error: 'Taxminni tekshirib bo‘lmadi' });
      }
    },
  );

  app.post(
    '/api/soz/room/:gameId/stop',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const actorId = getSozActorIdForSession(req.authSession!);
        const result = await stopMiniAppSozRoom(
          String(req.params.gameId ?? ''),
          actorId,
        );
        if (!result.ok) {
          res.status(result.statusCode ?? 403).json({ error: result.error });
          return;
        }
        res.json({ ok: true });
      } catch (err) {
        console.error('Stop Soz room error:', err);
        res.status(500).json({ error: 'O‘yinni to‘xtatib bo‘lmadi' });
      }
    },
  );

  app.patch(
    '/api/profile',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      const session = req.authSession!;
      try {
        const body = req.body ?? {};
        const updated = await updateUserProfile(
          session.playerId,
          session.isTelegramVerified,
          {
            displayName: body.displayName,
            username: body.username,
            bio: body.bio,
            avatarUrl: body.avatarUrl,
          },
        );
        const profile = await enrichProfileReferralLink(updated, req);
        res.json({ profile });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error ? err.message : 'Не удалось обновить профиль',
        });
      }
    },
  );

  app.post(
    '/api/profile/welcome-seen',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      const session = req.authSession!;
      try {
        const updated = await markWelcomeShown(
          session.playerId,
          session.isTelegramVerified,
        );
        const profile = await enrichProfileReferralLink(updated, req);
        res.json({ profile });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Не удалось сохранить статус приветствия',
        });
      }
    },
  );

  app.get(
    '/api/leaderboard',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const rawCat = String(req.query.category ?? 'global');
        const category: LeaderboardCategory =
          rawCat === 'friends' || rawCat === 'weekly' ? rawCat : 'global';
        const data = await getLeaderboardByCategory(
          category,
          session.playerId,
          isPlayerOnline,
          100,
        );
        res.json(data);
      } catch (err) {
        console.error('Leaderboard error:', err);
        res.status(500).json({ error: 'Не удалось загрузить таблицу лидеров' });
      }
    },
  );

  app.get(
    '/api/uno/leaderboard',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const data = await getUnoLeaderboard(
          session.playerId,
          isPlayerOnline,
          100,
        );
        res.json(data);
      } catch (err) {
        console.error('UNO leaderboard error:', err);
        res.status(500).json({ error: 'Не удалось загрузить рейтинг UNO' });
      }
    },
  );

  app.get(
    '/api/uno/stats',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const unoStats = await getUnoStatsForPlayer(session.playerId);
        res.json({ unoStats });
      } catch (err) {
        console.error('UNO stats error:', err);
        res.status(500).json({ error: 'Не удалось загрузить статистику UNO' });
      }
    },
  );

  app.get(
    '/api/profile/history',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        res.json({ history: await getPlayerMatchHistory(session.playerId, 30) });
      } catch (err) {
        console.error('History error:', err);
        res.status(500).json({ error: 'Не удалось загрузить историю матчей' });
      }
    },
  );

  app.get(
    '/api/friends',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const [friends, reqs] = await Promise.all([
          getFriendsList(session.playerId, isPlayerOnline),
          getFriendRequests(session.playerId),
        ]);
        res.json({
          friends,
          incomingRequests: reqs.incoming,
          outgoingRequests: reqs.outgoing,
        });
      } catch (err) {
        console.error('Friends list error:', err);
        res.status(500).json({ error: 'Не удалось загрузить список друзей' });
      }
    },
  );

  app.get(
    '/api/players/search',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const q = typeof req.query.q === 'string' ? req.query.q : '';
        const results = await searchPlayers(
          q,
          session.playerId,
          isPlayerOnline,
        );
        res.json({ results });
      } catch (err) {
        console.error('Player search error:', err);
        res.status(500).json({ error: 'Ошибка поиска игроков' });
      }
    },
  );

  app.post(
    '/api/friends/request',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      const session = req.authSession!;
      const targetPlayerId =
        typeof req.body?.targetPlayerId === 'string'
          ? req.body.targetPlayerId.trim()
          : '';
      if (!targetPlayerId) {
        res.status(400).json({ error: 'Не указан игрок для заявки' });
        return;
      }
      try {
        const { request, notification } = await sendFriendRequest(
          session.playerId,
          targetPlayerId,
        );
        pushNotificationToPlayer(targetPlayerId, notification);
        res.json({ request });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error ? err.message : 'Не удалось отправить заявку',
        });
      }
    },
  );

  app.post(
    '/api/friends/respond',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      const session = req.authSession!;
      const requestId =
        typeof req.body?.requestId === 'string'
          ? req.body.requestId.trim()
          : '';
      const accept = Boolean(req.body?.accept);
      if (!requestId) {
        res.status(400).json({ error: 'Не указан идентификатор заявки' });
        return;
      }
      try {
        const result = await respondToFriendRequest(
          requestId,
          session.playerId,
          accept,
        );
        if (result.notification) {
          pushNotificationToPlayer(result.fromPlayerId, result.notification);
        }
        res.json({ status: result.status });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Не удалось обработать заявку',
        });
      }
    },
  );

  app.delete(
    '/api/friends/:friendId',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const friendId = String(req.params.friendId ?? '').trim();
        if (!friendId) {
          res.status(400).json({ error: 'Не указан идентификатор друга' });
          return;
        }
        await removeFriend(session.playerId, friendId);
        res.json({ ok: true });
      } catch (err) {
        console.error('Remove friend error:', err);
        res.status(500).json({ error: 'Не удалось удалить друга' });
      }
    },
  );

  app.get(
    '/api/notifications',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const [notifications, unreadCount] = await Promise.all([
          getNotifications(session.playerId, 30),
          getUnreadNotificationsCount(session.playerId),
        ]);
        res.json({ notifications, unreadCount });
      } catch (err) {
        console.error('Notifications error:', err);
        res.status(500).json({ error: 'Не удалось загрузить уведомления' });
      }
    },
  );

  app.post(
    '/api/notifications/read',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        const id = typeof req.body?.id === 'string' ? req.body.id : undefined;
        await markNotificationsRead(session.playerId, id);
        res.json({
          unreadCount: await getUnreadNotificationsCount(session.playerId),
        });
      } catch (err) {
        console.error('Mark notifications read error:', err);
        res.status(500).json({ error: 'Не удалось обновить уведомления' });
      }
    },
  );

  // 3. Server-Verified Checkers Bot Endpoints (gated by mandatory subscription)
  app.post(
    '/api/bot/start',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      try {
        const session = req.authSession!;
        if (!(await isPlayerSubscriptionSatisfied(session.playerId))) {
          res.status(403).json({
            error:
              'Для начала игры подпишитесь на обязательные Telegram-каналы',
          });
          return;
        }
        const difficulty: CheckersDifficulty =
          req.body?.difficulty === 'easy' ? 'easy' : 'medium';
        const match = await startBotMatchSession(session.playerId, difficulty);
        res.json({
          sessionId: match.sessionId,
          board: match.board,
          currentTurn: match.currentTurn,
          difficulty: match.difficulty,
        });
      } catch (err) {
        console.error('Bot start error:', err);
        res.status(500).json({ error: 'Не удалось запустить игру с ботом' });
      }
    },
  );

  app.post(
    '/api/bot/move',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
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
        const result = await submitBotPlayerMove(
          sessionId,
          session.playerId,
          from,
          to,
        );
        const [rawProfile, history] = await Promise.all([
          getUserById(session.playerId, session.isTelegramVerified),
          result.session.finished
            ? getPlayerMatchHistory(session.playerId, 25)
            : Promise.resolve(undefined),
        ]);
        const profile = rawProfile
          ? await enrichProfileReferralLink(rawProfile, req)
          : null;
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
          history,
        });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error ? err.message : 'Ход отклонён сервером',
        });
      }
    },
  );

  app.post(
    '/api/bot/resign',
    requireAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      const session = req.authSession!;
      const sessionId = req.body?.sessionId;
      if (typeof sessionId !== 'string') {
        res.status(400).json({ error: 'Не указан идентификатор партии' });
        return;
      }
      try {
        const result = await resignBotMatchSession(sessionId, session.playerId);
        const [rawProfile, history] = await Promise.all([
          getUserById(session.playerId, session.isTelegramVerified),
          getPlayerMatchHistory(session.playerId, 25),
        ]);
        const profile = rawProfile
          ? await enrichProfileReferralLink(rawProfile, req)
          : null;
        res.json({
          winner: result.winner,
          winReason: result.winReason,
          profile,
          history,
        });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error ? err.message : 'Не удалось завершить партию',
        });
      }
    },
  );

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
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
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

    const reqUrl = new URL(
      request.url ?? '/',
      `http://${request.headers.host || 'localhost'}`,
    );
    if (reqUrl.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    if (!isDatabaseConfigured()) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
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

      registerPlayerSocket(auth.playerId, ws)
        .then(() =>
          Promise.all([
            getActiveRoomForPlayer(auth.playerId),
            getActiveUnoRoomForPlayer(auth.playerId),
          ]),
        )
        .then(([activeRoom, activeUnoRoom]) => {
          if (activeRoom && ws.readyState === 1) {
            ws.send(JSON.stringify({ type: 'ROOM_STATE', room: activeRoom }));
          }
          if (activeUnoRoom && ws.readyState === 1) {
            ws.send(
              JSON.stringify({ type: 'UNO_ROOM_STATE', room: activeUnoRoom }),
            );
          }
        })
        .catch((err) => {
          console.error('WS connection init error:', err);
        });

      ws.on('pong', () => {
        wsAlive.set(ws, true);
      });

      ws.on('message', async (data) => {
        wsAlive.set(ws, true);
        let parsed: WsClientMessage;
        try {
          parsed = JSON.parse(String(data)) as WsClientMessage;
        } catch {
          if (ws.readyState === 1) {
            ws.send(
              JSON.stringify({
                type: 'ERROR',
                message: 'Некорректный формат сообщения',
              }),
            );
          }
          return;
        }
        if (!parsed || typeof parsed.type !== 'string') return;
        try {
          await handleWsClientMessage(auth.playerId, ws, parsed);
        } catch (err) {
          console.error('WS message handling error:', err);
          if (ws.readyState === 1) {
            ws.send(
              JSON.stringify({
                type: 'ERROR',
                message: 'Ошибка обработки игрового события',
              }),
            );
          }
        }
      });

      ws.on('error', () => {
        unregisterPlayerSocket(auth.playerId, ws).catch((err) => {
          console.error('WS unregister error:', err);
        });
      });

      ws.on('close', () => {
        unregisterPlayerSocket(auth.playerId, ws).catch((err) => {
          console.error('WS close unregister error:', err);
        });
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
    ensureTelegramBotWebhook().catch(() => {});
  });
}

bootstrapServer().catch((err) => {
  console.error('Failed to start PLAYX GAME server:', err);
  process.exit(1);
});
