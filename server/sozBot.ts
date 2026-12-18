import crypto from 'node:crypto';
import {
  advanceSozNextRound,
  buildSozPublicSnapshot,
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
  markSozWordRevealed,
  pauseSozGame,
  rerollSozSecretWord,
  resumeSozGame,
  setSozLobbyMessageId,
  setSozRoundMessageId,
  startSozGameRound,
  type SozGameRecord,
  type SozPlayerRecord,
} from './db.ts';
import type { HiddenWordPublicRoomState } from '../src/shared/types.ts';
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
let stateChangeListener: ((gameId: string) => void) | null = null;

export function setSozBotTransportForTesting(
  transport: TelegramBotTransport | null,
): void {
  activeTransport = transport ?? defaultTransport;
}

export function setSozStateChangeListener(
  listener: ((gameId: string) => void) | null,
): void {
  stateChangeListener = listener;
}

function notifySozStateChanged(gameId: string): void {
  if (!stateChangeListener) return;
  try {
    stateChangeListener(gameId);
  } catch (err) {
    console.error('Soz state change listener error:', err);
  }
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
): Promise<boolean> {
  const body: Record<string, unknown> = {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (replyMarkup) body.reply_markup = replyMarkup;
  const res = await activeTransport
    .callApi('editMessageText', body)
    .catch(() => ({ ok: false }));
  return Boolean(res.ok);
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
    `<b>Yashirin So‘z</b> · Ishtirokchilar (${activePlayers.length}/${SOZ_MIN_PLAYERS}+):`,
    playerLines,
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

function formatSozElapsedUz(totalSec: number): string {
  const safe = Math.max(1, Math.round(totalSec));
  if (safe < 60) return `${safe} soniya`;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return secs > 0 ? `${mins} daq ${secs} son` : `${mins} daqiqa`;
}

function buildActiveRoundPayload(
  game: SozGameRecord,
  players: SozPlayerRecord[],
): { text: string; reply_markup: Record<string, unknown> } {
  const describer = players.find((p) => p.telegramId === game.describerTelegramId);
  const describerName = describer
    ? escapeHtml(describer.displayName)
    : `Ishtirokchi ${game.describerTelegramId ?? ''}`;

  if (game.status === 'paused') {
    return {
      text: `🎮 <b>Yashirin So‘z</b>\nHozirgi navbat: <b>${describerName}</b>`,
      reply_markup: {
        inline_keyboard: [
          [{ text: '▶️ Davom ettirish', callback_data: `soz:resume:${game.gameId}` }],
        ],
      },
    };
  }

  const lines: string[] = [
    '🎮 <b>Yashirin So‘z</b>',
    `Hozirgi navbat: <b>${describerName}</b>`,
  ];

  if (game.lastFoundWord && game.lastWinnerName) {
    const elapsedText =
      typeof game.lastElapsedSec === 'number'
        ? formatSozElapsedUz(game.lastElapsedSec)
        : '—';
    lines.push(
      '',
      `🎉 <b>${escapeHtml(game.lastWinnerName)}</b> topdi!`,
      `🔤 So‘z: <b>${escapeHtml(game.lastFoundWord)}</b>`,
      `⏱ Vaqt: <b>${escapeHtml(elapsedText)}</b>`,
      '━━━━━━━━━━',
      `👑 Keyingi boshlovchi: <b>${describerName}</b>`,
      '💬 Taxminlaringizni guruh chatiga yozing.',
    );
  } else {
    lines.push('', '💬 Taxminlaringizni guruh chatiga yozing.');
  }

  const inlineKeyboard: Array<Array<Record<string, unknown>>> = [
    [
      {
        text: "🟢 👁 So'zni ko'rish",
        callback_data: `soz:reveal:${game.gameId}:${game.roundNumber}`,
      },
      {
        text: "🔵 🔄 Boshqa so'z",
        callback_data: `soz:reroll:${game.gameId}:${game.roundNumber}`,
      },
    ],
  ];

  if (game.wordRevealed) {
    inlineKeyboard.push([
      {
        text: 'Keyingi ishtirokchi',
        callback_data: `soz:next:${game.gameId}:${game.roundNumber}`,
      },
    ]);
  }

  return {
    text: lines.join('\n'),
    reply_markup: {
      inline_keyboard: inlineKeyboard,
    },
  };
}

async function clearRoundMessageButtons(
  chatId: number,
  messageId: number | null,
): Promise<void> {
  if (!messageId) return;
  await activeTransport
    .callApi('editMessageReplyMarkup', {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: [] },
    })
    .catch(() => {});
}

/**
 * Selects the next active describer deterministically in seat order (or winner if specified)
 * and picks a fresh Uzbek secret word that differs from the previous word.
 */
function selectNextDescriberAndWord(params: {
  activePlayers: SozPlayerRecord[];
  preferredTelegramId?: number | null;
  currentDescriberId?: number | null;
  excludeTelegramId?: number | null;
  excludeWord?: string | null;
  usedWords: string[];
}): {
  player: SozPlayerRecord;
  word: string;
  categoryLabel: string;
} | null {
  if (params.activePlayers.length === 0) return null;

  const ordered = [...params.activePlayers].sort(
    (a, b) => a.seatNumber - b.seatNumber || a.telegramId - b.telegramId,
  );

  let chosen: SozPlayerRecord | undefined;
  if (params.preferredTelegramId) {
    chosen = ordered.find((p) => p.telegramId === params.preferredTelegramId);
  }

  if (!chosen && params.currentDescriberId) {
    const idx = ordered.findIndex(
      (p) => p.telegramId === params.currentDescriberId,
    );
    if (idx >= 0) {
      chosen = ordered[(idx + 1) % ordered.length];
    }
  }

  if (!chosen) {
    const pool = ordered.filter(
      (p) => p.telegramId !== params.excludeTelegramId,
    );
    chosen = pool[0] ?? ordered[0];
  }

  if (!chosen) return null;

  let wordEntry = pickNextSozWord(params.usedWords);
  if (
    params.excludeWord &&
    wordEntry.word.toLowerCase() === params.excludeWord.toLowerCase()
  ) {
    wordEntry = pickNextSozWord([...params.usedWords, params.excludeWord]);
  }

  return {
    player: chosen,
    word: wordEntry.word,
    categoryLabel: wordEntry.categoryLabel,
  };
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
  notifySozStateChanged(res.game.gameId);
  if (res.game.chatId >= 0) {
    return;
  }
  await clearRoundMessageButtons(res.game.chatId, res.game.roundMessageId);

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

  const lines = [
    '🏁 <b>YASHIRIN SO‘Z O‘YINI YAKUNLANDI!</b>',
    params.reasonText,
    winnerLine,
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
  editInPlace?: boolean;
  lastFoundWord?: string | null;
  lastWinnerTelegramId?: number | null;
  lastWinnerName?: string | null;
  lastElapsedSec?: number | null;
}): Promise<SozGameRecord | null> {
  const activePlayers = params.players.filter((p) => p.active);
  if (activePlayers.length < 2) {
    await finalizeAndAnnounceGame({
      gameId: params.game.gameId,
      status: 'finished',
      reasonText: '👥 O‘yinda kamida 2 ta faol o‘yinchi qolmagani uchun o‘yin yakunlandi.',
    });
    return null;
  }

  const prepared = selectNextDescriberAndWord({
    activePlayers,
    preferredTelegramId: params.preferredNextDescriberId,
    currentDescriberId: params.game.describerTelegramId,
    excludeTelegramId: params.excludeDescriberId,
    excludeWord: params.game.secretWord,
    usedWords: params.game.usedWords,
  });

  if (!prepared) {
    await finalizeAndAnnounceGame({
      gameId: params.game.gameId,
      status: 'finished',
      reasonText: '⚠️ Keyingi ishtirokchi topilmadi.',
    });
    return null;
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
    lastFoundWord: params.lastFoundWord ?? null,
    lastWinnerTelegramId: params.lastWinnerTelegramId ?? null,
    lastWinnerName: params.lastWinnerName ?? null,
    lastElapsedSec: params.lastElapsedSec ?? null,
  });

  if (!adv.advanced || !adv.game) return null;
  notifySozStateChanged(adv.game.gameId);

  if (adv.game.chatId < 0) {
    const payload = buildActiveRoundPayload(adv.game, adv.players);

    if (params.editInPlace && adv.game.roundMessageId && !params.transitionNotice) {
      const edited = await editGroupMessage(
        adv.game.chatId,
        adv.game.roundMessageId,
        payload.text,
        payload.reply_markup,
      );
      if (edited) {
        scheduleSozRoundTimers({
          gameId: adv.game.gameId,
          chatId: adv.game.chatId,
          roundNumber: adv.game.roundNumber,
          roundDelayMs: SOZ_ROUND_DURATION_MS,
          describeDelayMs: SOZ_DESCRIBE_TIMEOUT_MS,
        });
        return adv.game;
      }
    }

    await clearRoundMessageButtons(adv.game.chatId, adv.game.roundMessageId);

    if (params.transitionNotice) {
      await sendGroupMessage(adv.game.chatId, params.transitionNotice);
    }

    const roundMsgId = await sendGroupMessage(
      adv.game.chatId,
      payload.text,
      payload.reply_markup,
    );
    if (roundMsgId) {
      await setSozRoundMessageId(adv.game.gameId, roundMsgId);
    }
  }

  scheduleSozRoundTimers({
    gameId: adv.game.gameId,
    chatId: adv.game.chatId,
    roundNumber: adv.game.roundNumber,
    roundDelayMs: SOZ_ROUND_DURATION_MS,
    describeDelayMs: SOZ_DESCRIBE_TIMEOUT_MS,
  });
  return adv.game;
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

  await advanceRoundFlow({
    game,
    players,
    winnerTelegramId: null,
    excludeDescriberId: game.describerTelegramId,
    editInPlace: true,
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

  await advanceRoundFlow({
    game,
    players,
    winnerTelegramId: null,
    excludeDescriberId: game.describerTelegramId,
    editInPlace: true,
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
        '<b>Yashirin So‘z — buyruqlar:</b>',
        '• <code>/soz</code> — O‘yin ochish\n• <code>/sozholat</code> — Hozirgi navbat\n• <code>/soztoxtat</code> — O‘yinni to‘xtatish (admin)',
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
          await clearRoundMessageButtons(existing.chatId, existing.roundMessageId);
          const payload = buildActiveRoundPayload(existing, players);
          const msgId = await sendGroupMessage(msg.chat.id, payload.text, payload.reply_markup);
          if (msgId) await setSozRoundMessageId(existing.gameId, msgId);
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
        await clearRoundMessageButtons(existing.chatId, existing.roundMessageId);
        const payload = buildActiveRoundPayload(existing, players);
        const msgId = await sendGroupMessage(msg.chat.id, payload.text, payload.reply_markup);
        if (msgId) await setSozRoundMessageId(existing.gameId, msgId);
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
        await advanceRoundFlow({
          game,
          players,
          winnerTelegramId: null,
          excludeDescriberId: senderPlayer.telegramId,
          transitionNotice: [
            `🚫 <b>Qoida buzildi!</b> ${formatUzMention(senderPlayer)} yashirin so‘zni guruhda yozib qo‘ydi.`,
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
      const startedMs = game.roundStartedAt ? Date.parse(game.roundStartedAt) : Date.parse(game.updatedAt);
      const elapsedSec = Number.isFinite(startedMs)
        ? Math.max(1, Math.round((Date.now() - startedMs) / 1000))
        : 1;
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
        lastFoundWord: game.secretWord,
        lastWinnerTelegramId: senderPlayer.telegramId,
        lastWinnerName: senderPlayer.displayName,
        lastElapsedSec: elapsedSec,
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

    if (action === 'reveal') {
      const roundParam = parts[3] ? Number(parts[3]) : null;
      if (game.status === 'finished' || game.status === 'cancelled') {
        await answerCallback(query.id, 'ℹ️ Bu o‘yin allaqachon yakunlangan.', true);
        return;
      }
      if (game.status === 'registration') {
        await answerCallback(query.id, 'ℹ️ O‘yin hali boshlanmagan.', true);
        return;
      }
      if (game.describerTelegramId === null || query.from.id !== game.describerTelegramId) {
        await answerCallback(query.id, '⛔ Bu sizning navbatingiz emas!', true);
        return;
      }
      if (
        roundParam !== null &&
        Number.isFinite(roundParam) &&
        roundParam !== game.roundNumber
      ) {
        await answerCallback(query.id, '⛔ Bu raund allaqachon yakunlangan!', true);
        return;
      }
      if (game.status !== 'active') {
        await answerCallback(query.id, '⏸ O‘yin pauzada.', true);
        return;
      }
      if (!game.secretWord) {
        await answerCallback(query.id, '⚠️ So‘z topilmadi.', true);
        return;
      }

      const alertText = `Sizning so‘zingiz: ${game.secretWord}`;
      await answerCallback(query.id, alertText, true);

      if (!game.wordRevealed) {
        await markSozWordRevealed(game.gameId, game.roundNumber);
        notifySozStateChanged(game.gameId);
        const players = await getSozPlayers(game.gameId);
        const updatedPayload = buildActiveRoundPayload(
          { ...game, wordRevealed: true },
          players,
        );
        if (game.roundMessageId) {
          await activeTransport
            .callApi('editMessageReplyMarkup', {
              chat_id: game.chatId,
              message_id: game.roundMessageId,
              reply_markup: updatedPayload.reply_markup,
            })
            .catch(() => {});
        }
      }
      return;
    }

    if (action === 'reroll') {
      const roundParam = parts[3] ? Number(parts[3]) : null;
      if (game.status !== 'active') {
        await answerCallback(query.id, 'ℹ️ Faol o‘yin topilmadi.', true);
        return;
      }
      if (game.describerTelegramId === null || query.from.id !== game.describerTelegramId) {
        await answerCallback(query.id, '⛔ Bu sizning navbatingiz emas!', true);
        return;
      }
      if (
        roundParam !== null &&
        Number.isFinite(roundParam) &&
        roundParam !== game.roundNumber
      ) {
        await answerCallback(query.id, '⛔ Bu navbat allaqachon o‘tgan!', true);
        return;
      }

      const exclude = game.secretWord ? [game.secretWord] : [];
      let nextEntry = pickNextSozWord([...game.usedWords, ...exclude]);
      if (
        game.secretWord &&
        nextEntry.word.toLowerCase() === game.secretWord.toLowerCase()
      ) {
        nextEntry = pickNextSozWord([...game.usedWords, game.secretWord]);
      }

      const now = Date.now();
      const roundEndsAt = new Date(now + SOZ_ROUND_DURATION_MS).toISOString();
      const describeDeadlineAt = new Date(now + SOZ_DESCRIBE_TIMEOUT_MS).toISOString();

      const rerolled = await rerollSozSecretWord({
        gameId: game.gameId,
        expectedRoundNumber: game.roundNumber,
        callerTelegramId: query.from.id,
        nextSecretWord: nextEntry.word,
        nextSecretCategory: nextEntry.categoryLabel,
        markRevealed: true,
        roundEndsAt,
        describeDeadlineAt,
      });

      if (!rerolled.ok || !rerolled.game) {
        await answerCallback(query.id, '⛔ Bu sizning navbatingiz emas!', true);
        return;
      }

      await answerCallback(query.id, `Sizning so‘zingiz: ${nextEntry.word}`, true);
      notifySozStateChanged(game.gameId);

      if (!game.wordRevealed && game.roundMessageId) {
        const players = await getSozPlayers(game.gameId);
        const updatedPayload = buildActiveRoundPayload(rerolled.game, players);
        await activeTransport
          .callApi('editMessageReplyMarkup', {
            chat_id: game.chatId,
            message_id: game.roundMessageId,
            reply_markup: updatedPayload.reply_markup,
          })
          .catch(() => {});
      }

      scheduleSozRoundTimers({
        gameId: rerolled.game.gameId,
        chatId: rerolled.game.chatId,
        roundNumber: rerolled.game.roundNumber,
        roundDelayMs: SOZ_ROUND_DURATION_MS,
        describeDelayMs: SOZ_DESCRIBE_TIMEOUT_MS,
      });
      return;
    }

    if (action === 'next') {
      const roundParam = parts[3] ? Number(parts[3]) : null;
      if (game.status !== 'active') {
        await answerCallback(query.id, 'ℹ️ Faol o‘yin topilmadi.', true);
        return;
      }
      if (game.describerTelegramId === null || query.from.id !== game.describerTelegramId) {
        await answerCallback(query.id, '⛔ Bu sizning navbatingiz emas!', true);
        return;
      }
      if (
        roundParam !== null &&
        Number.isFinite(roundParam) &&
        roundParam !== game.roundNumber
      ) {
        await answerCallback(query.id, '⛔ Bu navbat allaqachon o‘tgan!', true);
        return;
      }

      clearSozGameTimers(game.gameId);
      await answerCallback(query.id);
      const players = await getSozPlayers(game.gameId);
      await advanceRoundFlow({
        game,
        players,
        winnerTelegramId: null,
        excludeDescriberId: game.describerTelegramId,
        editInPlace: true,
      });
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
      notifySozStateChanged(joinRes.game.gameId);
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

      const prepared = selectNextDescriberAndWord({
        activePlayers,
        usedWords: game.usedWords,
      });

      if (!prepared) {
        await answerCallback(
          query.id,
          '⚠️ O‘yinchilarni tanlab bo‘lmadi.',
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

      await answerCallback(query.id);
      if (started.game.lobbyMessageId) {
        await activeTransport
          .callApi('deleteMessage', {
            chat_id: started.game.chatId,
            message_id: started.game.lobbyMessageId,
          })
          .catch(async () => {
            await clearRoundMessageButtons(
              started.game!.chatId,
              started.game!.lobbyMessageId,
            );
          });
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
      notifySozStateChanged(started.game.gameId);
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
      await clearRoundMessageButtons(paused.chatId, paused.roundMessageId);
      const players = await getSozPlayers(paused.gameId);
      const payload = buildActiveRoundPayload(paused, players);
      const msgId = await sendGroupMessage(paused.chatId, payload.text, payload.reply_markup);
      if (msgId) {
        await setSozRoundMessageId(paused.gameId, msgId);
      }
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
      await clearRoundMessageButtons(resumed.chatId, resumed.roundMessageId);
      const players = await getSozPlayers(resumed.gameId);
      const payload = buildActiveRoundPayload(resumed, players);
      const msgId = await sendGroupMessage(resumed.chatId, payload.text, payload.reply_markup);
      if (msgId) {
        await setSozRoundMessageId(resumed.gameId, msgId);
      }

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
      await answerCallback(query.id);
      const players = await getSozPlayers(game.gameId);
      await advanceRoundFlow({
        game,
        players,
        winnerTelegramId: null,
        excludeDescriberId: game.describerTelegramId,
        editInPlace: true,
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

// ---------------------------------------------------------------------------
// Mini App synchronized API handlers (strictly enforces same server rules)
// ---------------------------------------------------------------------------

export async function createMiniAppSozRoom(actor: {
  actorId: number;
  username: string;
  displayName: string;
}): Promise<HiddenWordPublicRoomState> {
  const virtualChatId = Date.now() + crypto.randomInt(1000, 99999);
  const created = await createSozRegistrationLobby({
    chatId: virtualChatId,
    chatTitle: `${actor.displayName} xonasi`,
    hostTelegramId: actor.actorId,
    hostUsername: actor.username,
    hostDisplayName: actor.displayName,
  });
  await joinSozLobby({
    gameId: created.game.gameId,
    telegramId: actor.actorId,
    username: actor.username,
    displayName: actor.displayName,
    maxPlayers: SOZ_MAX_PLAYERS,
  });
  const freshGame = (await getSozGameById(created.game.gameId)) ?? created.game;
  const players = await getSozPlayers(created.game.gameId);
  notifySozStateChanged(created.game.gameId);
  return buildSozPublicSnapshot(freshGame, players);
}

export async function joinMiniAppSozRoom(
  gameId: string,
  actor: { actorId: number; username: string; displayName: string },
): Promise<{
  ok: boolean;
  error?: string;
  statusCode?: number;
  room?: HiddenWordPublicRoomState;
}> {
  const snap = await getSozGameById(gameId);
  if (!snap) return { ok: false, error: 'O‘yin topilmadi', statusCode: 404 };

  return withSozChatLock(snap.chatId, async () => {
    const res = await joinSozLobby({
      gameId,
      telegramId: actor.actorId,
      username: actor.username,
      displayName: actor.displayName,
      maxPlayers: SOZ_MAX_PLAYERS,
    });
    if (res.outcome === 'closed' || !res.game) {
      return { ok: false, error: 'Ro‘yxatga olish yopilgan', statusCode: 409 };
    }
    if (res.outcome === 'full') {
      return { ok: false, error: 'Xona to‘lgan', statusCode: 409 };
    }
    notifySozStateChanged(gameId);
    return { ok: true, room: buildSozPublicSnapshot(res.game, res.players) };
  });
}

export async function startMiniAppSozRoom(
  gameId: string,
  actorId: number,
): Promise<{
  ok: boolean;
  error?: string;
  statusCode?: number;
  room?: HiddenWordPublicRoomState;
}> {
  const snap = await getSozGameById(gameId);
  if (!snap) return { ok: false, error: 'O‘yin topilmadi', statusCode: 404 };

  return withSozChatLock(snap.chatId, async () => {
    const game = await getSozGameById(gameId);
    if (!game) return { ok: false, error: 'O‘yin topilmadi', statusCode: 404 };
    if (game.status !== 'registration') {
      return { ok: false, error: 'O‘yin allaqachon boshlangan', statusCode: 409 };
    }
    if (game.chatId < 0) {
      const isAdmin = await isTelegramGroupAdmin(game.chatId, actorId);
      if (!isAdmin) {
        return {
          ok: false,
          error: '⛔ O‘yinni faqat guruh administratorlari boshlashi mumkin!',
          statusCode: 403,
        };
      }
    } else if (game.hostTelegramId !== actorId) {
      return {
        ok: false,
        error: '⛔ O‘yinni faqat xona yaratuvchisi boshlashi mumkin!',
        statusCode: 403,
      };
    }

    const players = await getSozPlayers(gameId);
    const activePlayers = players.filter((p) => p.active);
    if (activePlayers.length < SOZ_MIN_PLAYERS) {
      return {
        ok: false,
        error: `⚠️ Boshlash uchun kamida ${SOZ_MIN_PLAYERS} ta ishtirokchi kerak (hozir: ${activePlayers.length} ta)`,
        statusCode: 400,
      };
    }

    const prepared = selectNextDescriberAndWord({
      activePlayers,
      usedWords: game.usedWords,
    });
    if (!prepared) {
      return { ok: false, error: 'Ishtirokchi topilmadi', statusCode: 500 };
    }

    const now = Date.now();
    const roundEndsAt = new Date(now + SOZ_ROUND_DURATION_MS).toISOString();
    const describeDeadlineAt = new Date(now + SOZ_DESCRIBE_TIMEOUT_MS).toISOString();
    const started = await startSozGameRound({
      gameId,
      describerTelegramId: prepared.player.telegramId,
      secretWord: prepared.word,
      secretCategory: prepared.categoryLabel,
      roundEndsAt,
      describeDeadlineAt,
    });
    if (!started.started || !started.game) {
      return { ok: false, error: 'O‘yinni boshlab bo‘lmadi', statusCode: 409 };
    }

    if (started.game.chatId < 0) {
      const payload = buildActiveRoundPayload(started.game, started.players);
      const roundMsgId = await sendGroupMessage(
        started.game.chatId,
        payload.text,
        payload.reply_markup,
      );
      if (roundMsgId) {
        await setSozRoundMessageId(started.game.gameId, roundMsgId);
      }
    }

    scheduleSozRoundTimers({
      gameId: started.game.gameId,
      chatId: started.game.chatId,
      roundNumber: started.game.roundNumber,
      roundDelayMs: SOZ_ROUND_DURATION_MS,
      describeDelayMs: SOZ_DESCRIBE_TIMEOUT_MS,
    });
    notifySozStateChanged(gameId);
    return { ok: true, room: buildSozPublicSnapshot(started.game, started.players) };
  });
}

export async function revealSozWordFromApp(
  gameId: string,
  actorId: number,
): Promise<{
  ok: boolean;
  error?: string;
  statusCode?: number;
  secretWord?: string;
  secretCategory?: string | null;
  room?: HiddenWordPublicRoomState;
}> {
  const snap = await getSozGameById(gameId);
  if (!snap) return { ok: false, error: 'O‘yin topilmadi', statusCode: 404 };

  return withSozChatLock(snap.chatId, async () => {
    const game = await getSozGameById(gameId);
    if (!game) return { ok: false, error: 'O‘yin topilmadi', statusCode: 404 };
    if (game.status !== 'active') {
      return { ok: false, error: 'O‘yin faol holatda emas', statusCode: 409 };
    }
    if (game.describerTelegramId !== actorId) {
      return {
        ok: false,
        error: '⛔ Bu sizning navbatingiz emas!',
        statusCode: 403,
      };
    }
    if (!game.secretWord) {
      return { ok: false, error: 'Yashirin so‘z topilmadi', statusCode: 404 };
    }

    if (!game.wordRevealed) {
      await markSozWordRevealed(game.gameId, game.roundNumber);
    }
    const fresh = (await getSozGameById(game.gameId)) ?? { ...game, wordRevealed: true };
    const players = await getSozPlayers(game.gameId);

    if (!game.wordRevealed && fresh.chatId < 0 && fresh.roundMessageId) {
      const updatedPayload = buildActiveRoundPayload(fresh, players);
      await activeTransport
        .callApi('editMessageReplyMarkup', {
          chat_id: fresh.chatId,
          message_id: fresh.roundMessageId,
          reply_markup: updatedPayload.reply_markup,
        })
        .catch(() => {});
    }

    notifySozStateChanged(game.gameId);
    return {
      ok: true,
      secretWord: fresh.secretWord ?? game.secretWord,
      secretCategory: fresh.secretCategory,
      room: buildSozPublicSnapshot(fresh, players),
    };
  });
}

export async function rerollSozWordFromApp(
  gameId: string,
  actorId: number,
): Promise<{
  ok: boolean;
  error?: string;
  statusCode?: number;
  secretWord?: string;
  secretCategory?: string | null;
  room?: HiddenWordPublicRoomState;
}> {
  const snap = await getSozGameById(gameId);
  if (!snap) return { ok: false, error: 'O‘yin topilmadi', statusCode: 404 };

  return withSozChatLock(snap.chatId, async () => {
    const game = await getSozGameById(gameId);
    if (!game) return { ok: false, error: 'O‘yin topilmadi', statusCode: 404 };
    if (game.status !== 'active') {
      return { ok: false, error: 'O‘yin faol holatda emas', statusCode: 409 };
    }
    if (game.describerTelegramId !== actorId) {
      return {
        ok: false,
        error: '⛔ Bu sizning navbatingiz emas!',
        statusCode: 403,
      };
    }

    const exclude = game.secretWord ? [game.secretWord] : [];
    let nextEntry = pickNextSozWord([...game.usedWords, ...exclude]);
    if (
      game.secretWord &&
      nextEntry.word.toLowerCase() === game.secretWord.toLowerCase()
    ) {
      nextEntry = pickNextSozWord([...game.usedWords, game.secretWord]);
    }

    const now = Date.now();
    const roundEndsAt = new Date(now + SOZ_ROUND_DURATION_MS).toISOString();
    const describeDeadlineAt = new Date(now + SOZ_DESCRIBE_TIMEOUT_MS).toISOString();

    const rerolled = await rerollSozSecretWord({
      gameId: game.gameId,
      expectedRoundNumber: game.roundNumber,
      callerTelegramId: actorId,
      nextSecretWord: nextEntry.word,
      nextSecretCategory: nextEntry.categoryLabel,
      markRevealed: true,
      roundEndsAt,
      describeDeadlineAt,
    });

    if (!rerolled.ok || !rerolled.game) {
      return {
        ok: false,
        error: '⛔ Bu sizning navbatingiz emas!',
        statusCode: 403,
      };
    }

    const players = await getSozPlayers(game.gameId);
    if (!game.wordRevealed && rerolled.game.chatId < 0 && rerolled.game.roundMessageId) {
      const updatedPayload = buildActiveRoundPayload(rerolled.game, players);
      await activeTransport
        .callApi('editMessageReplyMarkup', {
          chat_id: rerolled.game.chatId,
          message_id: rerolled.game.roundMessageId,
          reply_markup: updatedPayload.reply_markup,
        })
        .catch(() => {});
    }

    scheduleSozRoundTimers({
      gameId: rerolled.game.gameId,
      chatId: rerolled.game.chatId,
      roundNumber: rerolled.game.roundNumber,
      roundDelayMs: SOZ_ROUND_DURATION_MS,
      describeDelayMs: SOZ_DESCRIBE_TIMEOUT_MS,
    });
    notifySozStateChanged(game.gameId);

    return {
      ok: true,
      secretWord: nextEntry.word,
      secretCategory: nextEntry.categoryLabel,
      room: buildSozPublicSnapshot(rerolled.game, players),
    };
  });
}

export async function advanceSozTurnFromApp(
  gameId: string,
  actorId: number,
): Promise<{
  ok: boolean;
  error?: string;
  statusCode?: number;
  room?: HiddenWordPublicRoomState;
}> {
  const snap = await getSozGameById(gameId);
  if (!snap) return { ok: false, error: 'O‘yin topilmadi', statusCode: 404 };

  return withSozChatLock(snap.chatId, async () => {
    const game = await getSozGameById(gameId);
    if (!game) return { ok: false, error: 'O‘yin topilmadi', statusCode: 404 };
    if (game.status !== 'active') {
      return { ok: false, error: 'O‘yin faol holatda emas', statusCode: 409 };
    }
    if (game.describerTelegramId !== actorId) {
      return {
        ok: false,
        error: '⛔ Bu sizning navbatingiz emas!',
        statusCode: 403,
      };
    }

    clearSozGameTimers(game.gameId);
    const players = await getSozPlayers(game.gameId);
    const nextGame = await advanceRoundFlow({
      game,
      players,
      winnerTelegramId: null,
      excludeDescriberId: game.describerTelegramId,
      editInPlace: true,
    });

    const freshGame = nextGame ?? (await getSozGameById(game.gameId));
    const freshPlayers = await getSozPlayers(game.gameId);
    if (!freshGame) return { ok: false, error: 'O‘yin yakunlandi', statusCode: 409 };
    return { ok: true, room: buildSozPublicSnapshot(freshGame, freshPlayers) };
  });
}

export async function submitSozGuessFromApp(
  gameId: string,
  actorId: number,
  rawText: string,
): Promise<{
  ok: boolean;
  error?: string;
  statusCode?: number;
  guessed?: boolean;
  cheated?: boolean;
  room?: HiddenWordPublicRoomState;
}> {
  const text = rawText.trim();
  if (!text) return { ok: false, error: 'So‘z kiriting', statusCode: 400 };
  const snap = await getSozGameById(gameId);
  if (!snap) return { ok: false, error: 'O‘yin topilmadi', statusCode: 404 };

  return withSozChatLock(snap.chatId, async () => {
    const game = await getSozGameById(gameId);
    if (!game || game.status !== 'active' || !game.secretWord) {
      return { ok: false, error: 'Faol o‘yin topilmadi', statusCode: 409 };
    }
    const players = await getSozPlayers(game.gameId);
    const sender = players.find((p) => p.telegramId === actorId && p.active);
    if (!sender) {
      return { ok: false, error: 'Siz bu o‘yin ishtirokchisi emassiz', statusCode: 403 };
    }

    if (actorId === game.describerTelegramId) {
      if (doesDescriberCheatWithSecretWord(text, game.secretWord)) {
        clearSozGameTimers(game.gameId);
        await advanceRoundFlow({
          game,
          players,
          winnerTelegramId: null,
          excludeDescriberId: actorId,
          editInPlace: true,
        });
        const freshGame = (await getSozGameById(game.gameId)) ?? game;
        const freshPlayers = await getSozPlayers(game.gameId);
        return {
          ok: true,
          guessed: false,
          cheated: true,
          room: buildSozPublicSnapshot(freshGame, freshPlayers),
        };
      }
      return {
        ok: true,
        guessed: false,
        cheated: false,
        room: buildSozPublicSnapshot(game, players),
      };
    }

    if (doesMessageGuessSecretWord(text, game.secretWord)) {
      clearSozGameTimers(game.gameId);
      const startedMs = game.roundStartedAt ? Date.parse(game.roundStartedAt) : Date.parse(game.updatedAt);
      const elapsedSec = Number.isFinite(startedMs)
        ? Math.max(1, Math.round((Date.now() - startedMs) / 1000))
        : 1;
      const updatedProjected = players.map((p) =>
        p.telegramId === sender.telegramId
          ? { ...p, score: p.score + 1, roundsWon: p.roundsWon + 1 }
          : p,
      );
      const nextGame = await advanceRoundFlow({
        game,
        players: updatedProjected,
        winnerTelegramId: sender.telegramId,
        preferredNextDescriberId: sender.telegramId,
        lastFoundWord: game.secretWord,
        lastWinnerTelegramId: sender.telegramId,
        lastWinnerName: sender.displayName,
        lastElapsedSec: elapsedSec,
        editInPlace: true,
      });
      const freshGame = nextGame ?? (await getSozGameById(game.gameId)) ?? game;
      const freshPlayers = await getSozPlayers(game.gameId);
      return {
        ok: true,
        guessed: true,
        cheated: false,
        room: buildSozPublicSnapshot(freshGame, freshPlayers),
      };
    }

    return {
      ok: true,
      guessed: false,
      cheated: false,
      room: buildSozPublicSnapshot(game, players),
    };
  });
}

export async function stopMiniAppSozRoom(
  gameId: string,
  actorId: number,
): Promise<{ ok: boolean; error?: string; statusCode?: number }> {
  const snap = await getSozGameById(gameId);
  if (!snap) return { ok: false, error: 'O‘yin topilmadi', statusCode: 404 };

  return withSozChatLock(snap.chatId, async () => {
    const game = await getSozGameById(gameId);
    if (!game) return { ok: false, error: 'O‘yin topilmadi', statusCode: 404 };
    if (game.chatId < 0) {
      const isAdmin = await isTelegramGroupAdmin(game.chatId, actorId);
      if (!isAdmin) {
        return {
          ok: false,
          error: '⛔ O‘yinni faqat guruh administratorlari to‘xtata oladi!',
          statusCode: 403,
        };
      }
    } else if (game.hostTelegramId !== actorId) {
      return {
        ok: false,
        error: '⛔ O‘yinni faqat xona yaratuvchisi to‘xtata oladi!',
        statusCode: 403,
      };
    }

    await finalizeAndAnnounceGame({
      gameId: game.gameId,
      status: game.status === 'registration' ? 'cancelled' : 'finished',
      reasonText: '🛑 O‘yin yakunlandi.',
    });
    return { ok: true };
  });
}
