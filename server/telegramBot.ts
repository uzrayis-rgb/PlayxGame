import crypto from 'node:crypto';
import type {
  AdminChannelCheckResult,
  SubscriptionChannelPublic,
  SubscriptionStatus,
} from '../src/shared/types.ts';
import {
  getEffectiveBotUsername,
  getSubscriptionConfig,
  markBotPmUserStarted,
  normalizeGameInviteToken,
  normalizeReferralCodeInput,
  normalizeUnoInviteToken,
  recordPendingTelegramReferral,
  recordPendingTelegramTableInvite,
  recordPendingTelegramUnoInvite,
  recordPlayerSubscriptionVerification,
  setResolvedBotUsername,
} from './db.ts';
import { getLiveTableStatusForInvite } from './multiplayer.ts';
import { getLiveUnoTableStatusForInvite } from './unoManager.ts';
import {
  handleMafiaCallbackQuery,
  handleMafiaPrivateStartCommand,
  handleMafiaTextCommand,
  type TelegramCallbackQuery,
} from './mafiaBot.ts';
import {
  handleSozCallbackQuery,
  handleSozGroupMessage,
  handleSozMemberLeft,
  handleSozPrivateStartCommand,
  handleSozTextCommand,
} from './sozBot.ts';

interface TelegramApiResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
}

interface TelegramChatMemberResult {
  status: 'creator' | 'administrator' | 'member' | 'restricted' | 'left' | 'kicked';
  is_member?: boolean;
}

interface TelegramBotMe {
  id: number;
  username?: string;
}

const SUBSCRIBED_STATUSES = new Set(['creator', 'administrator', 'member']);

async function callTelegramBotApi<T>(
  botToken: string,
  method: string,
  params: Record<string, unknown>,
  usePostJson = false,
): Promise<TelegramApiResponse<T>> {
  if (usePostJson) {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(5500),
    });
    return (await res.json()) as TelegramApiResponse<T>;
  }

  const url = new URL(`https://api.telegram.org/bot${botToken}/${method}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, String(v));
  }

  const res = await fetch(url.toString(), {
    method: 'GET',
    signal: AbortSignal.timeout(5500),
  });

  const payload = (await res.json()) as TelegramApiResponse<T>;
  return payload;
}

let cachedBotIdentity: { id: number | null; username: string | null; fetchedAt: number } | null = null;
let botIdentityPromise: Promise<{ id: number | null; username: string | null }> | null = null;

export async function getBotPublicIdentity(): Promise<{
  id: number | null;
  username: string | null;
}> {
  const envUsername = process.env.TELEGRAM_BOT_USERNAME?.replace(/^@+/, '').trim() || null;
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';

  if (!botToken) {
    if (envUsername) setResolvedBotUsername(envUsername);
    return { id: null, username: envUsername };
  }

  const now = Date.now();
  if (cachedBotIdentity && now - cachedBotIdentity.fetchedAt < 1000 * 60 * 30) {
    return { id: cachedBotIdentity.id, username: cachedBotIdentity.username };
  }

  if (botIdentityPromise) return botIdentityPromise;

  botIdentityPromise = (async () => {
    try {
      const me = await callTelegramBotApi<TelegramBotMe>(botToken, 'getMe', {});
      const username = me.ok && me.result?.username ? me.result.username : envUsername;
      const id = me.ok && me.result?.id ? me.result.id : null;
      if (username) {
        setResolvedBotUsername(username);
      }
      cachedBotIdentity = { id, username: username ?? null, fetchedAt: Date.now() };
      return { id, username: username ?? null };
    } catch {
      return { id: null, username: getEffectiveBotUsername() ?? envUsername };
    } finally {
      botIdentityPromise = null;
    }
  })();

  return botIdentityPromise;
}

export function getTelegramWebhookSecretToken(botToken: string): string {
  return crypto
    .createHmac('sha256', 'playx_tg_webhook_secret')
    .update(botToken)
    .digest('hex')
    .slice(0, 48);
}

export function verifyTelegramWebhookSecret(headerValue: unknown): boolean {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  if (!botToken) return false;
  if (typeof headerValue !== 'string' || !headerValue.trim()) return false;
  const expected = getTelegramWebhookSecretToken(botToken);
  const a = Buffer.from(headerValue.trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

let lastWebhookRegisteredBase: string | null = null;

export async function ensureTelegramBotWebhook(appUrlRaw?: string | null): Promise<void> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  if (!botToken) return;

  try {
    await getBotPublicIdentity();
    const base = (appUrlRaw || process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').trim();
    if (!/^https:\/\/[^\s]+$/i.test(base)) {
      return;
    }
    const cleanBase = base.replace(/\/+$/, '');
    if (lastWebhookRegisteredBase === cleanBase) {
      return;
    }
    const webhookUrl = `${cleanBase}/api/telegram/webhook`;
    const secretToken = getTelegramWebhookSecretToken(botToken);

    const res = await callTelegramBotApi(
      botToken,
      'setWebhook',
      {
        url: webhookUrl,
        secret_token: secretToken,
        allowed_updates: ['message', 'callback_query', 'chat_member', 'my_chat_member'],
      },
      true,
    );

    if (res.ok) {
      lastWebhookRegisteredBase = cleanBase;
      console.log(`Telegram bot webhook successfully set to: ${webhookUrl}`);
    } else {
      console.warn(`Failed to set Telegram webhook: ${res.description || 'Unknown error'}`);
    }

    await callTelegramBotApi(
      botToken,
      'setMyCommands',
      {
        commands: [
          { command: 'start', description: 'Открыть PLAYX GAME' },
          { command: 'soz', description: 'Yashirin So‘z o‘yinini boshlash (guruhda)' },
          { command: 'sozholat', description: 'Yashirin So‘z joriy holati va hisobi' },
          { command: 'sozyordam', description: 'Yashirin So‘z qoidalari va buyruqlar' },
          { command: 'soztoxtat', description: 'Yashirin So‘z o‘yinini to‘xtatish' },
          { command: 'mafia', description: 'Начать игру в Мафию (в группе)' },
          { command: 'mafiastatus', description: 'Статус текущей игры в Мафию' },
          { command: 'mafiahelp', description: 'Правила и команды Мафии' },
          { command: 'stopmafia', description: 'Остановить игру в Мафию' },
        ],
      },
      true,
    ).catch(() => {});
  } catch (err) {
    console.warn('Telegram bot initialization warning:', err instanceof Error ? err.message : err);
  }
}

interface TelegramWebhookMessage {
  message_id?: number;
  text?: string;
  from?: {
    id?: number;
    is_bot?: boolean;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  chat?: {
    id?: number;
    type?: string;
    title?: string;
  };
  sender_chat?: {
    id?: number;
  };
  left_chat_member?: {
    id?: number;
    is_bot?: boolean;
  };
}

interface TelegramChatMemberUpdated {
  chat?: {
    id?: number;
    type?: string;
  };
  new_chat_member?: {
    status?: string;
    user?: {
      id?: number;
      is_bot?: boolean;
    };
  };
}

export async function handleTelegramWebhookUpdate(
  update: {
    message?: TelegramWebhookMessage;
    callback_query?: TelegramCallbackQuery;
    chat_member?: TelegramChatMemberUpdated;
  },
  appUrlFallback?: string | null,
): Promise<void> {
  if (update?.chat_member?.chat?.id && update.chat_member.new_chat_member?.user?.id) {
    const newStatus = update.chat_member.new_chat_member.status;
    if (
      (newStatus === 'left' || newStatus === 'kicked') &&
      !update.chat_member.new_chat_member.user.is_bot
    ) {
      await handleSozMemberLeft({
        chatId: update.chat_member.chat.id,
        telegramId: update.chat_member.new_chat_member.user.id,
      });
    }
  }

  if (update?.callback_query) {
    if (await handleSozCallbackQuery(update.callback_query)) {
      return;
    }
    const handledCallback = await handleMafiaCallbackQuery(
      update.callback_query,
    );
    if (handledCallback) return;
  }

  const msg = update?.message;
  if (!msg || !msg.chat || typeof msg.chat.id !== 'number') return;

  if (msg.left_chat_member && typeof msg.left_chat_member.id === 'number' && !msg.left_chat_member.is_bot) {
    await handleSozMemberLeft({
      chatId: msg.chat.id,
      telegramId: msg.left_chat_member.id,
    });
  }

  if (!msg.text || !msg.from) return;
  if (msg.from.is_bot) return;
  if (typeof msg.from.id !== 'number') return;

  const text = msg.text.trim();

  if (msg.chat.type === 'private') {
    const fullName = [msg.from.first_name?.trim(), msg.from.last_name?.trim()]
      .filter(Boolean)
      .join(' ')
      .trim() || (msg.from.username ? `@${msg.from.username}` : `User ${msg.from.id}`);
    await markBotPmUserStarted({
      telegramId: msg.from.id,
      username: msg.from.username ?? '',
      displayName: fullName,
    }).catch(() => {});
  }

  // Handle Hidden Word group/help commands (/soz, /sozholat, /sozyordam, /soztoxtat)
  const handledSozCommand = await handleSozTextCommand({
    text,
    from: {
      id: msg.from.id,
      is_bot: msg.from.is_bot,
      first_name: msg.from.first_name,
      last_name: msg.from.last_name,
      username: msg.from.username,
    },
    chat: {
      id: msg.chat.id,
      type: msg.chat.type,
      title: msg.chat.title,
    },
    sender_chat: msg.sender_chat,
  });
  if (handledSozCommand) return;

  // Handle group & help Mafia commands (/mafia, /mafiastatus, /mafiahelp, /stopmafia)
  const handledMafiaCommand = await handleMafiaTextCommand({
    text,
    from: {
      id: msg.from.id,
      is_bot: msg.from.is_bot,
      first_name: msg.from.first_name,
      last_name: msg.from.last_name,
      username: msg.from.username,
    },
    chat: {
      id: msg.chat.id,
      type: msg.chat.type,
      title: msg.chat.title,
    },
  });
  if (handledMafiaCommand) return;

  // Handle normal non-command group messages for active Hidden Word games
  if (
    (msg.chat.type === 'group' || msg.chat.type === 'supergroup') &&
    !text.startsWith('/')
  ) {
    const handledGuess = await handleSozGroupMessage({
      message_id: msg.message_id,
      text,
      from: {
        id: msg.from.id,
        is_bot: msg.from.is_bot,
        first_name: msg.from.first_name,
        last_name: msg.from.last_name,
        username: msg.from.username,
      },
      chat: {
        id: msg.chat.id,
        type: msg.chat.type,
        title: msg.chat.title,
      },
    });
    if (handledGuess) return;
  }

  const startMatch = /^\/start(?:@[a-zA-Z0-9_]+)?(?:\s+([^\s]+))?/i.exec(text);
  if (!startMatch) return;

  const rawStartParam = startMatch[1]?.trim() || '';

  // Handle Hidden Word private /start deep links (/start soz_<gameId>)
  if (rawStartParam && msg.chat.type === 'private') {
    const handledSozPm = await handleSozPrivateStartCommand({
      user: {
        id: msg.from.id,
        is_bot: msg.from.is_bot,
        first_name: msg.from.first_name,
        last_name: msg.from.last_name,
        username: msg.from.username,
      },
      chatId: msg.chat.id,
      startParam: rawStartParam,
    });
    if (handledSozPm) return;
  }

  // Handle Mafia private role delivery / deep links (/start mafia_role_<gameId> or /start mafia_dm_<gameId>)
  if (rawStartParam && msg.chat.type === 'private') {
    const handledMafiaPm = await handleMafiaPrivateStartCommand({
      user: {
        id: msg.from.id,
        is_bot: msg.from.is_bot,
        first_name: msg.from.first_name,
        last_name: msg.from.last_name,
        username: msg.from.username,
      },
      chatId: msg.chat.id,
      startParam: rawStartParam,
    });
    if (handledMafiaPm) return;
  }

  const gameInviteToken = normalizeGameInviteToken(rawStartParam);
  const unoInviteToken = normalizeUnoInviteToken(rawStartParam);
  const parsedRef =
    gameInviteToken || unoInviteToken
      ? null
      : normalizeReferralCodeInput(rawStartParam);

  let referralRecorded = false;
  if (parsedRef) {
    const res = await recordPendingTelegramReferral({
      telegramId: msg.from.id,
      rawCode: parsedRef.normalizedCode,
    });
    referralRecorded = res.status === 'recorded';
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  if (!botToken) return;

  const firstName = msg.from.first_name?.trim() || msg.from.username?.trim() || 'Игрок';
  const configuredAppUrl = (
    process.env.APP_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    appUrlFallback ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');

  const hasHttpsMiniApp = /^https:\/\/[^\s]+$/i.test(configuredAppUrl);

  if (unoInviteToken) {
    const unoStatus = await getLiveUnoTableStatusForInvite(unoInviteToken);
    const tgPlayerId = `tg_${msg.from.id}`;
    const alreadyMember = Boolean(unoStatus?.joinedPlayerIds.includes(tgPlayerId));
    const canJoin = Boolean(
      unoStatus &&
        ((unoStatus.status === 'waiting' &&
          unoStatus.joinedCount < unoStatus.targetPlayerCount) ||
          alreadyMember),
    );

    if (canJoin && unoStatus) {
      await recordPendingTelegramUnoInvite({
        telegramId: msg.from.id,
        tableId: unoStatus.tableId,
        inviteToken: unoStatus.inviteToken,
      });

      const unoMiniAppUrl = hasHttpsMiniApp
        ? `${configuredAppUrl}?startapp=${encodeURIComponent(unoStatus.inviteToken)}`
        : null;

      const body: Record<string, unknown> = {
        chat_id: msg.chat.id,
        text: [
          `👋 Привет, ${firstName}!`,
          `🃏 Вас пригласили за стол UNO PLAYX GAME (${unoStatus.joinedCount}/${unoStatus.targetPlayerCount} игроков · код: ${unoStatus.roomCode}).`,
          'Нажмите кнопку ниже, чтобы сразу открыть Mini App и войти в комнату!',
        ].join('\n\n'),
      };

      if (unoMiniAppUrl) {
        body.reply_markup = {
          inline_keyboard: [
            [
              {
                text: '🃏 Войти за стол UNO',
                web_app: { url: unoMiniAppUrl },
              },
            ],
          ],
        };
      }

      await callTelegramBotApi(botToken, 'sendMessage', body, true).catch(() => {});
      return;
    }

    let unavailableReason = '❌ Стол UNO не найден или срок приглашения истёк.';
    if (unoStatus?.status === 'finished') {
      unavailableReason = '🏁 Эта партия UNO уже завершена.';
    } else if (unoStatus?.status === 'cancelled') {
      unavailableReason = '🚫 Создатель комнаты UNO отменил игру.';
    } else if (unoStatus?.status === 'expired') {
      unavailableReason = '⌛ Срок действия приглашения в UNO истёк.';
    } else if (unoStatus) {
      unavailableReason = `👥 Стол UNO уже заполнен (${unoStatus.targetPlayerCount}/${unoStatus.targetPlayerCount} игроков).`;
    }

    const fallbackBody: Record<string, unknown> = {
      chat_id: msg.chat.id,
      text: [
        `👋 Привет, ${firstName}!`,
        unavailableReason,
        'Вы можете открыть PLAYX GAME и создать свой стол UNO на 2, 3 или 4 игрока.',
      ].join('\n\n'),
    };
    if (hasHttpsMiniApp) {
      fallbackBody.reply_markup = {
        inline_keyboard: [
          [
            {
              text: '🎮 Открыть PLAYX GAME',
              web_app: { url: configuredAppUrl },
            },
          ],
        ],
      };
    }
    await callTelegramBotApi(botToken, 'sendMessage', fallbackBody, true).catch(
      () => {},
    );
    return;
  }

  if (gameInviteToken) {
    const tableStatus = await getLiveTableStatusForInvite(gameInviteToken);
    const tgPlayerId = `tg_${msg.from.id}`;
    const canJoin = Boolean(
      tableStatus &&
        (tableStatus.status === 'waiting' ||
          tableStatus.hostPlayerId === tgPlayerId ||
          tableStatus.guestPlayerId === tgPlayerId),
    );

    if (canJoin && tableStatus) {
      await recordPendingTelegramTableInvite({
        telegramId: msg.from.id,
        tableId: tableStatus.tableId,
        inviteToken: tableStatus.inviteToken,
      });

      const tableMiniAppUrl = hasHttpsMiniApp
        ? `${configuredAppUrl}?startapp=${encodeURIComponent(tableStatus.inviteToken)}`
        : null;

      const body: Record<string, unknown> = {
        chat_id: msg.chat.id,
        text: [
          `👋 Привет, ${firstName}!`,
          `🎲 Вас пригласили за игровой стол PLAYX GAME (код стола: ${tableStatus.roomCode}).`,
          'Нажмите кнопку ниже, чтобы сразу открыть игру и занять место за столом!',
        ].join('\n\n'),
      };

      if (tableMiniAppUrl) {
        body.reply_markup = {
          inline_keyboard: [
            [
              {
                text: '🎮 Войти за игровой стол',
                web_app: { url: tableMiniAppUrl },
              },
            ],
          ],
        };
      }

      await callTelegramBotApi(botToken, 'sendMessage', body, true).catch(() => {});
      return;
    }

    let unavailableReason = '❌ Игровой стол не найден или срок приглашения истёк.';
    if (tableStatus?.status === 'finished') {
      unavailableReason = '🏁 Эта партия за игровым столом уже завершена.';
    } else if (tableStatus?.status === 'cancelled') {
      unavailableReason = '🚫 Создатель стола уже отменил игру.';
    } else if (tableStatus?.status === 'expired') {
      unavailableReason = '⌛ Срок действия приглашения за игровой стол истёк.';
    } else if (tableStatus) {
      unavailableReason =
        '👥 Игровой стол уже заполнен — за столом могут играть только два игрока.';
    }

    const fallbackBody: Record<string, unknown> = {
      chat_id: msg.chat.id,
      text: [
        `👋 Привет, ${firstName}!`,
        unavailableReason,
        'Вы можете открыть PLAYX GAME и создать новый игровой стол или сыграть с другими игроками.',
      ].join('\n\n'),
    };
    if (hasHttpsMiniApp) {
      fallbackBody.reply_markup = {
        inline_keyboard: [
          [
            {
              text: '🎮 Открыть PLAYX GAME',
              web_app: { url: configuredAppUrl },
            },
          ],
        ],
      };
    }
    await callTelegramBotApi(botToken, 'sendMessage', fallbackBody, true).catch(
      () => {},
    );
    return;
  }

  const miniAppUrl = hasHttpsMiniApp
    ? parsedRef
      ? `${configuredAppUrl}?startapp=${encodeURIComponent(parsedRef.normalizedCode)}`
      : configuredAppUrl
    : null;

  const replyLines = [
    `👋 Привет, ${firstName}!`,
    'Добро пожаловать в PLAYX GAME — рейтинговую игровую арену в Telegram.',
  ];
  if (referralRecorded) {
    replyLines.push('🎁 Приглашение от друга активировано! Запусти игру по кнопке ниже.');
  } else {
    replyLines.push('🎮 Нажми кнопку ниже, чтобы открыть игру, зарабатывать очки и соревноваться с друзьями!');
  }

  const body: Record<string, unknown> = {
    chat_id: msg.chat.id,
    text: replyLines.join('\n\n'),
  };

  if (miniAppUrl) {
    body.reply_markup = {
      inline_keyboard: [
        [
          {
            text: '🎮 Открыть PLAYX GAME',
            web_app: { url: miniAppUrl },
          },
        ],
      ],
    };
  }

  await callTelegramBotApi(botToken, 'sendMessage', body, true).catch(() => {});
}

export async function checkSingleChannelMembership(
  botToken: string,
  chatId: string,
  telegramUserId: number,
): Promise<{
  subscribed: boolean;
  status: string | null;
  botError: string | null;
}> {
  try {
    const data = await callTelegramBotApi<TelegramChatMemberResult>(
      botToken,
      'getChatMember',
      {
        chat_id: chatId,
        user_id: telegramUserId,
      },
    );

    if (!data.ok || !data.result) {
      const desc = data.description || 'Не удалось проверить канал';
      return {
        subscribed: false,
        status: null,
        botError: desc,
      };
    }

    const memberStatus = data.result.status;
    const isMember =
      SUBSCRIBED_STATUSES.has(memberStatus) ||
      (memberStatus === 'restricted' && data.result.is_member === true);

    return {
      subscribed: isMember,
      status: memberStatus,
      botError: null,
    };
  } catch (err) {
    return {
      subscribed: false,
      status: null,
      botError:
        err instanceof Error
          ? err.message
          : 'Таймаут обращения к Telegram Bot API',
    };
  }
}

export async function evaluatePlayerSubscription(params: {
  playerId: string;
  telegramId: number | null;
  isTelegramVerified: boolean;
}): Promise<SubscriptionStatus> {
  const config = await getSubscriptionConfig();
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const botConfigured = botToken.length > 0;
  const telegramUserVerified = Boolean(
    params.isTelegramVerified && params.telegramId && params.telegramId > 0,
  );

  const effectiveRequiredCount = Math.min(
    config.requiredCount,
    config.channels.length,
  );

  // Disabled by Admin OR 0 channels required -> grant access immediately
  if (
    !config.enabled ||
    effectiveRequiredCount <= 0 ||
    config.channels.length === 0
  ) {
    const checkedAt = await recordPlayerSubscriptionVerification(
      params.playerId,
      true,
      config.channels.map((c) => c.id),
    );
    return {
      enabled: config.enabled,
      requiredCount: effectiveRequiredCount,
      isSubscribed: true,
      botConfigured,
      telegramUserVerified,
      errorMessage: null,
      checkedAt,
      channels: config.channels.map((c) => ({
        id: c.id,
        title: c.title,
        url: c.url,
        logoUrl: c.logoUrl,
        subscribed: null,
      })),
    };
  }

  // Mandatory subscription enabled, but server lacks Bot Token
  if (!botConfigured) {
    const checkedAt = await recordPlayerSubscriptionVerification(
      params.playerId,
      false,
      [],
    );
    return {
      enabled: true,
      requiredCount: effectiveRequiredCount,
      isSubscribed: false,
      botConfigured: false,
      telegramUserVerified,
      errorMessage:
        'Проверка подписки невозможна: на сервере не настроен TELEGRAM_BOT_TOKEN.',
      checkedAt,
      channels: config.channels.map((c) => ({
        id: c.id,
        title: c.title,
        url: c.url,
        logoUrl: c.logoUrl,
        subscribed: null,
      })),
    };
  }

  // Mandatory subscription enabled, but session does not carry verified Telegram initData
  if (!telegramUserVerified || !params.telegramId) {
    const checkedAt = await recordPlayerSubscriptionVerification(
      params.playerId,
      false,
      [],
    );
    return {
      enabled: true,
      requiredCount: effectiveRequiredCount,
      isSubscribed: false,
      botConfigured: true,
      telegramUserVerified: false,
      errorMessage:
        'Откройте PLAYX GAME внутри Telegram Mini App, чтобы бот проверил вашу подписку на каналы.',
      checkedAt,
      channels: config.channels.map((c) => ({
        id: c.id,
        title: c.title,
        url: c.url,
        logoUrl: c.logoUrl,
        subscribed: null,
      })),
    };
  }

  // Live check against Telegram Bot API getChatMember for all configured channels
  const checks = await Promise.all(
    config.channels.map(async (channel) => {
      const res = await checkSingleChannelMembership(
        botToken,
        channel.chatId,
        params.telegramId!,
      );
      return { channel, res };
    }),
  );

  const verifiedIds: string[] = [];
  const missingTitles: string[] = [];
  const adminErrors: string[] = [];

  const publicChannels: SubscriptionChannelPublic[] = checks.map(
    ({ channel, res }) => {
      if (res.subscribed) {
        verifiedIds.push(channel.id);
      } else {
        missingTitles.push(channel.title);
        if (res.botError) {
          adminErrors.push(`${channel.title}: ${res.botError}`);
        }
      }
      return {
        id: channel.id,
        title: channel.title,
        url: channel.url,
        logoUrl: channel.logoUrl,
        subscribed: res.subscribed,
      };
    },
  );

  const isSubscribed = verifiedIds.length >= effectiveRequiredCount;
  const checkedAt = await recordPlayerSubscriptionVerification(
    params.playerId,
    isSubscribed,
    verifiedIds,
  );

  let errorMessage: string | null = null;
  if (!isSubscribed) {
    if (adminErrors.length > 0 && verifiedIds.length === 0) {
      errorMessage =
        'Не удалось проверить подписку. Убедитесь, что вы подписались на каналы и бот добавлен в них администратором.';
    } else if (missingTitles.length > 0) {
      errorMessage = `Вы не подписаны на обязательные каналы: ${missingTitles.join(', ')}. Подпишитесь и нажмите «Проверить».`;
    } else {
      errorMessage = `Необходимо подписаться минимум на ${effectiveRequiredCount} канал(а).`;
    }
  }

  return {
    enabled: true,
    requiredCount: effectiveRequiredCount,
    isSubscribed,
    botConfigured: true,
    telegramUserVerified: true,
    errorMessage,
    checkedAt,
    channels: publicChannels,
  };
}

export async function checkBotAdminPermissionsOnChannels(): Promise<{
  botUsername: string | null;
  results: AdminChannelCheckResult[];
}> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const config = await getSubscriptionConfig();

  if (!botToken) {
    return {
      botUsername: null,
      results: config.channels.map((ch) => ({
        channelId: ch.id,
        title: ch.title,
        chatId: ch.chatId,
        ok: false,
        botStatus: null,
        error: 'TELEGRAM_BOT_TOKEN не задан на сервере',
      })),
    };
  }

  const meRes = await callTelegramBotApi<TelegramBotMe>(botToken, 'getMe', {});
  if (!meRes.ok || !meRes.result?.id) {
    return {
      botUsername: null,
      results: config.channels.map((ch) => ({
        channelId: ch.id,
        title: ch.title,
        chatId: ch.chatId,
        ok: false,
        botStatus: null,
        error: meRes.description || 'Недействительный TELEGRAM_BOT_TOKEN',
      })),
    };
  }

  const botId = meRes.result.id;
  const botUsername = meRes.result.username ?? null;

  const results = await Promise.all(
    config.channels.map(async (ch): Promise<AdminChannelCheckResult> => {
      const check = await checkSingleChannelMembership(
        botToken,
        ch.chatId,
        botId,
      );
      const isAdmin =
        check.status === 'administrator' || check.status === 'creator';
      return {
        channelId: ch.id,
        title: ch.title,
        chatId: ch.chatId,
        ok: isAdmin,
        botStatus: check.status,
        error: isAdmin
          ? null
          : check.botError ||
            'Бот найден, но не является администратором этого канала',
      };
    }),
  );

  return { botUsername, results };
}

interface TelegramChatInfo {
  id: number;
  title?: string;
  username?: string;
  invite_link?: string;
}

/**
 * Resolves a channel entered by admin as @username, t.me link, or numeric -100... chat ID.
 * Uses Telegram Bot API getChat when TELEGRAM_BOT_TOKEN is configured to enrich title/link.
 */
export async function resolveTelegramChannelMetadata(input: {
  channelInput: string;
  title?: string;
  url?: string;
}): Promise<{ title: string; url: string; chatId: string }> {
  const raw = input.channelInput.trim();
  if (!raw) {
    throw new Error('Укажите @username, ссылку или ID канала (-100...)');
  }

  let derivedChatId = '';
  let derivedUrl = (input.url ?? '').trim();

  if (/^-100\d{5,20}$/.test(raw) || /^-\d{5,20}$/.test(raw)) {
    derivedChatId = raw;
  } else if (raw.startsWith('@')) {
    const clean = raw.slice(1).trim();
    if (!/^[a-zA-Z0-9_]{3,64}$/.test(clean)) {
      throw new Error('Некорректный @username канала');
    }
    derivedChatId = `@${clean}`;
    if (!derivedUrl) derivedUrl = `https://t.me/${clean}`;
  } else if (/^(https?:\/\/)?(www\.)?(t\.me|telegram\.me)\//i.test(raw)) {
    const normalized = raw.replace(/^http:\/\//i, 'https://');
    const withProto = /^https:\/\//i.test(normalized)
      ? normalized
      : `https://${normalized}`;
    const parsed = new URL(withProto);
    derivedUrl = derivedUrl || parsed.toString();
    const seg = parsed.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
    if (seg && !seg.startsWith('+') && seg !== 'joinchat' && /^[a-zA-Z0-9_]{3,64}$/.test(seg)) {
      derivedChatId = `@${seg}`;
    }
  } else if (/^[a-zA-Z0-9_]{3,64}$/.test(raw)) {
    derivedChatId = `@${raw}`;
    if (!derivedUrl) derivedUrl = `https://t.me/${raw}`;
  } else {
    throw new Error('Введите @username (например, @my_channel) или ID (-100...)');
  }

  let resolvedTitle = (input.title ?? '').trim();
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';

  if (botToken && derivedChatId) {
    try {
      const info = await callTelegramBotApi<TelegramChatInfo>(botToken, 'getChat', {
        chat_id: derivedChatId,
      });
      if (info.ok && info.result) {
        if (!resolvedTitle && info.result.title) {
          resolvedTitle = info.result.title.trim();
        }
        if (!derivedUrl) {
          if (info.result.username) {
            derivedUrl = `https://t.me/${info.result.username}`;
          } else if (info.result.invite_link) {
            derivedUrl = info.result.invite_link;
          }
        }
      }
    } catch {
      // Optional enrichment only; fall back to explicit inputs
    }
  }

  if (!derivedUrl) {
    throw new Error(
      'Для приватного канала по числовому ID укажите также ссылку-приглашение (https://t.me/+...)',
    );
  }

  if (!resolvedTitle) {
    resolvedTitle = derivedChatId || 'Telegram-канал';
  }

  return {
    title: resolvedTitle.slice(0, 64),
    url: derivedUrl,
    chatId: derivedChatId,
  };
}
