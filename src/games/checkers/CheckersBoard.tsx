import { memo, useMemo } from 'react';
import {
  BOARD_SIZE,
  isPlayableSquare,
  type BoardState,
  type CheckersMove,
  type CheckersPiece,
  type Position,
} from '../../shared/checkersEngine';

interface CheckersBoardProps {
  board: BoardState;
  flipped: boolean;
  selectedPos: Position | null;
  lastMove: { from: Position; to: Position } | null;
  selectableSources: Set<string>;
  selectedTargets: Map<string, CheckersMove>;
  mandatoryCaptureActive: boolean;
  isInteractive: boolean;
  captureBurstPos: Position | null;
  promotedPieceId: string | null;
  onSquarePress: (row: number, col: number) => void;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

function samePos(a: Position | null, b: Position | null): boolean {
  return Boolean(a && b && a.row === b.row && a.col === b.col);
}

export const CheckersBoard = memo(function CheckersBoard({
  board,
  flipped,
  selectedPos,
  lastMove,
  selectableSources,
  selectedTargets,
  mandatoryCaptureActive,
  isInteractive,
  captureBurstPos,
  promotedPieceId,
  onSquarePress,
}: CheckersBoardProps) {
  const flatPieces = useMemo(() => {
    const items: Array<{ piece: CheckersPiece; row: number; col: number }> = [];
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        const piece = board[r][c];
        if (piece) items.push({ piece, row: r, col: c });
      }
    }
    items.sort((a, b) => a.piece.id.localeCompare(b.piece.id));
    return items;
  }, [board]);

  return (
    <div className="relative aspect-square w-full max-w-[min(92vw,52dvh,460px)] sm:max-w-[min(84vw,58dvh,510px)] rounded-2xl border border-white/10 bg-[#151722] p-2 shadow-2xl shadow-black/70">
      <div className="relative aspect-square w-full overflow-hidden rounded-xl ring-1 ring-white/10">
        {/* 64-square 8x8 Grid */}
        <div className="relative z-0 grid h-full w-full grid-cols-8 grid-rows-8">
          {Array.from({ length: BOARD_SIZE * BOARD_SIZE }).map((_, idx) => {
            const viewRow = Math.floor(idx / BOARD_SIZE);
            const viewCol = idx % BOARD_SIZE;
            const row = flipped ? 7 - viewRow : viewRow;
            const col = flipped ? 7 - viewCol : viewCol;
            const playable = isPlayableSquare(row, col);
            const isSelected = samePos(selectedPos, { row, col });
            const targetMove = selectedTargets.get(`${row},${col}`);
            const isLastMove =
              samePos(lastMove?.from ?? null, { row, col }) ||
              samePos(lastMove?.to ?? null, { row, col });
            const isCaptureBurst = samePos(captureBurstPos, { row, col });

            return (
              <button
                key={`${viewRow}-${viewCol}`}
                type="button"
                disabled={!playable}
                onClick={() => onSquarePress(row, col)}
                aria-label={`${FILES[col]}${8 - row}${
                  targetMove
                    ? targetMove.captured
                      ? ' — доступно взятие'
                      : ' — доступный ход'
                    : ''
                }`}
                className={`relative flex aspect-square w-full touch-manipulation items-center justify-center focus-visible:z-30 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-violet-400 ${
                  playable
                    ? 'bg-[#2a2d3d] active:bg-[#35394d]'
                    : 'bg-[#464a60]/55 cursor-default'
                }`}
              >
                {/* Edge coordinate labels */}
                {viewCol === 0 && (
                  <span className="pointer-events-none absolute top-0.5 left-1 font-mono-tabular text-[9px] font-semibold text-white/35">
                    {8 - row}
                  </span>
                )}
                {viewRow === 7 && (
                  <span className="pointer-events-none absolute right-1 bottom-0.5 font-mono-tabular text-[9px] font-semibold text-white/35">
                    {FILES[col]}
                  </span>
                )}

                {/* Highlight last move clearly for both players */}
                {isLastMove && (
                  <span
                    className="pointer-events-none absolute inset-0 bg-violet-500/30 ring-1 ring-inset ring-violet-400/55"
                    aria-hidden="true"
                  />
                )}

                {/* Highlight selected square */}
                {isSelected && (
                  <span
                    className="pointer-events-none absolute inset-0.5 rounded-md bg-violet-400/20 ring-2 ring-violet-300"
                    aria-hidden="true"
                  />
                )}

                {/* Capture burst animation */}
                {isCaptureBurst && (
                  <span
                    className="pointer-events-none animate-capture-burst absolute z-20 h-[85%] w-[85%] rounded-full border-2 border-red-400 bg-red-500/40"
                    aria-hidden="true"
                  />
                )}

                {/* Valid non-capture move destination */}
                {targetMove && !targetMove.captured && (
                  <span
                    className="pointer-events-none relative z-10 h-3.5 w-3.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)] ring-2 ring-white/80 sm:h-4 sm:w-4"
                    aria-hidden="true"
                  />
                )}

                {/* Valid capture landing square */}
                {targetMove && targetMove.captured && (
                  <span
                    className="pointer-events-none relative z-10 flex h-7 w-7 items-center justify-center rounded-full bg-red-500/30 shadow-[0_0_14px_rgba(239,68,68,0.85)] ring-2 ring-red-400 sm:h-8 sm:w-8"
                    aria-hidden="true"
                  >
                    <span className="h-2.5 w-2.5 rounded-full bg-red-400" />
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Pieces Layer */}
        <div className="pointer-events-none absolute inset-0 z-10">
          {flatPieces.map(({ piece, row, col }) => {
            const isSelected = samePos(selectedPos, { row, col });
            const isWhite = piece.color === 'white';
            const mustCaptureThisPiece =
              isInteractive &&
              mandatoryCaptureActive &&
              selectableSources.has(`${row},${col}`);
            const justPromoted = piece.id === promotedPieceId;
            const displayRow = flipped ? 7 - row : row;
            const displayCol = flipped ? 7 - col : col;

            return (
              <div
                key={piece.id}
                className="absolute top-0 left-0 flex items-center justify-center transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]"
                style={{
                  width: '12.5%',
                  height: '12.5%',
                  transform: `translate3d(${displayCol * 100}%, ${displayRow * 100}%, 0)`,
                  zIndex: isSelected ? 20 : 10,
                }}
              >
                {/* Glowing RED alert ring around pieces that MUST capture */}
                {mustCaptureThisPiece && (
                  <span
                    className="pointer-events-none animate-mandatory-red absolute rounded-full border-2 border-red-500"
                    style={{
                      width: '88%',
                      height: '88%',
                      zIndex: 15,
                      boxShadow:
                        '0 0 14px rgba(239, 68, 68, 0.9), inset 0 0 8px rgba(239, 68, 68, 0.5)',
                    }}
                    aria-hidden="true"
                  />
                )}

                {/* Special golden shockwave when promoted to KING */}
                {justPromoted && (
                  <span
                    className="pointer-events-none animate-king-flare absolute rounded-full border-2 border-amber-400"
                    style={{
                      width: '92%',
                      height: '92%',
                      zIndex: 25,
                      boxShadow: '0 0 18px rgba(251, 191, 36, 0.9)',
                    }}
                    aria-hidden="true"
                  />
                )}

                <div
                  className={`relative flex items-center justify-center rounded-full transition-transform duration-150 ${
                    isSelected ? 'scale-110 -translate-y-0.5' : 'scale-100'
                  }`}
                  style={{
                    width: '76%',
                    height: '76%',
                    zIndex: isSelected ? 20 : 10,
                    background: isWhite
                      ? 'radial-gradient(circle at 32% 28%, #ffffff 0%, #e2e8f0 58%, #94a3b8 100%)'
                      : 'radial-gradient(circle at 32% 28%, #475569 0%, #1e293b 52%, #090d16 100%)',
                    border: isWhite
                      ? '2px solid #cbd5e1'
                      : '2px solid #64748b',
                    boxShadow: isSelected
                      ? '0 8px 18px rgba(0,0,0,0.65), 0 0 0 2.5px rgba(167,139,250,0.95)'
                      : isWhite
                        ? '0 4px 8px rgba(0,0,0,0.55), inset 0 1px 2px rgba(255,255,255,0.95)'
                        : '0 4px 8px rgba(0,0,0,0.7), inset 0 1px 2px rgba(255,255,255,0.2)',
                  }}
                >
                  {/* Carved concentric groove */}
                  <span
                    className="pointer-events-none absolute rounded-full"
                    style={{
                      inset: '16%',
                      border: isWhite
                        ? '1.5px solid rgba(71,85,105,0.28)'
                        : '1.5px solid rgba(255,255,255,0.18)',
                    }}
                    aria-hidden="true"
                  />

                  {/* Gold Crown emblem for Kings */}
                  {piece.isKing && (
                    <svg
                      viewBox="0 0 24 24"
                      className={`relative z-10 ${
                        justPromoted ? 'animate-king-crown' : ''
                      }`}
                      style={{
                        width: '54%',
                        height: '54%',
                        filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.6))',
                      }}
                      aria-label="Дамка"
                    >
                      <path
                        d="M3 18h18v2H3v-2Zm0-2L1.5 7l5.2 4.2L12 4.5l5.3 6.7L22.5 7 21 16H3Z"
                        fill="#fbbf24"
                        stroke={isWhite ? '#78350f' : '#fef3c7'}
                        strokeWidth="1.25"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
});
