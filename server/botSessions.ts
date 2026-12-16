import crypto from 'node:crypto';
import {
  applyStepMove,
  createInitialBoard,
  findMatchingLegalMove,
  formatMoveNotation,
  serializeBoardPosition,
  type BoardState,
  type MoveHistoryEntry,
  type PlayerColor,
  type Position,
} from '../src/shared/checkersEngine.ts';
import { chooseAiTurnSequence } from '../src/games/checkers/ai.ts';
import type { CheckersDifficulty } from '../src/shared/types.ts';
import { finalizeMatchInDb, getUserById } from './db.ts';

interface BotMatchSession {
  sessionId: string;
  playerId: string;
  playerName: string;
  difficulty: CheckersDifficulty;
  board: BoardState;
  currentTurn: PlayerColor;
  mustContinueFrom: Position | null;
  quietMovesCount: number;
  moveCount: number;
  capturedByWhite: number;
  capturedByBlack: number;
  kingsPromoted: number;
  moveHistory: MoveHistoryEntry[];
  positionCounts: Record<string, number>;
  startedAt: number;
  updatedAt: number;
  finished: boolean;
  winner: PlayerColor | 'draw' | null;
  winReason: string | null;
}

const botSessions = new Map<string, BotMatchSession>();
const BOT_SESSION_TTL_MS = 2 * 60 * 60 * 1000;

function pruneStaleBotSessions(): void {
  const cutoff = Date.now() - BOT_SESSION_TTL_MS;
  for (const [id, s] of botSessions.entries()) {
    if (s.updatedAt < cutoff) {
      botSessions.delete(id);
    }
  }
}

export async function startBotMatchSession(
  playerId: string,
  difficulty: CheckersDifficulty,
): Promise<BotMatchSession> {
  pruneStaleBotSessions();
  const user = await getUserById(playerId);
  const initial = createInitialBoard();
  const now = Date.now();

  const session: BotMatchSession = {
    sessionId: `bot_${crypto.randomUUID()}`,
    playerId,
    playerName: user?.displayName ?? 'Игрок',
    difficulty,
    board: initial,
    currentTurn: 'white',
    mustContinueFrom: null,
    quietMovesCount: 0,
    moveCount: 0,
    capturedByWhite: 0,
    capturedByBlack: 0,
    kingsPromoted: 0,
    moveHistory: [],
    positionCounts: {
      [serializeBoardPosition(initial, 'white')]: 1,
    },
    startedAt: now,
    updatedAt: now,
    finished: false,
    winner: null,
    winReason: null,
  };

  botSessions.set(session.sessionId, session);
  return session;
}

async function recordCompletedBotMatch(session: BotMatchSession): Promise<void> {
  if (!session.winner || !session.winReason) return;
  const botId = `bot_${session.difficulty}`;
  const botName =
    session.difficulty === 'easy'
      ? 'Бот PLAYX (Обычный)'
      : 'Бот PLAYX (Мастер)';

  await finalizeMatchInDb({
    matchId: session.sessionId,
    gameId: 'checkers',
    mode: 'bot',
    whitePlayerId: session.playerId,
    whiteName: session.playerName,
    blackPlayerId: botId,
    blackName: botName,
    winner: session.winner,
    winReason: session.winReason,
    totalMoves: session.moveCount,
    durationSec: Math.max(1, Math.round((Date.now() - session.startedAt) / 1000)),
    moveHistory: session.moveHistory,
    isRanked: false,
  });
}

export async function submitBotPlayerMove(
  sessionId: string,
  playerId: string,
  from: Position,
  to: Position,
): Promise<{
  session: BotMatchSession;
  aiSteps: Array<{
    from: Position;
    to: Position;
    captured: Position | null;
    promoted: boolean;
  }>;
}> {
  const session = botSessions.get(sessionId);
  if (!session || session.playerId !== playerId) {
    throw new Error('Игровая сессия с ботом не найдена');
  }
  if (session.finished) {
    throw new Error('Партия уже завершена');
  }
  if (session.currentTurn !== 'white') {
    throw new Error('Сейчас не ваш ход');
  }

  const legalMove = findMatchingLegalMove(
    session.board,
    'white',
    from,
    to,
    session.mustContinueFrom,
  );
  if (!legalMove) {
    throw new Error('Недопустимый ход в шашках');
  }

  const wasKing =
    session.board[legalMove.from.row]?.[legalMove.from.col]?.isKing ?? false;
  const outcome = applyStepMove(
    session.board,
    legalMove,
    session.quietMovesCount,
    session.positionCounts,
  );

  session.board = outcome.board;
  session.moveCount += 1;
  session.updatedAt = Date.now();
  if (outcome.capturedPiece) session.capturedByWhite += 1;
  if (outcome.promoted) session.kingsPromoted += 1;

  session.quietMovesCount =
    legalMove.captured || !wasKing ? 0 : session.quietMovesCount + 1;

  session.moveHistory.push({
    ply: session.moveCount,
    color: 'white',
    from: legalMove.from,
    to: legalMove.to,
    captured: legalMove.captured,
    promoted: outcome.promoted,
    notation: formatMoveNotation(legalMove, outcome.promoted),
    timestamp: Date.now(),
  });

  if (outcome.mustContinueFrom) {
    session.mustContinueFrom = outcome.mustContinueFrom;
    session.currentTurn = 'white';
    return { session, aiSteps: [] };
  }

  session.mustContinueFrom = null;
  session.currentTurn = outcome.nextTurn;
  const posKey = serializeBoardPosition(session.board, session.currentTurn);
  session.positionCounts[posKey] = (session.positionCounts[posKey] ?? 0) + 1;

  if (outcome.winner && outcome.winReason) {
    session.finished = true;
    session.winner = outcome.winner;
    session.winReason = outcome.winReason;
    await recordCompletedBotMatch(session);
    botSessions.delete(sessionId);
    return { session, aiSteps: [] };
  }

  // Execute AI's full turn on the server so results remain tamper-proof
  const aiSequence = chooseAiTurnSequence(
    session.board,
    'black',
    session.difficulty,
  );

  const aiSteps: Array<{
    from: Position;
    to: Position;
    captured: Position | null;
    promoted: boolean;
  }> = [];

  if (aiSequence.length === 0) {
    session.finished = true;
    session.winner = 'white';
    session.winReason = 'У бота не осталось допустимых ходов';
    await recordCompletedBotMatch(session);
    botSessions.delete(sessionId);
    return { session, aiSteps };
  }

  for (const step of aiSequence) {
    const aiOutcome = applyStepMove(
      session.board,
      step,
      session.quietMovesCount,
      session.positionCounts,
    );
    session.board = aiOutcome.board;
    session.moveCount += 1;
    if (aiOutcome.capturedPiece) session.capturedByBlack += 1;
    if (aiOutcome.promoted) session.kingsPromoted += 1;
    session.quietMovesCount = step.captured ? 0 : session.quietMovesCount + 1;

    session.moveHistory.push({
      ply: session.moveCount,
      color: 'black',
      from: step.from,
      to: step.to,
      captured: step.captured,
      promoted: aiOutcome.promoted,
      notation: formatMoveNotation(step, aiOutcome.promoted),
      timestamp: Date.now(),
    });

    aiSteps.push({
      from: step.from,
      to: step.to,
      captured: step.captured,
      promoted: aiOutcome.promoted,
    });

    session.currentTurn = aiOutcome.nextTurn;
    session.mustContinueFrom = aiOutcome.mustContinueFrom;

    if (aiOutcome.winner && aiOutcome.winReason) {
      session.finished = true;
      session.winner = aiOutcome.winner;
      session.winReason = aiOutcome.winReason;
      await recordCompletedBotMatch(session);
      botSessions.delete(sessionId);
      return { session, aiSteps };
    }
  }

  const afterAiKey = serializeBoardPosition(session.board, session.currentTurn);
  session.positionCounts[afterAiKey] =
    (session.positionCounts[afterAiKey] ?? 0) + 1;

  return { session, aiSteps };
}

export async function resignBotMatchSession(
  sessionId: string,
  playerId: string,
): Promise<BotMatchSession> {
  const session = botSessions.get(sessionId);
  if (!session || session.playerId !== playerId) {
    throw new Error('Игровая сессия с ботом не найдена');
  }
  if (!session.finished) {
    session.finished = true;
    session.winner = 'black';
    session.winReason = `${session.playerName} сдался`;
    await recordCompletedBotMatch(session);
  }
  botSessions.delete(sessionId);
  return session;
}
