import crypto from 'node:crypto';
import {
  advanceSozNextRound,
  createSozRegistrationLobby,
  finishSozGameAndRecordStats,
  getActiveSozGameByChatId,
  getActiveSozGamesWithTimers,
  getEffectiveBotUsername,
  getSozGameById,
  getSozPlayers,
  hasBotPmUserStarted,
  joinSozLobby,
  leaveSozGame,
  markBotPmUserStarted,
  markSozDescriberSpoke,
  pauseSozGame,
  resumeSozGame,
  setSozLobbyMessageId,
  setSozRoundMessageId,
  startSozGameRound,
  type SozGameRecord,
  type SozPlayerRecord,
} from './db.ts';
import {
  doesDescriberCheatWithSecretWord,
  doesMessageGuessSecretWord,
  pickNextSozWord,
} from './sozWords.ts';
import { escapeHtml, formatDurationMmSs } from './mafiaI18n.ts';
import type { TelegramBotTransport, TelegramCallbackQuery } from './mafiaBot.ts';

export const SOZ_MIN_PLAYERS = 3;
export const SOZ_MAX_PLAYERS = 50;
export const SOZ_ROUND_DURATION_MS = 90_000;
export const SOZ_DESCRIBE_TIMEOUT_MS = 35_000;

const defaultTransport: TelegramBotTransport = {
  async callApi<T = any>(method: string, params: Record<string, unknown>) {
    const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
    if (!botToken) {
      return { ok: false, description: 'TELEGRAM_BOT_TOKEN missing', error_code: 503 };
    }
    const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(7000),
    });
    return (await res.json()) as {
      ok: boolean;
      result?: T;
      description?: string;
      error_code?: number;
    };
  },
};

let activeTransport: TelegramBotTransport = defaultTransport;

export function setSozBotTransportForTesting(
  transport: TelegramBotTransport | null,
): void {
  activeTransport = transport ?? defaultTransport;
}

const chatLocks = new Map<number, Promise<void>>();
const roundTimers = new Map<string, NodeJS.Timeout>();
const describeTimers = new Map<string, NodeJS.Timeout>();
const reminderTimers = new Map<string, NodeJS.Timeout>();

function withSozChatLock<T>(chatId: number, fn: () => Promise<T>): Promise<T> {
  const prev = chatLocks.get(chatId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => gate);
  chatLocks.set(chatId, chained);

  return prev.then(fn).finally(() => {
    release();
    if (chatLocks.get(chatId) === chained) {
      chatLocks.delete(chatId);
    }
  });
}

function clearSozGameTimers(gameId: string): void {
  const r = roundTimers.get(gameId);
  if (r) {
    clearTimeout(r);
    roundTimers.delete(gameId);
  }
  const d = describeTimers.get(gameId);
  if (d) {
    clearTimeout(d);
    describeTimers.delete(gameId);
  }
  const rem = reminderTimers.get(gameId);
  if (rem) {
    clearTimeout(rem);
    reminderTimers.delete(gameId);
  }
}

export function clearAllSozTimers(): void {
  for (const t of roundTimers.values()) clearTimeout(t);
  for (const t of describeTimers.values()) clearTimeout(t);
  for (const t of reminderTimers.values()) clearTimeout(t);
  roundTimers.clear();
  describeTimers.clear();
  reminderTimers.clear();
}

function clearDescribeTimerOnly(gameId: string): void {
  const d = describeTimers.get(gameId);
  if (d) {
    clearTimeout(d);
    describeTimers.delete(gameId);
  }
}

function scheduleSozRoundTimers(params: {
  gameId: string;
  chatId: number;
  roundNumber: number;
  roundDelayMs: number;
  describeDelayMs: number | null;
}): void {
  clearSozGameTimers(params.gameId);

  const safeRoundDelay = Math.max(500, params.roundDelayMs);
  const rHandle = setTimeout(() => {
    roundTimers.delete(params.gameId);
    withSozChatLock(params.chatId, async () => {
      await handleRoundTimeout(params.gameId, params.roundNumber);
    }).catch((err) => {
      console.error('Hidden Word round timer error:', err);
    });
  }, safeRoundDelay);
  roundTimers.set(params.gameId, rHandle);

  if (safeRoundDelay > 45_000) {
    const remDelay = safeRoundDelay - 30_000;
    const remHandle = setTimeout(() => {
      reminderTimers.delete(params.gameId);
      withSozChatLock(params.chatId, async () => {
        const g = await getSozGameById(params.gameId);
        if (!g || g.status !== 'active' || g.roundNumber !== params.roundNumber) {
          return;
        }
        await sendGroupMessage(
          g.chatId,
          `⏳ <b>Raund #${g.roundNumber} tugashiga 30 soniya qoldi!</b> Taxminlaringizni yozing!`,
        );
      }).catch(() => {});
    }, remDelay);
    reminderTimers.set(params.gameId, remHandle);
  }

  if (params.describeDelayMs !== null && params.describeDelayMs > 0) {
    const safeDescDelay = Math.max(500, params.describeDelayMs);
    const dHandle = setTimeout(() => {
      describeTimers.delete(params.gameId);
      withSozChatLock(params.chatId, async () => {
        await handleDescribeInactivityTimeout(params.gameId, params.roundNumber);
      }).catch((err) => {
        console.error('Hidden Word describe timer error:', err);
      });
    }, safeDescDelay);
    describeTimers.set(params.gameId, dHandle);
  }
}

export async function rehydrateSozTimers(): Promise<void> {
  const active = await getActiveSozGamesWithTimers();
  const now = Date.now();
  for (const game of active) {
    if (!game.roundEndsAt) continue;
    const endsMs = Date.parse(game.roundEndsAt);
    const roundDelayMs = Number.isFinite(endsMs) ? Math.max(1000, endsMs - now) : 2000;
    let describeDelayMs: number | null = null;
    if (!game.describerSpoke && game.describeDeadlineAt) {
      const descMs = Date.parse(game.describeDeadlineAt);
      describeDelayMs = Number.isFinite(descMs)
        ? Math.max(1000, descMs - now)
        : 2000;
    }
    scheduleSozRoundTimers({
      gameId: game.gameId,
      chatId: game.chatId,
      roundNumber: game.roundNumber,
      roundDelayMs,
      describeDelayMs,
    });
  }
}

function buildDisplayName(from: {
  first_name?: string;
  last_name?: string;
  username?: string;
  id: number;
}): string {
  const full = [from.first_name?.trim(), from.last_name?.trim()]
    .filter(Boolean)
    .join(' ')
    .trim();
  if (full) return full;
  if (from.username?.trim()) return `@${from.username.trim()}`;
  return `O‘yinchi ${from.id}`;
}

function formatUzMention(p: {
  telegramId: number;
  displayName: string;
  username?: string;
}): string {
  const safeName = escapeHtml(p.displayName || p.username || `O‘yinchi ${p.telegramId}`);
  return `<a href="tg://user?id=${p.telegramId}">${safeName}</a>`;
}

function buildBotStartUrl(startParam: string): string | null {
  const botUsername = getEffectiveBotUsername();
  if (!botUsername) return null;
  return `https://t.me/${encodeURIComponent(botUsername)}?start=${encodeURIComponent(startParam)}`;
}

async function isTelegramGroupAdmin(
  chatId: number,
  userId: number,
  senderChatId?: number,
): Promise<boolean> {
  if (senderChatId && senderChatId === chatId) {
    return true;
  }
  const res = await activeTransport
    .callApi<{ status?: string }>('getChatMember', {
      chat_id: chatId,
      user_id: userId,
    })
    .catch(() => ({ ok: false, result: undefined }));
  const status = res.result?.status;
  return status === 'creator' || status === 'administrator';
}

async function verifyUserStartedBotInPm(user: {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
}): Promise<boolean> {
  const startedInDb = await hasBotPmUserStarted(user.id);
  if (startedInDb) {
    return true;
  }
  const res = await activeTransport
    .callApi('sendChatAction', {
      chat_id: user.id,
      action: 'typing',
    })
    .catch(() => ({ ok: false }));
  if (res.ok) {
    await markBotPmUserStarted({
      telegramId: user.id,
      username: user.username ?? '',
      displayName: buildDisplayName(user),
    });
    return true;
  }
  return false;
}

async function sendGroupMessage(
  chatId: number,
  text: string,
  replyMarkup?: Record<string, unknown>,
): Promise<number | null> {
  const body: Record<string, unknown> = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (replyMarkup) body.reply_markup = replyMarkup;
  const res = await activeTransport
    .callApi<{ message_id?: number }>('sendMessage', body)
    .catch(() => ({ ok: false, result: undefined }));
  return res.ok && res.result?.message_id ? res.result.message_id : null;
}

async function editGroupMessage(
  chatId: number,
  messageId: number,
  text: string,
  replyMarkup?: Record<string, unknown>,
): Promise<void> {
  const body: Record<string, unknown> = {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (replyMarkup) body.reply_markup = replyMarkup;
  await activeTransport.callApi('editMessageText', body).catch(() => {});
}

async function answerCallback(
  callbackQueryId: string,
  text?: string,
  showAlert = false,
): Promise<void> {
  await activeTransport
    .callApi('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      text: text?.slice(0, 195),
      show_alert: showAlert,
    })
    .catch(() => {});
}

function buildLobbyPayload(
  game: SozGameRecord,
  players: SozPlayerRecord[],
): { text: string; reply_markup: Record<string, unknown> } {
  const activePlayers = players.filter((p) => p.active);
  const playerLines =
    activePlayers.length === 0
      ? '<i>Hozircha hech kim qo‘shilmagan. Birinchi bo‘lib qo‘shiling!</i>'
      : activePlayers
          .map(
            (p, idx) =>
              `${idx + 1}. ${formatUzMention(p)}${p.username ? ` (@${escapeHtml(p.username)})` : ''}`,
          )
          .join('\n');

  const text = [
    '🎯 <b>PLAYX GAME · YASHIRIN SO‘Z</b>',
    '📝 <b>O‘yinchilarni ro‘yxatga olish</b>',
    'Bir o‘yinchi maxfiy o‘zbekcha so‘zni aytmasdan tushuntiradi — qolganlar guruhda topadi!',
    `👑 Tashabbuskor: <b>${escapeHtml(game.hostName)}</b>`,
    `👥 O‘yinchilar soni: <b>${activePlayers.length}</b> ta (kamida ${SOZ_MIN_PLAYERS} ta)`,
    playerLines,
    '🔒 <b>Muhim:</b> Qo‘shilishdan oldin har bir o‘yinchi botning shaxsiy chatini ochib <b>/start</b> bosishi shart.',
    '🛡 O‘yinni faqat guruh administratorlari boshlashi mumkin.',
  ].join('\n\n');

  const rows: Array<Array<Record<string, unknown>>> = [
    [
      { text: '➕ O‘yinga qo‘shilish', callback_data: `soz:join:${game.gameId}` },
      { text: '❌ O‘yindan chiqish', callback_data: `soz:leave:${game.gameId}` },
    ],
    [
      { text: '▶️ O‘yinni boshlash', callback_data: `soz:start:${game.gameId}` },
      { text: '🛑 Bekor qilish', callback_data: `soz:cancel:${game.gameId}` },
    ],
  ];

  const startBotUrl = buildBotStartUrl(`soz_${game.gameId}`);
  if (startBotUrl) {
    rows.push([{ text: '🤖 Botga o‘tish (/start)', url: startBotUrl }]);
  }

  return {
    text,
    reply_markup: { inline_keyboard: rows },
  };
}

function formatScoreboardLines(players: SozPlayerRecord[]): string {
  const sorted = [...players].sort(
    (a, b) => b.score - a.score || b.roundsWon - a.roundsWon || a.seatNumber - b.seatNumber,
  );
  if (sorted.length === 0) return '<i>O‘yinchilar yo‘q</i>';

  return sorted
    .map((p, idx) => {
      const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`;
      const statusSuffix = p.active ? '' : ' (chiqqan)';
      return `${medal} ${formatUzMention(p)} — <b>${p.score}</b> ochko${statusSuffix}`;
    })
    .join('\n');
}

function buildActiveRoundPayload(
  game: SozGameRecord,
  players: SozPlayerRecord[],
): { text: string; reply_markup: Record<string, unknown> } {
  const describer = players.find((p) => p.telegramId === game.describerTelegramId);
  const describerMention = describer
    ? formatUzMention(describer)
    : `O‘yinchi ${game.describerTelegramId ?? ''}`;

  const activeCount = players.filter((p) => p.active).length;

  let remainingSec = Math.round(SOZ_ROUND_DURATION_MS / 1000);
  if (game.status === 'paused' && game.pausedRemainingMs) {
    remainingSec = Math.max(1, Math.round(game.pausedRemainingMs / 1000));
  } else if (game.roundEndsAt) {
    const ms = Date.parse(game.roundEndsAt) - Date.now();
    remainingSec = Math.max(1, Math.round(ms / 1000));
  }

  if (game.status === 'paused') {
    const text = [
      '⏸ <b>YASHIRIN SO‘Z — O‘YIN PAUZADA</b>',
      `🎲 Raund #${game.roundNumber} · 🎙 Tushuntiruvchi: ${describerMention}`,
      `⏱ Qolgan vaqt: <b>${formatDurationMmSs(remainingSec)}</b> · 👥 Faol o‘yinchilar: <b>${activeCount}</b>`,
      `📊 <b>Joriy natijalar:</b>\n${formatScoreboardLines(players)}`,
    ].join('\n\n');

    return {
      text,
      reply_markup: {
        inline_keyboard: [
          [
            { text: '▶️ Davom ettirish', callback_data: `soz:resume:${game.gameId}` },
            { text: '🛑 O‘yinni to‘xtatish', callback_data: `soz:stop:${game.gameId}` },
          ],
        ],
      },
    };
  }

  const text = [
    `🕵️ <b>RAUND #${game.roundNumber} BOSHLANDI!</b>`,
    `🎙 So‘z tushuntiruvchi: ${describerMention}`,
    '📩 Yashirin so‘z tushuntiruvchiga shaxsiy xabarda yuborildi.\n💬 Qolgan o‘yinchilar, javobingizni guruhga yozing!',
    `⏱ Raund vaqti: <b>${remainingSec} soniya</b> (tushuntirishni boshlash uchun ${Math.round(SOZ_DESCRIBE_TIMEOUT_MS / 1000)} soniya)`,
    `📊 <b>Hisob jadvali:</b>\n${formatScoreboardLines(players)}`,
  ].join('\n\n');

  return {
    text,
    reply_markup: {
      inline_keyboard: [
        [
          { text: '⏸ Pauza', callback_data: `soz:pause:${game.gameId}` },
          { text: '⏭ Keyingi o‘yinchi', callback_data: `soz:skip:${game.gameId}` },
        ],
        [
          { text: '🛑 O‘yinni to‘xtatish', callback_data: `soz:stop:${game.gameId}` },
          { text: '❌ O‘yindan chiqish', callback_data: `soz:leave:${game.gameId}` },
        ],
      ],
    },
  };
}

async function sendSecretWordPm(params: {
  player: SozPlayerRecord;
  word: string;
  categoryLabel: string;
  roundNumber: number;
  chatTitle: string;
}): Promise<boolean> {
  const safeChatTitle = escapeHtml(params.chatTitle || 'Telegram guruhi');
  const text = [
    `🎯 <b>PLAYX GAME · YASHIRIN SO‘Z</b>`,
    `📍 Guruh: <b>${safeChatTitle}</b> · Raund #${params.roundNumber}`,
    `🤫 Sizning yashirin so‘zingiz:\n\n🔑 <b><code>${escapeHtml(params.word.toUpperCase())}</code></b>`,
    `🏷 Mavzu: <b>${escapeHtml(params.categoryLabel)}</b>`,
    `⚠️ <b>Qoida:</b>\n• Bu so‘zni yoki uning o‘zagini guruhda yozmang!\n• Faqat ma’nosini tushuntiring — birinchi topgan o‘yinchi +1 ochko oladi va keyingi tushuntiruvchi bo‘ladi!\n• Boshlash uchun ${Math.round(SOZ_DESCRIBE_TIMEOUT_MS / 1000)} soniya, jami ${Math.round(SOZ_ROUND_DURATION_MS / 1000)} soniya vaqtingiz bor.`,
  ].join('\n\n');

  const res = await activeTransport
    .callApi('sendMessage', {
      chat_id: params.player.telegramId,
      text,
      parse_mode: 'HTML',
    })
    .catch(() => ({ ok: false }));
  return Boolean(res.ok);
}

/**
 * Picks a reachable active player for the next secret word (preferring preferredId),
 * delivers the secret word privately in PM, and returns the selected player & word.
 */
async function prepareDescriberWithPmDelivery(params: {
  chatId: number;
  chatTitle: string;
  roundNumber: number;
  activePlayers: SozPlayerRecord[];
  preferredTelegramId?: number | null;
  excludeTelegramId?: number | null;
  usedWords: string[];
}): Promise<{
  player: SozPlayerRecord;
  word: string;
  categoryLabel: string;
} | null> {
  if (params.activePlayers.length === 0) return null;

  // Build candidate priority order
  const ordered: SozPlayerRecord[] = [];
  if (params.preferredTelegramId) {
    const pref = params.activePlayers.find(
      (p) => p.telegramId === params.preferredTelegramId,
    );
    if (pref) ordered.push(pref);
  }

  const remaining = params.activePlayers.filter(
    (p) => p.telegramId !== params.preferredTelegramId,
  );
  // Shuffle remaining uniformly via CSPRNG
  for (let i = remaining.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = remaining[i];
    remaining[i] = remaining[j];
    remaining[j] = tmp;
  }

  // Push non-excluded players before excluded player (so excluded player goes last unless alone)
  const nonExcluded = remaining.filter(
    (p) => p.telegramId !== params.excludeTelegramId,
  );
  const excluded = remaining.filter(
    (p) => p.telegramId === params.excludeTelegramId,
  );
  ordered.push(...nonExcluded, ...excluded);

  const wordEntry = pickNextSozWord(params.usedWords);

  for (const candidate of ordered) {
    const delivered = await sendSecretWordPm({
      player: candidate,
      word: wordEntry.word,
      categoryLabel: wordEntry.categoryLabel,
      roundNumber: params.roundNumber,
      chatTitle: params.chatTitle,
    });
    if (delivered) {
      return {
        player: candidate,
        word: wordEntry.word,
        categoryLabel: wordEntry.categoryLabel,
      };
    }

    const startUrl = buildBotStartUrl(`soz_${params.chatId}`);
    await sendGroupMessage(
      params.chatId,
      `⚠️ ${formatUzMention(candidate)} shaxsiy chatda botga ruxsat bermagan (yoki botni bloklagan). Shuning uchun maxfiy so‘z boshqa o‘yinchiga yuborilmoqda!`,
      startUrl
        ? {
            inline_keyboard: [[{ text: '🤖 Botga o‘tish (/start)', url: startUrl }]],
          }
        : undefined,
    );
  }

  return null;
}

async function finalizeAndAnnounceGame(params: {
  gameId: string;
  status: 'finished' | 'cancelled';
  reasonText: string;
}): Promise<void> {
  clearSozGameTimers(params.gameId);
  const res = await finishSozGameAndRecordStats({
    gameId: params.gameId,
    status: params.status,
  });
  if (!res.game || !res.finalized) return;

  if (params.status === 'cancelled') {
    if (res.game.lobbyMessageId) {
      await editGroupMessage(
        res.game.chatId,
        res.game.lobbyMessageId,
        `🚫 <b>Yashirin So‘z ro‘yxatga olish bekor qilindi.</b>\n\n${params.reasonText}`,
        {
          inline_keyboard: [
            [{ text: '🔄 Qayta o‘ynash', callback_data: `soz:again:${res.game.gameId}` }],
          ],
        },
      );
      return;
    }
    await sendGroupMessage(
      res.game.chatId,
      `🚫 <b>Yashirin So‘z o‘yini bekor qilindi.</b>\n\n${params.reasonText}`,
      {
        inline_keyboard: [
          [{ text: '🔄 Qayta o‘ynash', callback_data: `soz:again:${res.game.gameId}` }],
        ],
      },
    );
    return;
  }

  const topScore = res.players.reduce((acc, p) => Math.max(acc, p.score), 0);
  const topWinners =
    topScore > 0 ? res.players.filter((p) => p.score === topScore) : [];

  const winnerLine =
    topWinners.length === 1
      ? `🏆 <b>O‘yin g‘olibi:</b> ${formatUzMention(topWinners[0])} — <b>${topScore}</b> ochko!`
      : topWinners.length > 1
        ? `🏆 <b>G‘oliblar (teng ochko):</b> ${topWinners.map((w) => formatUzMention(w)).join(', ')} — <b>${topScore}</b> ochko!`
        : '🤝 <b>O‘yin yakunlandi!</b> Hech kim ochko to‘plamadi.';

  const revealLast =
    res.game.secretWord && res.game.roundNumber >= 1
      ? `🔒 Oxirgi raundning yashirin so‘zi: <b>${escapeHtml(res.game.secretWord)}</b>`
      : null;

  const lines = [
    '🏁 <b>YASHIRIN SO‘Z O‘YINI YAKUNLANDI!</b>',
    params.reasonText,
    winnerLine,
    revealLast,
    `📊 <b>Yakuniy natijalar (${res.game.roundNumber} ta raund):</b>\n${formatScoreboardLines(res.players)}`,
    '✅ O‘yinchilar statistikasi PLAYX GAME bazasida saqlandi!',
  ].filter(Boolean);

  await sendGroupMessage(res.game.chatId, lines.join('\n\n'), {
    inline_keyboard: [
      [{ text: '🔄 Qayta o‘ynash', callback_data: `soz:again:${res.game.gameId}` }],
    ],
  });
}

async function advanceRoundFlow(params: {
  game: SozGameRecord;
  players: SozPlayerRecord[];
  winnerTelegramId?: number | null;
  preferredNextDescriberId?: number | null;
  excludeDescriberId?: number | null;
  transitionNotice?: string | null;
}): Promise<void> {
  const activePlayers = params.players.filter((p) => p.active);
  if (activePlayers.length < 2) {
    await finalizeAndAnnounceGame({
      gameId: params.game.gameId,
      status: 'finished',
      reasonText: '👥 O‘yinda kamida 2 ta faol o‘yinchi qolmagani uchun o‘yin yakunlandi.',
    });
    return;
  }

  const nextRoundNumber = params.game.roundNumber + 1;
  const prepared = await prepareDescriberWithPmDelivery({
    chatId: params.game.chatId,
    chatTitle: params.game.chatTitle,
    roundNumber: nextRoundNumber,
    activePlayers,
    preferredTelegramId: params.preferredNextDescriberId,
    excludeTelegramId: params.excludeDescriberId,
    usedWords: params.game.usedWords,
  });

  if (!prepared) {
    await finalizeAndAnnounceGame({
      gameId: params.game.gameId,
      status: 'finished',
      reasonText:
        '⚠️ Hech bir o‘yinchiga shaxsiy xabar orqali maxfiy so‘z yuborib bo‘lmadi. Botda /start bosilganini tekshiring!',
    });
    return;
  }

  const now = Date.now();
  const roundEndsAt = new Date(now + SOZ_ROUND_DURATION_MS).toISOString();
  const describeDeadlineAt = new Date(now + SOZ_DESCRIBE_TIMEOUT_MS).toISOString();

  const adv = await advanceSozNextRound({
    gameId: params.game.gameId,
    expectedRoundNumber: params.game.roundNumber,
    winnerTelegramId: params.winnerTelegramId,
    nextDescriberTelegramId: prepared.player.telegramId,
    nextSecretWord: prepared.word,
    nextSecretCategory: prepared.categoryLabel,
    roundEndsAt,
    describeDeadlineAt,
  });

  if (!adv.advanced || !adv.game) return;

  if (params.transitionNotice) {
    await sendGroupMessage(adv.game.chatId, params.transitionNotice);
  }

  const payload = buildActiveRoundPayload(adv.game, adv.players);
  const roundMsgId = await sendGroupMessage(
    adv.game.chatId,
    payload.text,
    payload.reply_markup,
  );
  if (roundMsgId) {
    await setSozRoundMessageId(adv.game.gameId, roundMsgId);
  }

  scheduleSozRoundTimers({
    gameId: adv.game.gameId,
    chatId: adv.game.chatId,
    roundNumber: adv.game.roundNumber,
    roundDelayMs: SOZ_ROUND_DURATION_MS,
    describeDelayMs: SOZ_DESCRIBE_TIMEOUT_MS,
  });
}

async function handleRoundTimeout(
  gameId: string,
  expectedRoundNumber: number,
): Promise<void> {
  const game = await getSozGameById(gameId);
  if (!game || game.status !== 'active' || game.roundNumber !== expectedRoundNumber) {
    return;
  }
  const players = await getSozPlayers(gameId);
  const revealed = game.secretWord ? `«<b>${escapeHtml(game.secretWord)}</b>»` : '';

  await advanceRoundFlow({
    game,
    players,
    winnerTelegramId: null,
    excludeDescriberId: game.describerTelegramId,
    transitionNotice: `⌛ <b>Vaqt tugadi!</b> Hech kim ${revealed} so‘zini topa olmadi. Navbat keyingi o‘yinchiga o‘tadi!`,
  });
}

async function handleDescribeInactivityTimeout(
  gameId: string,
  expectedRoundNumber: number,
): Promise<void> {
  const game = await getSozGameById(gameId);
  if (
    !game ||
    game.status !== 'active' ||
    game.roundNumber !== expectedRoundNumber ||
    game.describerSpoke
  ) {
    return;
  }

  clearSozGameTimers(gameId);
  const players = await getSozPlayers(gameId);
  const oldDescriber = players.find(
    (p) => p.telegramId === game.describerTelegramId,
  );
  const mention = oldDescriber
    ? formatUzMention(oldDescriber)
    : `O‘yinchi ${game.describerTelegramId ?? ''}`;

  await advanceRoundFlow({
    game,
    players,
    winnerTelegramId: null,
    excludeDescriberId: game.describerTelegramId,
    transitionNotice: `⏰ ${mention} belgilangan vaqt ichida so‘zni tushuntirmadi — navbat avtomatik ravishda boshqa o‘yinchiga o‘tkazildi!`,
  });
}

/**
 * Handles `/start soz_<gameId>` in private messages so users who came from a group
 * lobby are marked activated and immediately guided back to press Join.
 */
export async function handleSozPrivateStartCommand(params: {
  user: {
    id: number;
    is_bot?: boolean;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  chatId: number;
  startParam: string;
}): Promise<boolean> {
  if (!/^soz_[a-zA-Z0-9_-]{3,40}$/i.test(params.startParam)) {
    return false;
  }

  await markBotPmUserStarted({
    telegramId: params.user.id,
    username: params.user.username ?? '',
    displayName: buildDisplayName(params.user),
  });

  await sendGroupMessage(
    params.chatId,
    [
      `👋 Salom, <b>${escapeHtml(buildDisplayName(params.user))}</b>!`,
      '✅ Bot shaxsiy chatda muvaffaqiyatli faollashtirildi.',
      '🎯 Endi guruhga qaytib <b>«➕ O‘yinga qo‘shilish»</b> tugmasini bosing — Yashirin So‘z o‘yinida qatnashishingiz mumkin!',
    ].join('\n\n'),
  );
  return true;
}

/**
 * Handles `/soz`, `/sozholat`, `/sozyordam`, and `/soztoxtat` commands.
 */
export async function handleSozTextCommand(msg: {
  text: string;
  from: {
    id: number;
    is_bot?: boolean;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  chat: {
    id: number;
    type?: string;
    title?: string;
  };
  sender_chat?: { id?: number };
}): Promise<boolean> {
  if (msg.from.is_bot) return false;
  const rawText = msg.text.trim();
  const cmdMatch = /^\/([a-zA-Z0-9_]+)(?:@([a-zA-Z0-9_]+))?/i.exec(rawText);
  if (!cmdMatch) return false;

  const cmd = cmdMatch[1].toLowerCase();
  const targetBot = cmdMatch[2]?.toLowerCase();
  const myBot = getEffectiveBotUsername()?.toLowerCase();
  if (targetBot && myBot && targetBot !== myBot) {
    return false;
  }

  if (!['soz', 'sozholat', 'sozyordam', 'soztoxtat'].includes(cmd)) {
    return false;
  }

  const isGroup = msg.chat.type === 'group' || msg.chat.type === 'supergroup';
  const botUsername = getEffectiveBotUsername();

  if (!isGroup) {
    await markBotPmUserStarted({
      telegramId: msg.from.id,
      username: msg.from.username ?? '',
      displayName: buildDisplayName(msg.from),
    });
    const addToGroupUrl = botUsername
      ? `https://t.me/${encodeURIComponent(botUsername)}?startgroup=soz`
      : null;

    await sendGroupMessage(
      msg.chat.id,
      [
        '🎯 <b>Yashirin So‘z</b> o‘yini Telegram guruhlarida o‘ynaladi!',
        '1️⃣ Botni guruhingizga qo‘shing.\n2️⃣ Barcha o‘yinchilar bot bilan shaxsiy chatda /start bosgan bo‘lishi kerak.\n3️⃣ Guruhda <b>/soz</b> buyrug‘ini yuboring!',
      ].join('\n\n'),
      addToGroupUrl
        ? {
            inline_keyboard: [
              [{ text: '➕ Botni guruhga qo‘shish', url: addToGroupUrl }],
            ],
          }
        : undefined,
    );
    return true;
  }

  if (cmd === 'sozyordam') {
    await sendGroupMessage(
      msg.chat.id,
      [
        '📖 <b>YASHIRIN SO‘Z — QOIDALAR VA BUYRUQLAR</b>',
        '1️⃣ Guruhda <b>/soz</b> orqali ro‘yxat ochiladi. Kamida 3 ta o‘yinchi yig‘ilishi kerak.\n2️⃣ Qo‘shilish uchun avval botda <b>/start</b> bosing.\n3️⃣ Faqat guruh adminlari <b>«▶️ O‘yinni boshlash»</b> tugmasini bosa oladi.\n4️⃣ Bot tasodifiy bir o‘yinchiga shaxsiy xabarda yashirin so‘z yuboradi.\n5️⃣ U guruhda so‘zning o‘zini aytmasdan tushuntiradi, qolganlar topadi!\n6️⃣ Birinchi to‘g‘ri topgan +1 ochko oladi va keyingi raund tushuntiruvchisiga aylanadi.',
        '⌨️ <b>Buyruqlar:</b>\n• <code>/soz</code> — O‘yin ochish\n• <code>/sozholat</code> — Joriy raund va hisob\n• <code>/soztoxtat</code> — O‘yinni to‘xtatish (admin)',
        'ℹ️ <i>Eslatma: Bot guruhdagi javoblarni o‘qishi uchun uni guruh admini qiling yoki @BotFather da Privacy Mode ni o‘chiring.</i>',
      ].join('\n\n'),
    );
    return true;
  }

  return withSozChatLock(msg.chat.id, async () => {
    const existing = await getActiveSozGameByChatId(msg.chat.id);

    if (cmd === 'soz') {
      if (existing) {
        const players = await getSozPlayers(existing.gameId);
        if (existing.status === 'registration') {
          const payload = buildLobbyPayload(existing, players);
          const msgId = await sendGroupMessage(
            msg.chat.id,
            payload.text,
            payload.reply_markup,
          );
          if (msgId) await setSozLobbyMessageId(existing.gameId, msgId);
        } else {
          const payload = buildActiveRoundPayload(existing, players);
          await sendGroupMessage(msg.chat.id, payload.text, payload.reply_markup);
        }
        return true;
      }

      const created = await createSozRegistrationLobby({
        chatId: msg.chat.id,
        chatTitle: msg.chat.title ?? 'Telegram guruhi',
        hostTelegramId: msg.from.id,
        hostUsername: msg.from.username ?? '',
        hostDisplayName: buildDisplayName(msg.from),
      });

      const payload = buildLobbyPayload(created.game, created.players);
      const msgId = await sendGroupMessage(
        msg.chat.id,
        payload.text,
        payload.reply_markup,
      );
      if (msgId) {
        await setSozLobbyMessageId(created.game.gameId, msgId);
      }
      return true;
    }

    if (cmd === 'sozholat') {
      if (!existing) {
        await sendGroupMessage(
          msg.chat.id,
          'ℹ️ Hozirda bu guruhda faol <b>Yashirin So‘z</b> o‘yini yo‘q. Boshlash uchun <code>/soz</code> yuboring.',
        );
        return true;
      }
      const players = await getSozPlayers(existing.gameId);
      if (existing.status === 'registration') {
        const payload = buildLobbyPayload(existing, players);
        await sendGroupMessage(msg.chat.id, payload.text, payload.reply_markup);
      } else {
        const payload = buildActiveRoundPayload(existing, players);
        await sendGroupMessage(msg.chat.id, payload.text, payload.reply_markup);
      }
      return true;
    }

    if (cmd === 'soztoxtat') {
      if (!existing) {
        await sendGroupMessage(
          msg.chat.id,
          'ℹ️ To‘xtatish uchun faol <b>Yashirin So‘z</b> o‘yini topilmadi.',
        );
        return true;
      }
      const isAdmin = await isTelegramGroupAdmin(
        msg.chat.id,
        msg.from.id,
        msg.sender_chat?.id,
      );
      if (!isAdmin) {
        await sendGroupMessage(
          msg.chat.id,
          '⛔ O‘yinni faqat guruh administratorlari to‘xtatishi mumkin.',
        );
        return true;
      }

      await finalizeAndAnnounceGame({
        gameId: existing.gameId,
        status: existing.status === 'registration' ? 'cancelled' : 'finished',
        reasonText: `🛑 O‘yin administrator <b>${escapeHtml(buildDisplayName(msg.from))}</b> tomonidan to‘xtatildi.`,
      });
      return true;
    }

    return false;
  });
}

/**
 * Handles normal text messages inside groups for active Hidden Word games:
 * - Anti-cheat detection if the describer writes the secret word.
 * - First correct answer matching for other active players.
 */
export async function handleSozGroupMessage(msg: {
  message_id?: number;
  text: string;
  from: {
    id: number;
    is_bot?: boolean;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  chat: {
    id: number;
    type?: string;
    title?: string;
  };
}): Promise<boolean> {
  if (msg.from.is_bot) return false;
  const isGroup = msg.chat.type === 'group' || msg.chat.type === 'supergroup';
  if (!isGroup) return false;
  if (msg.text.trim().startsWith('/')) return false;

  // Quick check outside lock first so unrelated groups don't pay lock overhead
  const quickCheck = await getActiveSozGameByChatId(msg.chat.id);
  if (!quickCheck || quickCheck.status !== 'active') return false;

  return withSozChatLock(msg.chat.id, async () => {
    const game = await getActiveSozGameByChatId(msg.chat.id);
    if (!game || game.status !== 'active' || !game.secretWord) return false;

    const players = await getSozPlayers(game.gameId);
    const senderPlayer = players.find((p) => p.telegramId === msg.from.id && p.active);
    if (!senderPlayer) {
      return false;
    }

    // 1. Message sent by the current describer
    if (msg.from.id === game.describerTelegramId) {
      if (doesDescriberCheatWithSecretWord(msg.text, game.secretWord)) {
        clearSozGameTimers(game.gameId);
        if (msg.message_id) {
          await activeTransport
            .callApi('deleteMessage', {
              chat_id: msg.chat.id,
              message_id: msg.message_id,
            })
            .catch(() => {});
        }
        const leakedWord = escapeHtml(game.secretWord);
        await advanceRoundFlow({
          game,
          players,
          winnerTelegramId: null,
          excludeDescriberId: senderPlayer.telegramId,
          transitionNotice: [
            `🚫 <b>Qoida buzildi!</b> ${formatUzMention(senderPlayer)} yashirin so‘zni guruhda aytib qo‘ydi («<b>${leakedWord}</b>»).`,
            'Raund bekor qilindi va ochko berilmadi. Navbat keyingi o‘yinchiga o‘tkaziladi!',
          ].join('\n'),
        });
        return true;
      }

      // Valid clue message from describer -> clear describe inactivity timer
      if (!game.describerSpoke) {
        await markSozDescriberSpoke(game.gameId, game.roundNumber);
        clearDescribeTimerOnly(game.gameId);
      }
      return true;
    }

    // 2. Message sent by a guessing active player
    if (doesMessageGuessSecretWord(msg.text, game.secretWord)) {
      clearSozGameTimers(game.gameId);
      const guessedWord = escapeHtml(game.secretWord);
      const updatedProjected = players.map((p) =>
        p.telegramId === senderPlayer.telegramId
          ? { ...p, score: p.score + 1, roundsWon: p.roundsWon + 1 }
          : p,
      );

      await advanceRoundFlow({
        game,
        players: updatedProjected,
        winnerTelegramId: senderPlayer.telegramId,
        preferredNextDescriberId: senderPlayer.telegramId,
        transitionNotice: [
          `🎉 <b>TO‘G‘RI JAVOB!</b>`,
          `🏆 ${formatUzMention(senderPlayer)} «<b>${guessedWord}</b>» so‘zini birinchi bo‘lib topdi va <b>+1 ochko</b> oldi!`,
          `🎯 Endi navbat ${formatUzMention(senderPlayer)} da — yangi yashirin so‘z shaxsiy chatga yuborildi!`,
        ].join('\n\n'),
      });
      return true;
    }

    return false;
  });
}

/**
 * Handles a player leaving or being removed from the Telegram group mid-game.
 */
export async function handleSozMemberLeft(params: {
  chatId: number;
  telegramId: number;
}): Promise<void> {
  const quick = await getActiveSozGameByChatId(params.chatId);
  if (!quick) return;

  await withSozChatLock(params.chatId, async () => {
    const game = await getActiveSozGameByChatId(params.chatId);
    if (!game) return;

    const leftRes = await leaveSozGame({
      gameId: game.gameId,
      telegramId: params.telegramId,
    });
    if (leftRes.outcome !== 'left' || !leftRes.game) return;

    if (leftRes.game.status === 'registration') {
      if (leftRes.game.lobbyMessageId) {
        const payload = buildLobbyPayload(leftRes.game, leftRes.players);
        await editGroupMessage(
          leftRes.game.chatId,
          leftRes.game.lobbyMessageId,
          payload.text,
          payload.reply_markup,
        );
      }
      return;
    }

    const leavingPlayer = leftRes.players.find(
      (p) => p.telegramId === params.telegramId,
    );
    const leftMention = leavingPlayer
      ? formatUzMention(leavingPlayer)
      : `O‘yinchi ${params.telegramId}`;

    const remainingActive = leftRes.players.filter((p) => p.active);
    if (remainingActive.length < 2) {
      await finalizeAndAnnounceGame({
        gameId: leftRes.game.gameId,
        status: 'finished',
        reasonText: `🚪 ${leftMention} guruhdan chiqib ketgani sababli faol o‘yinchilar yetarli qolmadi.`,
      });
      return;
    }

    if (leftRes.game.describerTelegramId === params.telegramId) {
      clearSozGameTimers(leftRes.game.gameId);
      await advanceRoundFlow({
        game: leftRes.game,
        players: leftRes.players,
        winnerTelegramId: null,
        excludeDescriberId: params.telegramId,
        transitionNotice: `🚪 So‘z tushuntiruvchi ${leftMention} guruhdan chiqib ketdi. Raund boshqa o‘yinchiga o‘tkazildi!`,
      });
    } else {
      await sendGroupMessage(
        leftRes.game.chatId,
        `🚪 ${leftMention} guruhni tark etdi. Qolgan faol o‘yinchilar: <b>${remainingActive.length}</b> ta.`,
      );
    }
  });
}

/**
 * Handles inline keyboard callbacks prefixed with `soz:`.
 */
export async function handleSozCallbackQuery(
  query: TelegramCallbackQuery,
): Promise<boolean> {
  const data = query.data?.trim() || '';
  if (!data.startsWith('soz:')) return false;

  const parts = data.split(':');
  const action = parts[1] ?? '';
  const gameId = parts[2] ?? '';

  if (!gameId) {
    await answerCallback(query.id, '❌ Noto‘g‘ri tugma ma’lumoti.', true);
    return true;
  }

  const chatId = query.message?.chat?.id;
  const gameSnapshot = await getSozGameById(gameId);
  const targetChatId = chatId ?? gameSnapshot?.chatId;
  if (!targetChatId) {
    await answerCallback(query.id, '❌ O‘yin topilmadi.', true);
    return true;
  }

  await withSozChatLock(targetChatId, async () => {
    const game = await getSozGameById(gameId);
    if (!game) {
      await answerCallback(query.id, '❌ Bu o‘yin allaqachon tugagan.', true);
      return;
    }

    if (action === 'join') {
      if (game.status !== 'registration') {
        await answerCallback(
          query.id,
          '⛔ O‘yin allaqachon boshlangan yoki tugagan.',
          true,
        );
        return;
      }

      const hasStartedPm = await verifyUserStartedBotInPm(query.from);
      if (!hasStartedPm) {
        await answerCallback(
          query.id,
          '⚠️ Avval botning shaxsiy chatini ochib /start tugmasini bosing!\n\nKeyin guruhga qaytib «➕ O‘yinga qo‘shilish» tugmasini bosing.',
          true,
        );
        const startUrl = buildBotStartUrl(`soz_${game.gameId}`);
        await sendGroupMessage(
          game.chatId,
          `🔒 ${formatUzMention({
            telegramId: query.from.id,
            displayName: buildDisplayName(query.from),
            username: query.from.username,
          })}, o‘yinga qo‘shilish uchun avval botning shaxsiy chatiga kirib <b>/start</b> bosing!`,
          startUrl
            ? {
                inline_keyboard: [[{ text: '🤖 Botga o‘tish (/start)', url: startUrl }]],
              }
            : undefined,
        );
        return;
      }

      const joinRes = await joinSozLobby({
        gameId: game.gameId,
        telegramId: query.from.id,
        username: query.from.username ?? '',
        displayName: buildDisplayName(query.from),
        maxPlayers: SOZ_MAX_PLAYERS,
      });

      if (joinRes.outcome === 'already_joined') {
        await answerCallback(query.id, 'ℹ️ Siz allaqachon ro‘yxatdasiz!', false);
        return;
      }
      if (joinRes.outcome === 'full') {
        await answerCallback(
          query.id,
          `⛔ O‘yin to‘ldi (maksimum ${SOZ_MAX_PLAYERS} o‘yinchi).`,
          true,
        );
        return;
      }
      if (joinRes.outcome === 'closed' || !joinRes.game) {
        await answerCallback(query.id, '⛔ Ro‘yxatga olish yopilgan.', true);
        return;
      }

      await answerCallback(query.id, '✅ Siz o‘yinga qo‘shildingiz!', false);
      if (joinRes.game.lobbyMessageId) {
        const payload = buildLobbyPayload(joinRes.game, joinRes.players);
        await editGroupMessage(
          joinRes.game.chatId,
          joinRes.game.lobbyMessageId,
          payload.text,
          payload.reply_markup,
        );
      }
      return;
    }

    if (action === 'leave') {
      const leaveRes = await leaveSozGame({
        gameId: game.gameId,
        telegramId: query.from.id,
      });
      if (leaveRes.outcome === 'not_in_game') {
        await answerCallback(query.id, 'ℹ️ Siz o‘yin ro‘yxatida emassiz.', false);
        return;
      }
      if (leaveRes.outcome === 'closed' || !leaveRes.game) {
        await answerCallback(query.id, 'ℹ️ O‘yin allaqachon tugagan.', false);
        return;
      }

      await answerCallback(query.id, '🚪 Siz o‘yindan chiqdingiz.', false);
      if (leaveRes.game.status === 'registration') {
        if (leaveRes.game.lobbyMessageId) {
          const payload = buildLobbyPayload(leaveRes.game, leaveRes.players);
          await editGroupMessage(
            leaveRes.game.chatId,
            leaveRes.game.lobbyMessageId,
            payload.text,
            payload.reply_markup,
          );
        }
        return;
      }

      const remainingActive = leaveRes.players.filter((p) => p.active);
      if (remainingActive.length < 2) {
        await finalizeAndAnnounceGame({
          gameId: leaveRes.game.gameId,
          status: 'finished',
          reasonText: '🚪 Faol o‘yinchilar 2 tadan kam qolgani uchun o‘yin yakunlandi.',
        });
        return;
      }

      if (leaveRes.game.describerTelegramId === query.from.id) {
        clearSozGameTimers(leaveRes.game.gameId);
        const leaving = leaveRes.players.find((p) => p.telegramId === query.from.id);
        await advanceRoundFlow({
          game: leaveRes.game,
          players: leaveRes.players,
          winnerTelegramId: null,
          excludeDescriberId: query.from.id,
          transitionNotice: `🚪 So‘z tushuntiruvchi ${leaving ? formatUzMention(leaving) : ''} o‘yindan chiqdi. Navbat boshqa o‘yinchiga o‘tkazildi!`,
        });
      }
      return;
    }

    if (action === 'cancel') {
      if (game.status !== 'registration') {
        await answerCallback(query.id, 'ℹ️ O‘yin allaqachon boshlangan.', false);
        return;
      }
      const isAdmin = await isTelegramGroupAdmin(game.chatId, query.from.id);
      if (!isAdmin && game.hostTelegramId !== query.from.id) {
        await answerCallback(
          query.id,
          '⛔ Ro‘yxatga olishni faqat administrator yoki tashabbuskor bekor qila oladi.',
          true,
        );
        return;
      }
      await answerCallback(query.id, '🚫 Ro‘yxatga olish bekor qilindi.', false);
      await finalizeAndAnnounceGame({
        gameId: game.gameId,
        status: 'cancelled',
        reasonText: `Bekor qiluvchi: <b>${escapeHtml(buildDisplayName(query.from))}</b>.`,
      });
      return;
    }

    if (action === 'start') {
      if (game.status !== 'registration') {
        await answerCallback(query.id, 'ℹ️ O‘yin allaqachon boshlangan.', false);
        return;
      }

      const isAdmin = await isTelegramGroupAdmin(game.chatId, query.from.id);
      if (!isAdmin) {
        await answerCallback(
          query.id,
          '⛔ O‘yinni faqat guruh administratorlari boshlashi mumkin!',
          true,
        );
        return;
      }

      const players = await getSozPlayers(game.gameId);
      const activePlayers = players.filter((p) => p.active);
      if (activePlayers.length < SOZ_MIN_PLAYERS) {
        await answerCallback(
          query.id,
          `⚠️ Boshlash uchun kamida ${SOZ_MIN_PLAYERS} ta o‘yinchi kerak (hozir: ${activePlayers.length} ta).`,
          true,
        );
        return;
      }

      const prepared = await prepareDescriberWithPmDelivery({
        chatId: game.chatId,
        chatTitle: game.chatTitle,
        roundNumber: 1,
        activePlayers,
        usedWords: game.usedWords,
      });

      if (!prepared) {
        await answerCallback(
          query.id,
          '⚠️ O‘yinchilarga shaxsiy xabar yuborib bo‘lmadi. Barcha botda /start bosganiga ishonch hosil qiling.',
          true,
        );
        return;
      }

      const now = Date.now();
      const roundEndsAt = new Date(now + SOZ_ROUND_DURATION_MS).toISOString();
      const describeDeadlineAt = new Date(now + SOZ_DESCRIBE_TIMEOUT_MS).toISOString();

      const started = await startSozGameRound({
        gameId: game.gameId,
        describerTelegramId: prepared.player.telegramId,
        secretWord: prepared.word,
        secretCategory: prepared.categoryLabel,
        roundEndsAt,
        describeDeadlineAt,
      });

      if (!started.started || !started.game) {
        await answerCallback(query.id, '⚠️ O‘yinni boshlab bo‘lmadi.', true);
        return;
      }

      await answerCallback(query.id, '🚀 O‘yin boshlandi!', false);
      if (started.game.lobbyMessageId) {
        await editGroupMessage(
          started.game.chatId,
          started.game.lobbyMessageId,
          `✅ <b>Yashirin So‘z o‘yini boshlandi!</b>\n👥 Ishtirokchilar: <b>${activePlayers.length}</b> ta`,
        );
      }

      const payload = buildActiveRoundPayload(started.game, started.players);
      const roundMsgId = await sendGroupMessage(
        started.game.chatId,
        payload.text,
        payload.reply_markup,
      );
      if (roundMsgId) {
        await setSozRoundMessageId(started.game.gameId, roundMsgId);
      }

      scheduleSozRoundTimers({
        gameId: started.game.gameId,
        chatId: started.game.chatId,
        roundNumber: started.game.roundNumber,
        roundDelayMs: SOZ_ROUND_DURATION_MS,
        describeDelayMs: SOZ_DESCRIBE_TIMEOUT_MS,
      });
      return;
    }

    if (action === 'pause') {
      if (game.status !== 'active') {
        await answerCallback(query.id, 'ℹ️ O‘yin hozir faol holatda emas.', false);
        return;
      }
      const isAdmin = await isTelegramGroupAdmin(game.chatId, query.from.id);
      if (!isAdmin) {
        await answerCallback(
          query.id,
          '⛔ Pauzani faqat guruh administratorlari bosa oladi!',
          true,
        );
        return;
      }

      clearSozGameTimers(game.gameId);
      const now = Date.now();
      const remRoundMs = game.roundEndsAt
        ? Math.max(5000, Date.parse(game.roundEndsAt) - now)
        : SOZ_ROUND_DURATION_MS;
      const remDescMs =
        !game.describerSpoke && game.describeDeadlineAt
          ? Math.max(5000, Date.parse(game.describeDeadlineAt) - now)
          : null;

      const paused = await pauseSozGame({
        gameId: game.gameId,
        remainingRoundMs: remRoundMs,
        remainingDescribeMs: remDescMs,
      });
      if (!paused) return;

      await answerCallback(query.id, '⏸ O‘yin pauzaga qo‘yildi.', false);
      const players = await getSozPlayers(paused.gameId);
      const payload = buildActiveRoundPayload(paused, players);
      await sendGroupMessage(paused.chatId, payload.text, payload.reply_markup);
      return;
    }

    if (action === 'resume') {
      if (game.status !== 'paused') {
        await answerCallback(query.id, 'ℹ️ O‘yin pauzada emas.', false);
        return;
      }
      const isAdmin = await isTelegramGroupAdmin(game.chatId, query.from.id);
      if (!isAdmin) {
        await answerCallback(
          query.id,
          '⛔ O‘yinni faqat guruh administratorlari davom ettira oladi!',
          true,
        );
        return;
      }

      const now = Date.now();
      const remRound = game.pausedRemainingMs ?? SOZ_ROUND_DURATION_MS;
      const remDesc = game.pausedDescribeRemainingMs;
      const roundEndsAt = new Date(now + remRound).toISOString();
      const describeDeadlineAt =
        !game.describerSpoke && remDesc
          ? new Date(now + remDesc).toISOString()
          : null;

      const resumed = await resumeSozGame({
        gameId: game.gameId,
        roundEndsAt,
        describeDeadlineAt,
      });
      if (!resumed) return;

      await answerCallback(query.id, '▶️ O‘yin davom ettirildi!', false);
      const players = await getSozPlayers(resumed.gameId);
      const payload = buildActiveRoundPayload(resumed, players);
      await sendGroupMessage(resumed.chatId, payload.text, payload.reply_markup);

      scheduleSozRoundTimers({
        gameId: resumed.gameId,
        chatId: resumed.chatId,
        roundNumber: resumed.roundNumber,
        roundDelayMs: remRound,
        describeDelayMs: !resumed.describerSpoke && remDesc ? remDesc : null,
      });
      return;
    }

    if (action === 'skip') {
      if (game.status !== 'active') {
        await answerCallback(query.id, 'ℹ️ Faol raund topilmadi.', false);
        return;
      }
      const isAdmin = await isTelegramGroupAdmin(game.chatId, query.from.id);
      if (!isAdmin) {
        await answerCallback(
          query.id,
          '⛔ Raundni faqat guruh administratorlari o‘tkaza oladi!',
          true,
        );
        return;
      }

      clearSozGameTimers(game.gameId);
      await answerCallback(query.id, '⏭ Keyingi o‘yinchiga o‘tilmoqda...', false);
      const players = await getSozPlayers(game.gameId);
      await advanceRoundFlow({
        game,
        players,
        winnerTelegramId: null,
        excludeDescriberId: game.describerTelegramId,
        transitionNotice: `⏭ Administrator qarori bilan raund o‘tkazib yuborildi. Yashirin so‘z «<b>${escapeHtml(game.secretWord ?? '')}</b>» edi.`,
      });
      return;
    }

    if (action === 'stop') {
      if (game.status === 'finished' || game.status === 'cancelled') {
        await answerCallback(query.id, 'ℹ️ O‘yin allaqachon yakunlangan.', false);
        return;
      }
      const isAdmin = await isTelegramGroupAdmin(game.chatId, query.from.id);
      if (!isAdmin) {
        await answerCallback(
          query.id,
          '⛔ O‘yinni faqat guruh administratorlari to‘xtata oladi!',
          true,
        );
        return;
      }

      await answerCallback(query.id, '🛑 O‘yin yakunlanmoqda...', false);
      await finalizeAndAnnounceGame({
        gameId: game.gameId,
        status: game.status === 'registration' ? 'cancelled' : 'finished',
        reasonText: `🛑 O‘yin administrator <b>${escapeHtml(buildDisplayName(query.from))}</b> tomonidan yakunlandi.`,
      });
      return;
    }

    if (action === 'again') {
      const activeExisting = await getActiveSozGameByChatId(game.chatId);
      if (activeExisting) {
        await answerCallback(
          query.id,
          'ℹ️ Guruhda allaqachon yangi o‘yin ochilgan.',
          false,
        );
        return;
      }

      const created = await createSozRegistrationLobby({
        chatId: game.chatId,
        chatTitle: game.chatTitle || query.message?.chat?.title || 'Telegram guruhi',
        hostTelegramId: query.from.id,
        hostUsername: query.from.username ?? '',
        hostDisplayName: buildDisplayName(query.from),
      });

      await answerCallback(query.id, '🔄 Yangi o‘yin ochildi!', false);
      const payload = buildLobbyPayload(created.game, created.players);
      const msgId = await sendGroupMessage(
        created.game.chatId,
        payload.text,
        payload.reply_markup,
      );
      if (msgId) {
        await setSozLobbyMessageId(created.game.gameId, msgId);
      }
      return;
    }

    await answerCallback(query.id, 'ℹ️ Noma’lum amal.', false);
  });

  return true;
}
