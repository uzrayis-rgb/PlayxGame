import {
  cancelMafiaGame,
  createMafiaRegistrationLobby,
  eliminateMafiaPlayer,
  finishMafiaGameAndRecordStats,
  getActiveMafiaGameByChatId,
  getActiveMafiaGamesWithTimers,
  getActiveMafiaRoleLookupForUser,
  getEffectiveBotUsername,
  getMafiaDayVotes,
  getMafiaGameById,
  getMafiaNightActions,
  getMafiaPlayers,
  joinMafiaLobby,
  leaveMafiaLobby,
  markMafiaPlayerPmDelivered,
  setMafiaLobbyMessageId,
  setMafiaVoteMessageId,
  startMafiaGameWithRoles,
  submitMafiaDayVote,
  submitMafiaNightAction,
  toggleMafiaLobbyLanguage,
  transitionMafiaGamePhase,
  type MafiaGameRecord,
  type MafiaPlayerRecord,
} from './db.ts';
import {
  MAFIA_MAX_PLAYERS,
  MAFIA_MIN_PLAYERS,
  assignClassicMafiaRoles,
  checkMafiaWinCondition,
  isMafiaTeamRole,
  resolveNightPhase,
  tallyDayVotes,
} from './mafiaEngine.ts';
import {
  MAFIA_TEXT,
  escapeHtml,
  formatDurationMmSs,
  formatPlayerMention,
  getRoleBriefDescription,
  getRoleLabel,
} from './mafiaI18n.ts';
import type { MafiaLanguage, MafiaRole } from '../src/shared/types.ts';

export const MAFIA_NIGHT_DURATION_MS = 45_000;
export const MAFIA_DISCUSSION_DURATION_MS = 45_000;
export const MAFIA_VOTING_DURATION_MS = 40_000;
export const MAFIA_REVOTE_DURATION_MS = 30_000;

export interface TelegramBotTransport {
  callApi: <T = any>(
    method: string,
    params: Record<string, unknown>,
  ) => Promise<{ ok: boolean; result?: T; description?: string; error_code?: number }>;
}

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

export function setMafiaBotTransportForTesting(
  transport: TelegramBotTransport | null,
): void {
  activeTransport = transport ?? defaultTransport;
}

const chatLocks = new Map<number, Promise<void>>();
const gameTimers = new Map<string, NodeJS.Timeout>();
const doctorSavesTracker = new Map<string, Map<number, number>>();

function withChatLock<T>(chatId: number, fn: () => Promise<T>): Promise<T> {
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

function clearGameTimer(gameId: string): void {
  const t = gameTimers.get(gameId);
  if (t) {
    clearTimeout(t);
    gameTimers.delete(gameId);
  }
}

export function clearAllMafiaTimers(): void {
  for (const t of gameTimers.values()) {
    clearTimeout(t);
  }
  gameTimers.clear();
}

function schedulePhaseTimer(params: {
  gameId: string;
  chatId: number;
  expectedStatus: string;
  expectedPhase: number;
  expectedVoteRound: number;
  delayMs: number;
}): void {
  clearGameTimer(params.gameId);
  const safeDelay = Math.max(250, params.delayMs);
  const handle = setTimeout(() => {
    gameTimers.delete(params.gameId);
    withChatLock(params.chatId, async () => {
      await handlePhaseTimeout(
        params.gameId,
        params.expectedStatus,
        params.expectedPhase,
        params.expectedVoteRound,
      );
    }).catch((err) => {
      console.error('Mafia timer execution error:', err);
    });
  }, safeDelay);
  gameTimers.set(params.gameId, handle);
}

export async function rehydrateMafiaTimers(): Promise<void> {
  const active = await getActiveMafiaGamesWithTimers();
  const now = Date.now();
  for (const game of active) {
    if (!game.phaseEndsAt) continue;
    const endsMs = Date.parse(game.phaseEndsAt);
    const delayMs = Number.isFinite(endsMs) ? Math.max(500, endsMs - now) : 1000;
    schedulePhaseTimer({
      gameId: game.gameId,
      chatId: game.chatId,
      expectedStatus: game.status,
      expectedPhase: game.phaseNumber,
      expectedVoteRound: game.votingRounds,
      delayMs,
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
  return `Игрок ${from.id}`;
}

function buildBotStartUrl(startParam: string): string | null {
  const botUsername = getEffectiveBotUsername();
  if (!botUsername) return null;
  return `https://t.me/${encodeURIComponent(botUsername)}?start=${encodeURIComponent(startParam)}`;
}

async function isTelegramGroupAdmin(
  chatId: number,
  userId: number,
): Promise<boolean> {
  const res = await activeTransport
    .callApi<{ status?: string }>('getChatMember', {
      chat_id: chatId,
      user_id: userId,
    })
    .catch(() => ({ ok: false, result: undefined }));
  const status = res.result?.status;
  return status === 'creator' || status === 'administrator';
}

async function canReachUserInPm(userId: number): Promise<boolean> {
  const res = await activeTransport
    .callApi('sendChatAction', {
      chat_id: userId,
      action: 'typing',
    })
    .catch(() => ({ ok: false }));
  return Boolean(res.ok);
}

function buildLobbyMessagePayload(
  game: MafiaGameRecord,
  players: MafiaPlayerRecord[],
): { text: string; reply_markup: Record<string, unknown> } {
  const t = MAFIA_TEXT[game.lang];
  const playerLines =
    players.length === 0
      ? t.lobbyNoPlayers
      : players
          .map(
            (p, idx) =>
              `${idx + 1}. ${formatPlayerMention(p)}${p.username ? ` (@${escapeHtml(p.username)})` : ''}`,
          )
          .join('\n');

  const text = [
    t.brandHeader,
    t.lobbyTitle,
    t.lobbySubtitle,
    `${t.lobbyHost}: <b>${escapeHtml(game.hostName)}</b>`,
    t.lobbyPlayersCount(players.length, MAFIA_MAX_PLAYERS),
    playerLines,
    t.lobbyHintPm,
  ].join('\n\n');

  const botPmUrl = buildBotStartUrl(`mafia_dm_${game.gameId}`);
  const rows: Array<Array<Record<string, unknown>>> = [
    [
      { text: t.btnJoin, callback_data: `mafia:join:${game.gameId}` },
      { text: t.btnLeave, callback_data: `mafia:leave:${game.gameId}` },
    ],
    [
      { text: t.btnStart, callback_data: `mafia:start:${game.gameId}` },
      { text: t.btnCancel, callback_data: `mafia:cancel:${game.gameId}` },
    ],
    [{ text: t.btnLangSwitch, callback_data: `mafia:lang:${game.gameId}` }],
  ];
  if (botPmUrl) {
    rows[2].push({ text: t.btnOpenBot, url: botPmUrl });
  }

  return {
    text,
    reply_markup: { inline_keyboard: rows },
  };
}

async function refreshLobbyMessage(
  game: MafiaGameRecord,
  players: MafiaPlayerRecord[],
): Promise<void> {
  const payload = buildLobbyMessagePayload(game, players);
  if (game.lobbyMessageId) {
    const edited = await activeTransport
      .callApi('editMessageText', {
        chat_id: game.chatId,
        message_id: game.lobbyMessageId,
        text: payload.text,
        parse_mode: 'HTML',
        reply_markup: payload.reply_markup,
      })
      .catch(() => ({ ok: false }));
    if (edited.ok) return;
  }

  const sent = await activeTransport
    .callApi<{ message_id?: number }>('sendMessage', {
      chat_id: game.chatId,
      text: payload.text,
      parse_mode: 'HTML',
      reply_markup: payload.reply_markup,
    })
    .catch(() => ({ ok: false, result: undefined }));
  if (sent.ok && sent.result?.message_id) {
    await setMafiaLobbyMessageId(game.gameId, sent.result.message_id);
  }
}

function buildInlineGridButtons(
  items: Array<{ label: string; callbackData: string }>,
): Array<Array<{ text: string; callback_data: string }>> {
  const rows: Array<Array<{ text: string; callback_data: string }>> = [];
  for (let i = 0; i < items.length; i += 2) {
    const pair = items.slice(i, i + 2).map((item) => ({
      text: item.label,
      callback_data: item.callbackData,
    }));
    rows.push(pair);
  }
  return rows;
}

async function sendPrivateRoleCard(
  game: MafiaGameRecord,
  player: MafiaPlayerRecord,
  allPlayers: MafiaPlayerRecord[],
): Promise<boolean> {
  if (!player.role) return false;
  const t = MAFIA_TEXT[game.lang];
  const lines = [
    t.pmRoleHeader,
    `📍 ${escapeHtml(game.chatTitle || 'Групповой чат')}`,
    '',
    `<b>${getRoleLabel(player.role, game.lang)}</b>`,
    getRoleBriefDescription(player.role, game.lang),
  ];

  if (isMafiaTeamRole(player.role)) {
    const teammates = allPlayers
      .filter((p) => isMafiaTeamRole(p.role))
      .map(
        (p) =>
          `• ${escapeHtml(p.displayName)} — ${getRoleLabel(p.role!, game.lang)}`,
      )
      .join('\n');
    lines.push(t.pmMafiaTeammates(teammates));
  }

  const res = await activeTransport
    .callApi('sendMessage', {
      chat_id: player.telegramId,
      text: lines.join('\n'),
      parse_mode: 'HTML',
    })
    .catch(() => ({ ok: false }));

  await markMafiaPlayerPmDelivered(game.gameId, player.telegramId, Boolean(res.ok));
  return Boolean(res.ok);
}

async function sendNightActionPromptToPlayer(
  game: MafiaGameRecord,
  player: MafiaPlayerRecord,
  allPlayers: MafiaPlayerRecord[],
): Promise<boolean> {
  if (!player.alive || !player.role || player.role === 'civilian') return false;

  const t = MAFIA_TEXT[game.lang];
  const living = allPlayers.filter((p) => p.alive);

  let promptTitle = '';
  let kind: 'kill' | 'comm' | 'doc' = 'kill';
  let candidates: MafiaPlayerRecord[] = [];

  if (isMafiaTeamRole(player.role)) {
    promptTitle = t.nightPmKillTitle(game.phaseNumber);
    kind = 'kill';
    candidates = living.filter((p) => !isMafiaTeamRole(p.role));
  } else if (player.role === 'commissioner') {
    promptTitle = t.nightPmCommTitle(game.phaseNumber);
    kind = 'comm';
    candidates = living.filter((p) => p.telegramId !== player.telegramId);
  } else if (player.role === 'doctor') {
    promptTitle = t.nightPmDocTitle(game.phaseNumber);
    kind = 'doc';
    candidates = living;
  }

  if (candidates.length === 0) return false;

  const keyboard = buildInlineGridButtons(
    candidates.map((c) => ({
      label: `${c.seatNumber}. ${c.displayName.slice(0, 22)}`,
      callbackData: `mafia:night:${game.gameId}:${game.phaseNumber}:${kind}:${c.telegramId}`,
    })),
  );

  const res = await activeTransport
    .callApi('sendMessage', {
      chat_id: player.telegramId,
      text: `${t.brandHeader}\n\n${promptTitle}`,
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: keyboard },
    })
    .catch(() => ({ ok: false }));

  return Boolean(res.ok);
}

async function startNightPhase(
  game: MafiaGameRecord,
  players: MafiaPlayerRecord[],
  nextPhaseNumber: number,
): Promise<void> {
  const phaseEndsAt = new Date(Date.now() + MAFIA_NIGHT_DURATION_MS).toISOString();
  const updatedGame = await transitionMafiaGamePhase({
    gameId: game.gameId,
    status: 'night',
    phaseNumber: nextPhaseNumber,
    phaseEndsAt,
    revoteCandidates: [],
    voteMessageId: null,
  });
  if (!updatedGame) return;

  await announceAndRunNightPhase(updatedGame, players);
}

async function announceAndRunNightPhase(
  game: MafiaGameRecord,
  players: MafiaPlayerRecord[],
): Promise<void> {
  const t = MAFIA_TEXT[game.lang];
  const living = players.filter((p) => p.alive);
  const sec = Math.round(MAFIA_NIGHT_DURATION_MS / 1000);

  const livingListText = living
    .map((p) => `${p.seatNumber}. ${formatPlayerMention(p)}`)
    .join('\n');

  await activeTransport
    .callApi('sendMessage', {
      chat_id: game.chatId,
      text: [
        t.brandHeader,
        t.nightTitle(game.phaseNumber, sec),
        `${t.livingPlayersHeader(living.length)}\n${livingListText}`,
      ].join('\n\n'),
      parse_mode: 'HTML',
    })
    .catch(() => {});

  // Send night action menus in PM to all living active roles
  const nightActors = living.filter(
    (p) => p.role && p.role !== 'civilian',
  );
  await Promise.all(
    nightActors.map((actor) => sendNightActionPromptToPlayer(game, actor, players)),
  );

  schedulePhaseTimer({
    gameId: game.gameId,
    chatId: game.chatId,
    expectedStatus: 'night',
    expectedPhase: game.phaseNumber,
    expectedVoteRound: game.votingRounds,
    delayMs: MAFIA_NIGHT_DURATION_MS,
  });
}

async function startPublicVoting(
  game: MafiaGameRecord,
  players: MafiaPlayerRecord[],
  isRevote: boolean,
  candidateIds?: number[],
): Promise<void> {
  const t = MAFIA_TEXT[game.lang];
  const nextVoteRound = game.votingRounds + 1;
  const durationMs = isRevote ? MAFIA_REVOTE_DURATION_MS : MAFIA_VOTING_DURATION_MS;
  const sec = Math.round(durationMs / 1000);
  const phaseEndsAt = new Date(Date.now() + durationMs).toISOString();
  const nextStatus = isRevote ? 'day_revote' : 'day_voting';

  const updated = await transitionMafiaGamePhase({
    gameId: game.gameId,
    status: nextStatus,
    votingRounds: nextVoteRound,
    phaseEndsAt,
    revoteCandidates: isRevote && candidateIds ? candidateIds : [],
  });
  if (!updated) return;

  const living = players.filter((p) => p.alive);
  const candidates =
    isRevote && candidateIds && candidateIds.length > 0
      ? living.filter((p) => candidateIds.includes(p.telegramId))
      : living;

  const headerText = isRevote
    ? t.revoteTitle(nextVoteRound, sec)
    : t.votingTitle(nextVoteRound, sec);

  const keyboard = buildInlineGridButtons(
    candidates.map((c) => ({
      label: `${c.seatNumber}. ${c.displayName.slice(0, 20)} (0)`,
      callbackData: `mafia:vote:${updated.gameId}:${nextVoteRound}:${c.telegramId}`,
    })),
  );

  const sent = await activeTransport
    .callApi<{ message_id?: number }>('sendMessage', {
      chat_id: updated.chatId,
      text: `${t.brandHeader}\n\n${headerText}\n\n${t.voteProgress(0, living.length)}`,
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: keyboard },
    })
    .catch(() => ({ ok: false, result: undefined }));

  if (sent.ok && sent.result?.message_id) {
    await setMafiaVoteMessageId(updated.gameId, sent.result.message_id);
  }

  schedulePhaseTimer({
    gameId: updated.gameId,
    chatId: updated.chatId,
    expectedStatus: nextStatus,
    expectedPhase: updated.phaseNumber,
    expectedVoteRound: nextVoteRound,
    delayMs: durationMs,
  });
}

async function refreshVotingMessage(
  game: MafiaGameRecord,
  players: MafiaPlayerRecord[],
  votesCountByTarget: Map<number, number>,
  totalVotes: number,
): Promise<void> {
  if (!game.voteMessageId) return;
  const t = MAFIA_TEXT[game.lang];
  const living = players.filter((p) => p.alive);
  const isRevote = game.status === 'day_revote';
  const candidates =
    isRevote && game.revoteCandidates.length > 0
      ? living.filter((p) => game.revoteCandidates.includes(p.telegramId))
      : living;

  const durationMs = isRevote ? MAFIA_REVOTE_DURATION_MS : MAFIA_VOTING_DURATION_MS;
  const sec = Math.round(durationMs / 1000);
  const headerText = isRevote
    ? t.revoteTitle(game.votingRounds, sec)
    : t.votingTitle(game.votingRounds, sec);

  const keyboard = buildInlineGridButtons(
    candidates.map((c) => {
      const cnt = votesCountByTarget.get(c.telegramId) ?? 0;
      return {
        label: `${c.seatNumber}. ${c.displayName.slice(0, 18)} (${cnt})`,
        callbackData: `mafia:vote:${game.gameId}:${game.votingRounds}:${c.telegramId}`,
      };
    }),
  );

  await activeTransport
    .callApi('editMessageText', {
      chat_id: game.chatId,
      message_id: game.voteMessageId,
      text: `${t.brandHeader}\n\n${headerText}\n\n${t.voteProgress(totalVotes, living.length)}`,
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: keyboard },
    })
    .catch(() => {});
}

async function finishAndAnnounceGame(
  game: MafiaGameRecord,
  winningTeam: 'civilians' | 'mafia',
): Promise<void> {
  clearGameTimer(game.gameId);
  const doctorSaves = doctorSavesTracker.get(game.gameId);
  const finished = await finishMafiaGameAndRecordStats({
    gameId: game.gameId,
    winningTeam,
    doctorSavesByPlayer: doctorSaves,
  });
  doctorSavesTracker.delete(game.gameId);

  if (!finished) return;
  const t = MAFIA_TEXT[finished.game.lang];

  const startMs = finished.game.startedAt
    ? Date.parse(finished.game.startedAt)
    : Date.parse(finished.game.createdAt);
  const endMs = finished.game.finishedAt
    ? Date.parse(finished.game.finishedAt)
    : Date.now();
  const durationSec = Number.isFinite(startMs) && Number.isFinite(endMs)
    ? Math.max(1, Math.round((endMs - startMs) / 1000))
    : 0;

  const rolesList = finished.players
    .map((p) => {
      const statusBadge = p.alive
        ? finished.game.lang === 'uz'
          ? '🟢 Tirik'
          : '🟢 Выжил'
        : finished.game.lang === 'uz'
          ? '💀 Chiqarilgan'
          : '💀 Выбыл';
      const roleStr = p.role
        ? getRoleLabel(p.role, finished.game.lang)
        : '—';
      return `${p.seatNumber}. ${formatPlayerMention(p)} — ${roleStr} (${statusBadge})`;
    })
    .join('\n');

  const statsList = finished.players
    .map((p) => {
      const st = finished.statsByPlayer.get(p.telegramId);
      if (!st) return null;
      return finished.game.lang === 'uz'
        ? `• ${escapeHtml(p.displayName)}: ${st.wins} g‘alaba / ${st.gamesPlayed} o‘yin`
        : `• ${escapeHtml(p.displayName)}: ${st.wins} побед / ${st.gamesPlayed} игр`;
    })
    .filter(Boolean)
    .join('\n');

  const banner =
    winningTeam === 'civilians' ? t.civiliansWin : t.mafiaWin;

  const text = [
    t.brandHeader,
    t.endGameTitle,
    banner,
    t.endGameMeta(finished.game.votingRounds, formatDurationMmSs(durationSec)),
    `${t.endGameRolesHeader}\n${rolesList}`,
    statsList ? `${t.endGameStatsHeader}\n${statsList}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  await activeTransport
    .callApi('sendMessage', {
      chat_id: finished.game.chatId,
      text,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: t.btnPlayAgain,
              callback_data: `mafia:again:${finished.game.gameId}`,
            },
          ],
        ],
      },
    })
    .catch(() => {});
}

async function resolveNightAndAdvanceToDay(gameId: string): Promise<void> {
  const game = await getMafiaGameById(gameId);
  if (!game || game.status !== 'night') return;

  const [players, nightActions] = await Promise.all([
    getMafiaPlayers(gameId),
    getMafiaNightActions(gameId, game.phaseNumber),
  ]);

  const mafiaVotes = nightActions
    .filter((a) => a.actionType === 'mafia_kill')
    .map((a) => ({
      actorTelegramId: a.actorTelegramId,
      targetTelegramId: a.targetTelegramId,
      createdAtMs: Date.parse(a.createdAt) || 0,
    }));

  const doctorAction = nightActions.find((a) => a.actionType === 'doc_heal');
  const enginePlayers = players
    .filter((p) => p.role !== null)
    .map((p) => ({
      telegramId: p.telegramId,
      displayName: p.displayName,
      username: p.username,
      seatNumber: p.seatNumber,
      role: p.role!,
      alive: p.alive,
    }));

  const resolution = resolveNightPhase({
    players: enginePlayers,
    mafiaVotes,
    doctorTargetId: doctorAction?.targetTelegramId ?? null,
  });

  const t = MAFIA_TEXT[game.lang];
  let morningOutcomeLine: string = t.morningQuiet;

  if (resolution.savedByDoctor && doctorAction) {
    morningOutcomeLine = t.morningSaved;
    let savesMap = doctorSavesTracker.get(gameId);
    if (!savesMap) {
      savesMap = new Map<number, number>();
      doctorSavesTracker.set(gameId, savesMap);
    }
    savesMap.set(
      doctorAction.actorTelegramId,
      (savesMap.get(doctorAction.actorTelegramId) ?? 0) + 1,
    );
  } else if (resolution.eliminatedTelegramId !== null) {
    const victim = players.find(
      (p) => p.telegramId === resolution.eliminatedTelegramId,
    );
    if (victim) {
      await eliminateMafiaPlayer({
        gameId,
        telegramId: victim.telegramId,
        reason: 'night_mafia',
        round: game.phaseNumber,
      });
      victim.alive = false;
      morningOutcomeLine = t.morningKilled(formatPlayerMention(victim));
    }
  }

  // Recompute win condition right after night elimination
  const updatedEnginePlayers = players
    .filter((p) => p.role !== null)
    .map((p) => ({
      telegramId: p.telegramId,
      displayName: p.displayName,
      username: p.username,
      seatNumber: p.seatNumber,
      role: p.role!,
      alive: p.alive,
    }));

  const winner = checkMafiaWinCondition(updatedEnginePlayers);
  if (winner) {
    await activeTransport
      .callApi('sendMessage', {
        chat_id: game.chatId,
        text: `${t.brandHeader}\n\n${t.morningHeader(game.phaseNumber)}\n\n${morningOutcomeLine}`,
        parse_mode: 'HTML',
      })
      .catch(() => {});
    await finishAndAnnounceGame(game, winner);
    return;
  }

  // Enter Day Discussion
  const discSec = Math.round(MAFIA_DISCUSSION_DURATION_MS / 1000);
  const discEndsAt = new Date(
    Date.now() + MAFIA_DISCUSSION_DURATION_MS,
  ).toISOString();
  const updatedGame = await transitionMafiaGamePhase({
    gameId,
    status: 'day_discussion',
    phaseEndsAt: discEndsAt,
  });
  if (!updatedGame) return;

  const living = players.filter((p) => p.alive);
  const livingText = living
    .map((p) => `${p.seatNumber}. ${formatPlayerMention(p)}`)
    .join('\n');

  await activeTransport
    .callApi('sendMessage', {
      chat_id: game.chatId,
      text: [
        t.brandHeader,
        t.morningHeader(game.phaseNumber),
        morningOutcomeLine,
        t.discussionText(discSec),
        `${t.livingPlayersHeader(living.length)}\n${livingText}`,
      ].join('\n\n'),
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: t.btnSkipDiscussion,
              callback_data: `mafia:skip_disc:${game.gameId}:${game.phaseNumber}`,
            },
          ],
        ],
      },
    })
    .catch(() => {});

  schedulePhaseTimer({
    gameId: updatedGame.gameId,
    chatId: updatedGame.chatId,
    expectedStatus: 'day_discussion',
    expectedPhase: updatedGame.phaseNumber,
    expectedVoteRound: updatedGame.votingRounds,
    delayMs: MAFIA_DISCUSSION_DURATION_MS,
  });
}

async function resolveDayVoting(gameId: string): Promise<void> {
  const game = await getMafiaGameById(gameId);
  if (!game || (game.status !== 'day_voting' && game.status !== 'day_revote')) {
    return;
  }

  const [players, votes] = await Promise.all([
    getMafiaPlayers(gameId),
    getMafiaDayVotes(gameId, game.votingRounds),
  ]);

  const living = players.filter((p) => p.alive);
  const isRevote = game.status === 'day_revote';
  const engineLiving = living
    .filter((p) => p.role !== null)
    .map((p) => ({
      telegramId: p.telegramId,
      displayName: p.displayName,
      username: p.username,
      seatNumber: p.seatNumber,
      role: p.role!,
      alive: p.alive,
    }));

  const tally = tallyDayVotes({
    livingPlayers: engineLiving,
    votes: votes.map((v) => ({
      voterTelegramId: v.voterTelegramId,
      targetTelegramId: v.targetTelegramId,
    })),
    allowedCandidateIds: isRevote ? game.revoteCandidates : null,
  });

  // Remove inline buttons from finished voting message
  if (game.voteMessageId) {
    await activeTransport
      .callApi('editMessageReplyMarkup', {
        chat_id: game.chatId,
        message_id: game.voteMessageId,
        reply_markup: { inline_keyboard: [] },
      })
      .catch(() => {});
  }

  const t = MAFIA_TEXT[game.lang];
  const tallyRows = Array.from(tally.countsByTarget.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([targetId, cnt]) => {
      const target = players.find((p) => p.telegramId === targetId);
      const label = target ? formatPlayerMention(target) : String(targetId);
      return `• ${label}: <b>${cnt}</b>`;
    })
    .join('\n');

  if (tally.totalVotes === 0) {
    await activeTransport
      .callApi('sendMessage', {
        chat_id: game.chatId,
        text: `${t.brandHeader}\n\n${t.voteResultHeader(game.votingRounds)}\n\n${t.voteNoVotes}`,
        parse_mode: 'HTML',
      })
      .catch(() => {});
    await startNightPhase(game, players, game.phaseNumber + 1);
    return;
  }

  if (tally.topCandidates.length === 1) {
    const targetId = tally.topCandidates[0];
    const target = players.find((p) => p.telegramId === targetId);
    if (target) {
      await eliminateMafiaPlayer({
        gameId: game.gameId,
        telegramId: target.telegramId,
        reason: 'day_vote',
        round: game.phaseNumber,
      });
      target.alive = false;

      await activeTransport
        .callApi('sendMessage', {
          chat_id: game.chatId,
          text: [
            t.brandHeader,
            t.voteResultHeader(game.votingRounds),
            tallyRows,
            t.voteEliminated(formatPlayerMention(target), tally.maxVotes),
          ].join('\n\n'),
          parse_mode: 'HTML',
        })
        .catch(() => {});
    }

    const updatedEngine = players
      .filter((p) => p.role !== null)
      .map((p) => ({
        telegramId: p.telegramId,
        displayName: p.displayName,
        username: p.username,
        seatNumber: p.seatNumber,
        role: p.role!,
        alive: p.alive,
      }));
    const winner = checkMafiaWinCondition(updatedEngine);
    if (winner) {
      await finishAndAnnounceGame(game, winner);
      return;
    }

    await startNightPhase(game, players, game.phaseNumber + 1);
    return;
  }

  // Tie detected!
  if (!isRevote) {
    await activeTransport
      .callApi('sendMessage', {
        chat_id: game.chatId,
        text: [
          t.brandHeader,
          t.voteResultHeader(game.votingRounds),
          tallyRows,
          t.voteTiedStartRevote,
        ].join('\n\n'),
        parse_mode: 'HTML',
      })
      .catch(() => {});
    await startPublicVoting(game, players, true, tally.topCandidates);
    return;
  }

  // Still tied on revote -> deadlock, proceed to next night
  await activeTransport
    .callApi('sendMessage', {
      chat_id: game.chatId,
      text: [
        t.brandHeader,
        t.voteResultHeader(game.votingRounds),
        tallyRows,
        t.voteTiedDeadlock,
      ].join('\n\n'),
      parse_mode: 'HTML',
    })
    .catch(() => {});
  await startNightPhase(game, players, game.phaseNumber + 1);
}

async function handlePhaseTimeout(
  gameId: string,
  expectedStatus: string,
  expectedPhase: number,
  expectedVoteRound: number,
): Promise<void> {
  const game = await getMafiaGameById(gameId);
  if (!game) return;
  if (
    game.status !== expectedStatus ||
    game.phaseNumber !== expectedPhase ||
    game.votingRounds !== expectedVoteRound
  ) {
    return;
  }

  if (game.status === 'night') {
    await resolveNightAndAdvanceToDay(gameId);
  } else if (game.status === 'day_discussion') {
    const players = await getMafiaPlayers(gameId);
    await startPublicVoting(game, players, false);
  } else if (game.status === 'day_voting' || game.status === 'day_revote') {
    await resolveDayVoting(gameId);
  }
}

async function checkAndMaybeFinishNightEarly(gameId: string): Promise<void> {
  const game = await getMafiaGameById(gameId);
  if (!game || game.status !== 'night') return;

  const [players, actions] = await Promise.all([
    getMafiaPlayers(gameId),
    getMafiaNightActions(gameId, game.phaseNumber),
  ]);

  const living = players.filter((p) => p.alive);
  const livingMafia = living.filter((p) => isMafiaTeamRole(p.role));
  const livingComm = living.find((p) => p.role === 'commissioner');
  const livingDoc = living.find((p) => p.role === 'doctor');

  const mafiaActedSet = new Set(
    actions.filter((a) => a.actionType === 'mafia_kill').map((a) => a.actorTelegramId),
  );
  const commActed = !livingComm
    ? true
    : actions.some(
        (a) => a.actionType === 'comm_check' && a.actorTelegramId === livingComm.telegramId,
      );
  const docActed = !livingDoc
    ? true
    : actions.some(
        (a) => a.actionType === 'doc_heal' && a.actorTelegramId === livingDoc.telegramId,
      );
  const allMafiaActed =
    livingMafia.length === 0 ||
    livingMafia.every((m) => mafiaActedSet.has(m.telegramId));

  if (allMafiaActed && commActed && docActed) {
    clearGameTimer(game.gameId);
    await resolveNightAndAdvanceToDay(game.gameId);
  }
}

export interface TelegramUserInfo {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
}

export interface TelegramChatInfo {
  id: number;
  type?: string;
  title?: string;
}

export async function handleMafiaPrivateStartCommand(params: {
  user: TelegramUserInfo;
  chatId: number;
  startParam: string;
}): Promise<boolean> {
  const roleMatch = /^mafia_(?:role|dm)_([a-z0-9_]+)$/i.exec(params.startParam);
  const isGenericMafia = /^mafia$/i.test(params.startParam);
  if (!roleMatch && !isGenericMafia) return false;

  const gameId = roleMatch ? roleMatch[1] : null;
  const lookup = await getActiveMafiaRoleLookupForUser(params.user.id, gameId);

  if (lookup) {
    const t = MAFIA_TEXT[lookup.game.lang];
    await sendPrivateRoleCard(lookup.game, lookup.player, lookup.allPlayers);
    if (
      lookup.game.status === 'night' &&
      lookup.player.alive &&
      lookup.player.role &&
      lookup.player.role !== 'civilian'
    ) {
      const actions = await getMafiaNightActions(
        lookup.game.gameId,
        lookup.game.phaseNumber,
      );
      const alreadyActed = actions.some(
        (a) => a.actorTelegramId === lookup.player.telegramId,
      );
      if (!alreadyActed) {
        await sendNightActionPromptToPlayer(
          lookup.game,
          lookup.player,
          lookup.allPlayers,
        );
      }
    }
    await activeTransport
      .callApi('sendMessage', {
        chat_id: params.chatId,
        text: t.pmRoleDeliveredToChat,
        parse_mode: 'HTML',
      })
      .catch(() => {});
    return true;
  }

  // User opened bot from registration lobby before roles assigned, or no active game
  const fallbackLang: MafiaLanguage = 'ru';
  const t = MAFIA_TEXT[fallbackLang];
  await activeTransport
    .callApi('sendMessage', {
      chat_id: params.chatId,
      text: t.privateWelcome,
      parse_mode: 'HTML',
    })
    .catch(() => {});
  return true;
}

export async function handleMafiaTextCommand(params: {
  text: string;
  from: TelegramUserInfo;
  chat: TelegramChatInfo;
}): Promise<boolean> {
  const cmdMatch = /^\/(mafia|mafiastatus|mafiahelp|stopmafia)(?:@[a-zA-Z0-9_]+)?(?:\s|$)/i.exec(
    params.text.trim(),
  );
  if (!cmdMatch) return false;

  const command = cmdMatch[1].toLowerCase();
  const isGroup =
    params.chat.type === 'group' || params.chat.type === 'supergroup';
  const lang: MafiaLanguage = 'ru';
  const t = MAFIA_TEXT[lang];

  if (command === 'mafiahelp') {
    const active = isGroup
      ? await getActiveMafiaGameByChatId(params.chat.id)
      : null;
    const activeLang = active?.lang ?? lang;
    await activeTransport
      .callApi('sendMessage', {
        chat_id: params.chat.id,
        text: MAFIA_TEXT[activeLang].helpText,
        parse_mode: 'HTML',
      })
      .catch(() => {});
    return true;
  }

  if (!isGroup) {
    const botUsername = getEffectiveBotUsername();
    const replyMarkup = botUsername
      ? {
          inline_keyboard: [
            [
              {
                text: '➕ Добавить бота в группу / Guruhga qo‘shish',
                url: `https://t.me/${encodeURIComponent(botUsername)}?startgroup=mafia`,
              },
            ],
          ],
        }
      : undefined;

    await activeTransport
      .callApi('sendMessage', {
        chat_id: params.chat.id,
        text: `${t.brandHeader}\n\n${t.groupOnly}`,
        parse_mode: 'HTML',
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      })
      .catch(() => {});
    return true;
  }

  return withChatLock(params.chat.id, async () => {
    if (command === 'mafia') {
      const displayName = buildDisplayName(params.from);
      const res = await createMafiaRegistrationLobby({
        chatId: params.chat.id,
        chatTitle: params.chat.title ?? 'Группа',
        hostTelegramId: params.from.id,
        hostUsername: params.from.username ?? '',
        hostDisplayName: displayName,
      });

      const activeT = MAFIA_TEXT[res.game.lang];
      if (!res.created) {
        await activeTransport
          .callApi('sendMessage', {
            chat_id: params.chat.id,
            text: `${activeT.brandHeader}\n\n${activeT.activeGameExists}`,
            parse_mode: 'HTML',
          })
          .catch(() => {});
        return true;
      }

      const payload = buildLobbyMessagePayload(res.game, res.players);
      const sent = await activeTransport
        .callApi<{ message_id?: number }>('sendMessage', {
          chat_id: params.chat.id,
          text: payload.text,
          parse_mode: 'HTML',
          reply_markup: payload.reply_markup,
        })
        .catch(() => ({ ok: false, result: undefined }));

      if (sent.ok && sent.result?.message_id) {
        await setMafiaLobbyMessageId(res.game.gameId, sent.result.message_id);
      }
      return true;
    }

    const activeGame = await getActiveMafiaGameByChatId(params.chat.id);
    if (!activeGame) {
      await activeTransport
        .callApi('sendMessage', {
          chat_id: params.chat.id,
          text: `${t.brandHeader}\n\n${t.noActiveGame}`,
          parse_mode: 'HTML',
        })
        .catch(() => {});
      return true;
    }

    const activeT = MAFIA_TEXT[activeGame.lang];

    if (command === 'mafiastatus') {
      const players = await getMafiaPlayers(activeGame.gameId);
      const living = players.filter((p) => p.alive);
      const dead = players.filter((p) => !p.alive);
      const remainingSec = activeGame.phaseEndsAt
        ? Math.max(
            0,
            Math.round((Date.parse(activeGame.phaseEndsAt) - Date.now()) / 1000),
          )
        : null;

      const phaseNames: Record<MafiaLanguage, Record<string, string>> = {
        ru: {
          registration: 'Регистрация игроков',
          night: `Ночь ${activeGame.phaseNumber}`,
          day_discussion: `День ${activeGame.phaseNumber} — обсуждение`,
          day_voting: `День ${activeGame.phaseNumber} — голосование (раунд ${activeGame.votingRounds})`,
          day_revote: `День ${activeGame.phaseNumber} — переголосование (раунд ${activeGame.votingRounds})`,
        },
        uz: {
          registration: 'O‘yinchilarni yig‘ish',
          night: `${activeGame.phaseNumber}-tun`,
          day_discussion: `${activeGame.phaseNumber}-kun — muhokama`,
          day_voting: `${activeGame.phaseNumber}-kun — ovoz berish (${activeGame.votingRounds}-raund)`,
          day_revote: `${activeGame.phaseNumber}-kun — qayta ovoz (${activeGame.votingRounds}-raund)`,
        },
      };

      const lines = [
        activeT.brandHeader,
        activeT.statusHeader,
        `${activeGame.lang === 'uz' ? 'Bosqich' : 'Фаза'}: <b>${phaseNames[activeGame.lang][activeGame.status] ?? activeGame.status}</b>`,
        remainingSec !== null
          ? `${activeGame.lang === 'uz' ? 'Qolgan vaqt' : 'Осталось'}: <b>${remainingSec} сек.</b>`
          : '',
        `${activeT.livingPlayersHeader(living.length)}\n${living
          .map((p) => `${p.seatNumber}. ${formatPlayerMention(p)}`)
          .join('\n')}`,
        dead.length > 0
          ? `${activeGame.lang === 'uz' ? '💀 O‘yindan chiqqanlar' : '💀 Выбыли'} (${dead.length}): ${dead
              .map((p) => escapeHtml(p.displayName))
              .join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      await activeTransport
        .callApi('sendMessage', {
          chat_id: params.chat.id,
          text: lines,
          parse_mode: 'HTML',
        })
        .catch(() => {});
      return true;
    }

    if (command === 'stopmafia') {
      const isHost = activeGame.hostTelegramId === params.from.id;
      const isAdmin = isHost
        ? true
        : await isTelegramGroupAdmin(params.chat.id, params.from.id);
      if (!isAdmin) {
        await activeTransport
          .callApi('sendMessage', {
            chat_id: params.chat.id,
            text: activeT.hostOnlyAlert,
          })
          .catch(() => {});
        return true;
      }

      clearGameTimer(activeGame.gameId);
      doctorSavesTracker.delete(activeGame.gameId);
      await cancelMafiaGame(activeGame.gameId);

      if (activeGame.lobbyMessageId && activeGame.status === 'registration') {
        await activeTransport
          .callApi('editMessageReplyMarkup', {
            chat_id: activeGame.chatId,
            message_id: activeGame.lobbyMessageId,
            reply_markup: { inline_keyboard: [] },
          })
          .catch(() => {});
      }
      if (activeGame.voteMessageId) {
        await activeTransport
          .callApi('editMessageReplyMarkup', {
            chat_id: activeGame.chatId,
            message_id: activeGame.voteMessageId,
            reply_markup: { inline_keyboard: [] },
          })
          .catch(() => {});
      }

      await activeTransport
        .callApi('sendMessage', {
          chat_id: params.chat.id,
          text: `${activeT.brandHeader}\n\n${activeT.gameStopped}`,
          parse_mode: 'HTML',
        })
        .catch(() => {});
      return true;
    }

    return false;
  });
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUserInfo;
  message?: {
    message_id?: number;
    chat?: TelegramChatInfo;
  };
  data?: string;
}

async function answerCallback(
  callbackQueryId: string,
  text?: string,
  showAlert = false,
): Promise<void> {
  await activeTransport
    .callApi('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      ...(text ? { text } : {}),
      show_alert: showAlert,
    })
    .catch(() => {});
}

export async function handleMafiaCallbackQuery(
  query: TelegramCallbackQuery,
): Promise<boolean> {
  const data = query.data?.trim() ?? '';
  if (!data.startsWith('mafia:')) return false;

  const parts = data.split(':');
  const action = parts[1];
  const gameId = parts[2];
  if (!action || !gameId) {
    await answerCallback(query.id);
    return true;
  }

  const gameLookup = await getMafiaGameById(gameId);
  if (!gameLookup) {
    await answerCallback(query.id, 'Игра не найдена.', true);
    return true;
  }

  return withChatLock(gameLookup.chatId, async () => {
    const game = await getMafiaGameById(gameId);
    if (!game) {
      await answerCallback(query.id, 'Игра не найдена.', true);
      return true;
    }
    const t = MAFIA_TEXT[game.lang];

    if (action === 'join') {
      const displayName = buildDisplayName(query.from);
      const res = await joinMafiaLobby({
        gameId: game.gameId,
        telegramId: query.from.id,
        username: query.from.username ?? '',
        displayName,
        maxPlayers: MAFIA_MAX_PLAYERS,
      });
      if (res.outcome === 'closed') {
        await answerCallback(query.id, t.registrationCancelled, true);
        return true;
      }
      if (res.outcome === 'already_joined') {
        await answerCallback(query.id, t.alreadyJoinedAlert, false);
        return true;
      }
      if (res.outcome === 'full') {
        await answerCallback(query.id, t.lobbyFullAlert, true);
        return true;
      }

      const pmReady = await canReachUserInPm(query.from.id);
      await answerCallback(
        query.id,
        pmReady ? t.joinedAlert : t.joinedNeedPmAlert,
        !pmReady,
      );
      if (res.game) {
        await refreshLobbyMessage(res.game, res.players);
      }
      return true;
    }

    if (action === 'leave') {
      const res = await leaveMafiaLobby({
        gameId: game.gameId,
        telegramId: query.from.id,
      });
      if (res.outcome === 'closed') {
        await answerCallback(query.id, t.registrationCancelled, true);
        return true;
      }
      if (res.outcome === 'not_in_lobby') {
        await answerCallback(query.id, t.notInLobbyAlert, false);
        return true;
      }
      await answerCallback(query.id, t.leftAlert, false);
      if (res.game) {
        await refreshLobbyMessage(res.game, res.players);
      }
      return true;
    }

    if (action === 'lang') {
      const isHost = game.hostTelegramId === query.from.id;
      const isAdmin = isHost
        ? true
        : await isTelegramGroupAdmin(game.chatId, query.from.id);
      if (!isAdmin) {
        await answerCallback(query.id, t.hostOnlyAlert, true);
        return true;
      }
      const updated = await toggleMafiaLobbyLanguage(game.gameId);
      const players = await getMafiaPlayers(game.gameId);
      await answerCallback(query.id);
      if (updated) {
        await refreshLobbyMessage(updated, players);
      }
      return true;
    }

    if (action === 'cancel') {
      if (game.status !== 'registration') {
        await answerCallback(query.id, t.registrationCancelled, false);
        return true;
      }
      const isHost = game.hostTelegramId === query.from.id;
      const isAdmin = isHost
        ? true
        : await isTelegramGroupAdmin(game.chatId, query.from.id);
      if (!isAdmin) {
        await answerCallback(query.id, t.hostOnlyAlert, true);
        return true;
      }
      await cancelMafiaGame(game.gameId);
      await answerCallback(query.id, t.registrationCancelled, false);
      if (game.lobbyMessageId) {
        await activeTransport
          .callApi('editMessageText', {
            chat_id: game.chatId,
            message_id: game.lobbyMessageId,
            text: `${t.brandHeader}\n\n${t.registrationCancelled}`,
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard: [] },
          })
          .catch(() => {});
      }
      return true;
    }

    if (action === 'start') {
      if (game.status !== 'registration') {
        await answerCallback(query.id);
        return true;
      }
      const isHost = game.hostTelegramId === query.from.id;
      const isAdmin = isHost
        ? true
        : await isTelegramGroupAdmin(game.chatId, query.from.id);
      if (!isAdmin) {
        await answerCallback(query.id, t.hostOnlyAlert, true);
        return true;
      }

      const players = await getMafiaPlayers(game.gameId);
      if (players.length < MAFIA_MIN_PLAYERS) {
        await answerCallback(
          query.id,
          t.needMinPlayersAlert(MAFIA_MIN_PLAYERS, players.length),
          true,
        );
        return true;
      }

      const roles = assignClassicMafiaRoles(players.length);
      const assignments = new Map<number, MafiaRole>();
      players.forEach((p, idx) => {
        assignments.set(p.telegramId, roles[idx]);
      });

      const phaseEndsAt = new Date(
        Date.now() + MAFIA_NIGHT_DURATION_MS,
      ).toISOString();
      const started = await startMafiaGameWithRoles({
        gameId: game.gameId,
        assignments,
        phaseEndsAt,
      });
      if (!started) {
        await answerCallback(query.id);
        return true;
      }

      await answerCallback(query.id, '🎭 Игра начинается!');

      if (started.game.lobbyMessageId) {
        await activeTransport
          .callApi('editMessageText', {
            chat_id: started.game.chatId,
            message_id: started.game.lobbyMessageId,
            text: `${t.brandHeader}\n\n${t.rolesAssignedGroup}\n\n${t.lobbyPlayersCount(started.players.length, MAFIA_MAX_PLAYERS)}`,
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard: [] },
          })
          .catch(() => {});
      }

      // Send secret role cards to all players via PM
      const missingPmPlayers: MafiaPlayerRecord[] = [];
      for (const p of started.players) {
        const ok = await sendPrivateRoleCard(
          started.game,
          p,
          started.players,
        );
        if (!ok) {
          missingPmPlayers.push(p);
        }
      }

      if (missingPmPlayers.length > 0) {
        const mentions = missingPmPlayers
          .map((p) => formatPlayerMention(p))
          .join(', ');
        const getRoleUrl = buildBotStartUrl(`mafia_role_${started.game.gameId}`);
        await activeTransport
          .callApi('sendMessage', {
            chat_id: started.game.chatId,
            text: t.missingPmWarning(mentions),
            parse_mode: 'HTML',
            ...(getRoleUrl
              ? {
                  reply_markup: {
                    inline_keyboard: [[{ text: t.btnGetRoleInPm, url: getRoleUrl }]],
                  },
                }
              : {}),
          })
          .catch(() => {});
      }

      await announceAndRunNightPhase(started.game, started.players);
      return true;
    }

    if (action === 'night') {
      // mafia:night:<gameId>:<phase>:<kind>:<targetId>
      const phase = Number(parts[3]);
      const kind = parts[4];
      const targetId = Number(parts[5]);
      if (
        game.status !== 'night' ||
        game.phaseNumber !== phase ||
        !Number.isFinite(targetId)
      ) {
        await answerCallback(query.id, t.nightActionNotEligible, true);
        return true;
      }

      const players = await getMafiaPlayers(game.gameId);
      const actor = players.find((p) => p.telegramId === query.from.id);
      const target = players.find((p) => p.telegramId === targetId);
      if (!actor || !actor.alive || !actor.role || !target || !target.alive) {
        await answerCallback(query.id, t.nightActionNotEligible, true);
        return true;
      }

      let actionType: 'mafia_kill' | 'comm_check' | 'doc_heal' | null = null;
      if (
        kind === 'kill' &&
        isMafiaTeamRole(actor.role) &&
        !isMafiaTeamRole(target.role)
      ) {
        actionType = 'mafia_kill';
      } else if (
        kind === 'comm' &&
        actor.role === 'commissioner' &&
        target.telegramId !== actor.telegramId
      ) {
        actionType = 'comm_check';
      } else if (kind === 'doc' && actor.role === 'doctor') {
        actionType = 'doc_heal';
      }

      if (!actionType) {
        await answerCallback(query.id, t.nightActionNotEligible, true);
        return true;
      }

      const submitRes = await submitMafiaNightAction({
        gameId: game.gameId,
        phaseNumber: game.phaseNumber,
        actorTelegramId: actor.telegramId,
        actionType,
        targetTelegramId: target.telegramId,
      });

      if (!submitRes.inserted) {
        await answerCallback(query.id, t.nightActionDuplicate, true);
        return true;
      }

      await answerCallback(query.id, t.nightActionAccepted);

      if (query.message?.message_id && query.message.chat?.id) {
        await activeTransport
          .callApi('editMessageText', {
            chat_id: query.message.chat.id,
            message_id: query.message.message_id,
            text: `${t.nightActionAccepted}\n🎯 <b>${escapeHtml(target.displayName)}</b>`,
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard: [] },
          })
          .catch(() => {});
      }

      if (actionType === 'comm_check') {
        const isMaf = isMafiaTeamRole(target.role);
        await activeTransport
          .callApi('sendMessage', {
            chat_id: actor.telegramId,
            text: isMaf
              ? t.commResultMafia(target.displayName)
              : t.commResultClean(target.displayName),
            parse_mode: 'HTML',
          })
          .catch(() => {});
      } else if (actionType === 'mafia_kill') {
        const teammates = players.filter(
          (p) =>
            p.alive &&
            isMafiaTeamRole(p.role) &&
            p.telegramId !== actor.telegramId,
        );
        for (const mate of teammates) {
          await activeTransport
            .callApi('sendMessage', {
              chat_id: mate.telegramId,
              text: t.nightMafiaTeamUpdate(actor.displayName, target.displayName),
              parse_mode: 'HTML',
            })
            .catch(() => {});
        }
      }

      await checkAndMaybeFinishNightEarly(game.gameId);
      return true;
    }

    if (action === 'skip_disc') {
      const phase = Number(parts[3]);
      if (game.status !== 'day_discussion' || game.phaseNumber !== phase) {
        await answerCallback(query.id);
        return true;
      }
      const isHost = game.hostTelegramId === query.from.id;
      const isAdmin = isHost
        ? true
        : await isTelegramGroupAdmin(game.chatId, query.from.id);
      if (!isAdmin) {
        await answerCallback(query.id, t.hostOnlyAlert, true);
        return true;
      }
      clearGameTimer(game.gameId);
      if (query.message?.message_id) {
        await activeTransport
          .callApi('editMessageReplyMarkup', {
            chat_id: game.chatId,
            message_id: query.message.message_id,
            reply_markup: { inline_keyboard: [] },
          })
          .catch(() => {});
      }
      await answerCallback(query.id);
      const players = await getMafiaPlayers(game.gameId);
      await startPublicVoting(game, players, false);
      return true;
    }

    if (action === 'vote') {
      // mafia:vote:<gameId>:<voteRound>:<targetId>
      const voteRound = Number(parts[3]);
      const targetId = Number(parts[4]);
      if (
        (game.status !== 'day_voting' && game.status !== 'day_revote') ||
        game.votingRounds !== voteRound ||
        !Number.isFinite(targetId)
      ) {
        await answerCallback(query.id, t.voteInvalidAlert, true);
        return true;
      }

      const players = await getMafiaPlayers(game.gameId);
      const voter = players.find((p) => p.telegramId === query.from.id);
      if (!voter) {
        await answerCallback(query.id, t.notInLobbyAlert, true);
        return true;
      }
      if (!voter.alive) {
        await answerCallback(query.id, t.voteDeadAlert, true);
        return true;
      }

      const target = players.find((p) => p.telegramId === targetId);
      if (!target || !target.alive) {
        await answerCallback(query.id, t.voteInvalidAlert, true);
        return true;
      }
      if (
        game.status === 'day_revote' &&
        !game.revoteCandidates.includes(target.telegramId)
      ) {
        await answerCallback(query.id, t.voteInvalidAlert, true);
        return true;
      }

      const voteRes = await submitMafiaDayVote({
        gameId: game.gameId,
        voteRound,
        voterTelegramId: voter.telegramId,
        targetTelegramId: target.telegramId,
      });

      if (!voteRes.inserted) {
        await answerCallback(query.id, t.voteDuplicateAlert, true);
        return true;
      }

      await answerCallback(query.id, t.voteCountedAlert(target.displayName));

      const allVotes = await getMafiaDayVotes(game.gameId, voteRound);
      const living = players.filter((p) => p.alive);
      const counts = new Map<number, number>();
      for (const v of allVotes) {
        counts.set(v.targetTelegramId, (counts.get(v.targetTelegramId) ?? 0) + 1);
      }

      if (allVotes.length >= living.length) {
        clearGameTimer(game.gameId);
        await resolveDayVoting(game.gameId);
      } else {
        await refreshVotingMessage(game, players, counts, allVotes.length);
      }
      return true;
    }

    if (action === 'again') {
      const displayName = buildDisplayName(query.from);
      const res = await createMafiaRegistrationLobby({
        chatId: game.chatId,
        chatTitle: game.chatTitle || 'Группа',
        hostTelegramId: query.from.id,
        hostUsername: query.from.username ?? '',
        hostDisplayName: displayName,
        lang: game.lang,
      });
      await answerCallback(query.id);
      if (!res.created) {
        await activeTransport
          .callApi('sendMessage', {
            chat_id: game.chatId,
            text: `${t.brandHeader}\n\n${t.activeGameExists}`,
            parse_mode: 'HTML',
          })
          .catch(() => {});
        return true;
      }
      const payload = buildLobbyMessagePayload(res.game, res.players);
      const sent = await activeTransport
        .callApi<{ message_id?: number }>('sendMessage', {
          chat_id: game.chatId,
          text: payload.text,
          parse_mode: 'HTML',
          reply_markup: payload.reply_markup,
        })
        .catch(() => ({ ok: false, result: undefined }));
      if (sent.ok && sent.result?.message_id) {
        await setMafiaLobbyMessageId(res.game.gameId, sent.result.message_id);
      }
      return true;
    }

    await answerCallback(query.id);
    return true;
  });
}
