import type {
  AdminChannelCheckResult,
  SubscriptionChannelPublic,
  SubscriptionStatus,
} from '../src/shared/types.ts';
import {
  getSubscriptionConfig,
  recordPlayerSubscriptionVerification,
} from './db.ts';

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
  params: Record<string, string | number>,
): Promise<TelegramApiResponse<T>> {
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
