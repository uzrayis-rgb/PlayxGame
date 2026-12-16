export type PlayerColor = 'white' | 'black';

export interface Position {
  row: number;
  col: number;
}

export interface CheckersPiece {
  id: string;
  color: PlayerColor;
  isKing: boolean;
}

export type BoardState = (CheckersPiece | null)[][];

export interface CheckersMove {
  from: Position;
  to: Position;
  captured: Position | null;
}

export interface MoveHistoryEntry {
  ply: number;
  color: PlayerColor;
  from: Position;
  to: Position;
  captured: Position | null;
  promoted: boolean;
  notation: string;
  timestamp: number;
}

export interface StepOutcome {
  board: BoardState;
  promoted: boolean;
  capturedPiece: CheckersPiece | null;
  mustContinueFrom: Position | null;
  nextTurn: PlayerColor;
  winner: PlayerColor | 'draw' | null;
  winReason: string | null;
}

export const BOARD_SIZE = 8;
export const DRAW_QUIET_MOVE_LIMIT = 40;
export const THREEFOLD_REPETITION_COUNT = 3;

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

export function formatSquare(pos: Position): string {
  const file = FILES[pos.col] ?? '?';
  const rank = BOARD_SIZE - pos.row;
  return `${file}${rank}`;
}

export function formatMoveNotation(
  move: CheckersMove,
  promoted: boolean,
): string {
  const separator = move.captured ? '×' : '→';
  const suffix = promoted ? ' ♛' : '';
  return `${formatSquare(move.from)} ${separator} ${formatSquare(move.to)}${suffix}`;
}

export function getOpponent(color: PlayerColor): PlayerColor {
  return color === 'white' ? 'black' : 'white';
}

export function isPlayableSquare(row: number, col: number): boolean {
  return (row + col) % 2 === 1;
}

export function isInsideBoard(row: number, col: number): boolean {
  return row >= 0 && row < BOARD_SIZE && col >= 0 && col < BOARD_SIZE;
}

export function createInitialBoard(): BoardState {
  const board: BoardState = Array.from({ length: BOARD_SIZE }, () =>
    Array.from({ length: BOARD_SIZE }, () => null),
  );

  let blackIdx = 1;
  let whiteIdx = 1;

  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      if (!isPlayableSquare(row, col)) continue;
      if (row < 3) {
        board[row][col] = {
          id: `b-${blackIdx++}`,
          color: 'black',
          isKing: false,
        };
      } else if (row > 4) {
        board[row][col] = {
          id: `w-${whiteIdx++}`,
          color: 'white',
          isKing: false,
        };
      }
    }
  }

  return board;
}

export function cloneBoard(board: BoardState): BoardState {
  return board.map((row) => row.map((cell) => (cell ? { ...cell } : null)));
}

export function serializeBoardPosition(
  board: BoardState,
  turn: PlayerColor,
): string {
  const rows: string[] = [];
  for (let row = 0; row < BOARD_SIZE; row++) {
    let rowKey = '';
    for (let col = 0; col < BOARD_SIZE; col++) {
      if (!isPlayableSquare(row, col)) continue;
      const p = board[row][col];
      if (!p) {
        rowKey += '.';
      } else if (p.color === 'white') {
        rowKey += p.isKing ? 'W' : 'w';
      } else {
        rowKey += p.isKing ? 'B' : 'b';
      }
    }
    rows.push(rowKey);
  }
  return `${turn}:${rows.join('/')}`;
}

function getMoveRowDirections(piece: CheckersPiece): number[] {
  if (piece.isKing) return [-1, 1];
  return piece.color === 'white' ? [-1] : [1];
}

const CAPTURE_DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

export function getCaptureMovesForPiece(
  board: BoardState,
  row: number,
  col: number,
): CheckersMove[] {
  const piece = board[row]?.[col];
  if (!piece) return [];

  const captures: CheckersMove[] = [];

  if (piece.isKing) {
    // Flying King: slide along each of the 4 diagonals, jump 1 enemy piece, land on any empty square beyond it
    for (const [dr, dc] of CAPTURE_DIRECTIONS) {
      let r = row + dr;
      let c = col + dc;

      while (isInsideBoard(r, c)) {
        const current = board[r][c];
        if (current === null) {
          r += dr;
          c += dc;
          continue;
        }

        if (current.color === piece.color) {
          break;
        }

        const enemyPos: Position = { row: r, col: c };
        let landR = r + dr;
        let landC = c + dc;

        while (isInsideBoard(landR, landC) && board[landR][landC] === null) {
          if (isPlayableSquare(landR, landC)) {
            captures.push({
              from: { row, col },
              to: { row: landR, col: landC },
              captured: enemyPos,
            });
          }
          landR += dr;
          landC += dc;
        }

        break;
      }
    }

    return captures;
  }

  // Regular piece: 1-step diagonal capture forward or backward
  for (const [dr, dc] of CAPTURE_DIRECTIONS) {
    const midRow = row + dr;
    const midCol = col + dc;
    const landRow = row + dr * 2;
    const landCol = col + dc * 2;

    if (!isInsideBoard(landRow, landCol) || !isPlayableSquare(landRow, landCol)) {
      continue;
    }

    const midPiece = board[midRow][midCol];
    if (
      midPiece &&
      midPiece.color !== piece.color &&
      board[landRow][landCol] === null
    ) {
      captures.push({
        from: { row, col },
        to: { row: landRow, col: landCol },
        captured: { row: midRow, col: midCol },
      });
    }
  }

  return captures;
}

export function getSimpleMovesForPiece(
  board: BoardState,
  row: number,
  col: number,
): CheckersMove[] {
  const piece = board[row]?.[col];
  if (!piece) return [];

  const moves: CheckersMove[] = [];

  if (piece.isKing) {
    for (const [dr, dc] of CAPTURE_DIRECTIONS) {
      let nextRow = row + dr;
      let nextCol = col + dc;

      while (isInsideBoard(nextRow, nextCol) && board[nextRow][nextCol] === null) {
        if (isPlayableSquare(nextRow, nextCol)) {
          moves.push({
            from: { row, col },
            to: { row: nextRow, col: nextCol },
            captured: null,
          });
        }
        nextRow += dr;
        nextCol += dc;
      }
    }

    return moves;
  }

  const dirs = getMoveRowDirections(piece);
  for (const dr of dirs) {
    for (const dc of [-1, 1]) {
      const nextRow = row + dr;
      const nextCol = col + dc;
      if (
        isInsideBoard(nextRow, nextCol) &&
        isPlayableSquare(nextRow, nextCol) &&
        board[nextRow][nextCol] === null
      ) {
        moves.push({
          from: { row, col },
          to: { row: nextRow, col: nextCol },
          captured: null,
        });
      }
    }
  }

  return moves;
}

/**
 * Returns all legal moves for the active player.
 * Strictly enforces mandatory captures across the entire board.
 */
export function getValidMoves(
  board: BoardState,
  player: PlayerColor,
  forcedFromPos: Position | null = null,
): CheckersMove[] {
  if (forcedFromPos) {
    const piece = board[forcedFromPos.row]?.[forcedFromPos.col];
    if (!piece || piece.color !== player) return [];
    return getCaptureMovesForPiece(board, forcedFromPos.row, forcedFromPos.col);
  }

  const allCaptures: CheckersMove[] = [];
  const allSimple: CheckersMove[] = [];

  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      const piece = board[row][col];
      if (!piece || piece.color !== player) continue;

      const captures = getCaptureMovesForPiece(board, row, col);
      if (captures.length > 0) {
        allCaptures.push(...captures);
      } else if (allCaptures.length === 0) {
        allSimple.push(...getSimpleMovesForPiece(board, row, col));
      }
    }
  }

  return allCaptures.length > 0 ? allCaptures : allSimple;
}

export function hasAnyMandatoryCapture(
  board: BoardState,
  player: PlayerColor,
  forcedFromPos: Position | null = null,
): boolean {
  const moves = getValidMoves(board, player, forcedFromPos);
  return moves.length > 0 && moves[0].captured !== null;
}

export function findMatchingLegalMove(
  board: BoardState,
  player: PlayerColor,
  from: Position,
  to: Position,
  forcedFromPos: Position | null = null,
): CheckersMove | null {
  const legal = getValidMoves(board, player, forcedFromPos);
  return (
    legal.find(
      (m) =>
        m.from.row === from.row &&
        m.from.col === from.col &&
        m.to.row === to.row &&
        m.to.col === to.col,
    ) ?? null
  );
}

export function countPieces(board: BoardState): {
  white: number;
  black: number;
  whiteKings: number;
  blackKings: number;
} {
  let white = 0;
  let black = 0;
  let whiteKings = 0;
  let blackKings = 0;

  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      const p = board[row][col];
      if (!p) continue;
      if (p.color === 'white') {
        white++;
        if (p.isKing) whiteKings++;
      } else {
        black++;
        if (p.isKing) blackKings++;
      }
    }
  }

  return { white, black, whiteKings, blackKings };
}

export function applyStepMove(
  board: BoardState,
  move: CheckersMove,
  quietMovesCount: number,
  positionCounts?: Record<string, number>,
): StepOutcome {
  const nextBoard = cloneBoard(board);
  const movingPiece = nextBoard[move.from.row]?.[move.from.col];
  if (!movingPiece) {
    throw new Error('Illegal move: piece not found');
  }

  const wasKing = movingPiece.isKing;
  let capturedPiece: CheckersPiece | null = null;

  nextBoard[move.from.row][move.from.col] = null;

  if (move.captured) {
    capturedPiece = nextBoard[move.captured.row]?.[move.captured.col] ?? null;
    nextBoard[move.captured.row][move.captured.col] = null;
  }

  const reachesBackRank =
    (movingPiece.color === 'white' && move.to.row === 0) ||
    (movingPiece.color === 'black' && move.to.row === BOARD_SIZE - 1);

  const promoted = !wasKing && reachesBackRank;
  const updatedPiece: CheckersPiece = {
    ...movingPiece,
    isKing: wasKing || reachesBackRank,
  };

  nextBoard[move.to.row][move.to.col] = updatedPiece;

  // Multi-jump chaining continues unless the piece just promoted on the back rank
  let mustContinueFrom: Position | null = null;
  if (move.captured && !promoted) {
    const furtherCaptures = getCaptureMovesForPiece(
      nextBoard,
      move.to.row,
      move.to.col,
    );
    if (furtherCaptures.length > 0) {
      mustContinueFrom = { row: move.to.row, col: move.to.col };
    }
  }

  if (mustContinueFrom) {
    return {
      board: nextBoard,
      promoted,
      capturedPiece,
      mustContinueFrom,
      nextTurn: movingPiece.color,
      winner: null,
      winReason: null,
    };
  }

  const nextTurn = getOpponent(movingPiece.color);
  const opponentMoves = getValidMoves(nextBoard, nextTurn, null);
  const counts = countPieces(nextBoard);

  if (opponentMoves.length === 0) {
    const reason =
      (nextTurn === 'white' ? counts.white : counts.black) === 0
        ? 'Все шашки соперника сбиты'
        : 'У соперника не осталось допустимых ходов';

    return {
      board: nextBoard,
      promoted,
      capturedPiece,
      mustContinueFrom: null,
      nextTurn,
      winner: movingPiece.color,
      winReason: reason,
    };
  }

  if (positionCounts) {
    const posKey = serializeBoardPosition(nextBoard, nextTurn);
    const occurrences = (positionCounts[posKey] ?? 0) + 1;
    if (occurrences >= THREEFOLD_REPETITION_COUNT) {
      return {
        board: nextBoard,
        promoted,
        capturedPiece,
        mustContinueFrom: null,
        nextTurn,
        winner: 'draw',
        winReason: 'Троекратное повторение позиции',
      };
    }
  }

  const nextQuiet = move.captured || !wasKing ? 0 : quietMovesCount + 1;

  if (nextQuiet >= DRAW_QUIET_MOVE_LIMIT) {
    return {
      board: nextBoard,
      promoted,
      capturedPiece,
      mustContinueFrom: null,
      nextTurn,
      winner: 'draw',
      winReason: 'Ничья по правилу 40 ходов без взятий и ходов простыми шашками',
    };
  }

  return {
    board: nextBoard,
    promoted,
    capturedPiece,
    mustContinueFrom: null,
    nextTurn,
    winner: null,
    winReason: null,
  };
}
