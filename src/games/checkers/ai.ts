import {
  BOARD_SIZE,
  applyStepMove,
  getCaptureMovesForPiece,
  getOpponent,
  getValidMoves,
  type BoardState,
  type CheckersMove,
  type PlayerColor,
} from '../../shared/checkersEngine.ts';
import type { CheckersDifficulty } from '../../shared/types.ts';

export interface TurnSequence {
  steps: CheckersMove[];
  resultingBoard: BoardState;
}

export function generateTurnSequences(
  board: BoardState,
  player: PlayerColor,
): TurnSequence[] {
  const initialMoves = getValidMoves(board, player, null);
  if (initialMoves.length === 0) return [];

  const sequences: TurnSequence[] = [];

  function expandChain(
    currentBoard: BoardState,
    currentSteps: CheckersMove[],
    lastMove: CheckersMove,
  ): void {
    const outcome = applyStepMove(currentBoard, lastMove, 0);
    const updatedSteps = [...currentSteps, lastMove];

    if (outcome.mustContinueFrom) {
      const nextCaptures = getCaptureMovesForPiece(
        outcome.board,
        outcome.mustContinueFrom.row,
        outcome.mustContinueFrom.col,
      );
      if (nextCaptures.length > 0) {
        for (const cap of nextCaptures) {
          expandChain(outcome.board, updatedSteps, cap);
        }
        return;
      }
    }

    sequences.push({
      steps: updatedSteps,
      resultingBoard: outcome.board,
    });
  }

  for (const move of initialMoves) {
    expandChain(board, [], move);
  }

  return sequences;
}

function evaluateBoard(board: BoardState, perspective: PlayerColor): number {
  const opponent = getOpponent(perspective);
  let score = 0;
  let myPieces = 0;
  let oppPieces = 0;

  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      const piece = board[row][col];
      if (!piece) continue;

      const isMine = piece.color === perspective;
      if (isMine) myPieces++;
      else oppPieces++;

      let value = piece.isKing ? 185 : 100;

      const inCenterCols = col >= 2 && col <= 5;
      const inCenterRows = row >= 2 && row <= 5;
      if (inCenterCols && inCenterRows) {
        value += 10;
      } else if (col === 0 || col === 7) {
        value += 4;
      }

      if (!piece.isKing) {
        const advancement = piece.color === 'black' ? row : 7 - row;
        value += advancement * 5;

        const isHomeRank =
          (piece.color === 'black' && row === 0) ||
          (piece.color === 'white' && row === 7);
        if (isHomeRank) {
          value += 8;
        }
      } else {
        const centerDist = Math.abs(3.5 - row) + Math.abs(3.5 - col);
        value += Math.max(0, 12 - centerDist * 2);
      }

      score += isMine ? value : -value;
    }
  }

  if (oppPieces === 0) return 10000;
  if (myPieces === 0) return -10000;

  const myMoves = getValidMoves(board, perspective, null).length;
  const oppMoves = getValidMoves(board, opponent, null).length;
  if (myMoves === 0) return -9500;
  if (oppMoves === 0) return 9500;

  score += (myMoves - oppMoves) * 3;
  return score;
}

function minimax(
  board: BoardState,
  depth: number,
  alpha: number,
  beta: number,
  maximizingPlayer: boolean,
  aiColor: PlayerColor,
): number {
  const currentTurn = maximizingPlayer ? aiColor : getOpponent(aiColor);
  const sequences = generateTurnSequences(board, currentTurn);

  if (sequences.length === 0) {
    return maximizingPlayer ? -9500 - depth * 10 : 9500 + depth * 10;
  }

  if (depth === 0) {
    return evaluateBoard(board, aiColor);
  }

  sequences.sort((a, b) => {
    const aCap = a.steps[0].captured ? a.steps.length : 0;
    const bCap = b.steps[0].captured ? b.steps.length : 0;
    return bCap - aCap;
  });

  if (maximizingPlayer) {
    let maxEval = -Infinity;
    for (const seq of sequences) {
      const val = minimax(seq.resultingBoard, depth - 1, alpha, beta, false, aiColor);
      if (val > maxEval) maxEval = val;
      if (val > alpha) alpha = val;
      if (beta <= alpha) break;
    }
    return maxEval;
  } else {
    let minEval = Infinity;
    for (const seq of sequences) {
      const val = minimax(seq.resultingBoard, depth - 1, alpha, beta, true, aiColor);
      if (val < minEval) minEval = val;
      if (val < beta) beta = val;
      if (beta <= alpha) break;
    }
    return minEval;
  }
}

export function chooseAiTurnSequence(
  board: BoardState,
  aiColor: PlayerColor,
  difficulty: CheckersDifficulty,
): CheckersMove[] {
  const sequences = generateTurnSequences(board, aiColor);
  if (sequences.length === 0) return [];
  if (sequences.length === 1) return sequences[0].steps;

  if (difficulty === 'easy') {
    if (Math.random() < 0.45) {
      const randomIdx = Math.floor(Math.random() * sequences.length);
      return sequences[randomIdx].steps;
    }

    const scored = sequences.map((seq) => ({
      seq,
      score: evaluateBoard(seq.resultingBoard, aiColor) + (Math.random() * 40 - 20),
    }));
    scored.sort((a, b) => b.score - a.score);
    return scored[0].seq.steps;
  }

  let bestScore = -Infinity;
  let bestSequences: TurnSequence[] = [];

  for (const seq of sequences) {
    const score = minimax(seq.resultingBoard, 3, -Infinity, Infinity, false, aiColor);
    if (score > bestScore) {
      bestScore = score;
      bestSequences = [seq];
    } else if (score === bestScore) {
      bestSequences.push(seq);
    }
  }

  const chosen = bestSequences[Math.floor(Math.random() * bestSequences.length)];
  return chosen.steps;
}
