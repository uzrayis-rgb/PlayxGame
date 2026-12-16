import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  Clock,
  Copy,
  Flag,
  Handshake,
  History,
  Loader2,
  RotateCcw,
  Share2,
  ShieldAlert,
  Trophy,
  User as UserIcon,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import {
  applyStepMove,
  countPieces,
  createInitialBoard,
  formatMoveNotation,
  getOpponent,
  getValidMoves,
  hasAnyMandatoryCapture,
  isPlayableSquare,
  serializeBoardPosition,
  type BoardState,
  type CheckersMove,
  type MoveHistoryEntry,
  type PlayerColor,
  type Position,
} from '../../shared/checkersEngine';
import type {
  CheckersDifficulty,
  MatchRecord,
  OnlineCheckersRoomState,
  UserProfile,
} from '../../shared/types';
import { CheckersBoard } from './CheckersBoard';
import {
  resolveAbsoluteTableInviteUrl,
  shareTelegramTableInvite,
  triggerHaptic,
  useTelegramBackButton,
} from '../../services/telegram';
import { playGameSound } from '../../services/sound';

export type LocalArenaConfig =
  | { kind: 'online' }
  | { kind: 'bot'; difficulty: CheckersDifficulty }
  | { kind: 'local' };

interface CheckersModuleProps {
  arenaConfig: LocalArenaConfig;
  profile: UserProfile | null;
  token: string | null;
  activeRoom: OnlineCheckersRoomState | null;
  wsConnected: boolean;
  roomError: string | null;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onSendOnlineMove: (
    roomId: string,
    from: Position,
    to: Position,
    expectedMoveCount?: number,
  ) => void;
  onResignOnline: (roomId: string) => void;
  onOfferDrawOnline: (roomId: string) => void;
  onRespondDrawOnline: (roomId: string, accept: boolean) => void;
  onOfferRematchOnline: (roomId: string) => void;
  onLeaveOnlineRoom: (roomId: string) => void;
  onProfileSyncFromBot: (
    profile: UserProfile | undefined,
    history: MatchRecord[] | undefined,
  ) => void;
  onExitToHome: () => void;
}

type ConfirmModalAction = 'exit' | 'resign' | 'restart' | null;

function formatClockMs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function samePos(a: Position | null, b: Position | null): boolean {
  return Boolean(a && b && a.row === b.row && a.col === b.col);
}

function formatMovesCount(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} ход`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${n} хода`;
  }
  return `${n} ходов`;
}

function OnlineMatchClock({
  baseMs,
  turnStartedAt,
  isRunning,
}: {
  baseMs: number;
  turnStartedAt: number | null;
  isRunning: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!isRunning || !turnStartedAt) return;
    setNow(Date.now());
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 500);
    return () => window.clearInterval(id);
  }, [isRunning, turnStartedAt, baseMs]);

  const remainingMs =
    isRunning && turnStartedAt
      ? Math.max(0, baseMs - Math.max(0, now - turnStartedAt))
      : baseMs;

  return (
    <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0b0c11] px-2.5 py-1.5">
      <Clock className="h-3.5 w-3.5 text-violet-400" />
      <span className="font-mono-tabular text-sm font-bold text-white">
        {formatClockMs(remainingMs)}
      </span>
    </div>
  );
}

function LocalElapsedClock({
  paused,
  resetKey,
}: {
  paused: boolean;
  resetKey: number;
}) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    setElapsedSec(0);
  }, [resetKey]);

  useEffect(() => {
    if (paused) return;
    const id = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [paused, resetKey]);

  return (
    <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0b0c11] px-2.5 py-1.5">
      <Clock className="h-3.5 w-3.5 text-violet-400" />
      <span className="font-mono-tabular text-sm font-bold text-white">
        {formatClockMs(elapsedSec * 1000)}
      </span>
    </div>
  );
}

export function CheckersModule({
  arenaConfig,
  profile,
  token,
  activeRoom,
  wsConnected,
  roomError,
  soundEnabled,
  onToggleSound,
  onSendOnlineMove,
  onResignOnline,
  onOfferDrawOnline,
  onRespondDrawOnline,
  onOfferRematchOnline,
  onLeaveOnlineRoom,
  onProfileSyncFromBot,
  onExitToHome,
}: CheckersModuleProps) {
  const isOnline = arenaConfig.kind === 'online';
  const isBot = arenaConfig.kind === 'bot';
  const isLocal = arenaConfig.kind === 'local';

  // Local / Bot State
  const [localBoard, setLocalBoard] = useState<BoardState>(() => createInitialBoard());
  const [localTurn, setLocalTurn] = useState<PlayerColor>('white');
  const [localMustContinue, setLocalMustContinue] = useState<Position | null>(null);
  const [localLastMove, setLocalLastMove] = useState<{ from: Position; to: Position } | null>(null);
  const [localMoveCount, setLocalMoveCount] = useState(0);
  const [localQuietCount, setLocalQuietCount] = useState(0);
  const [localCapWhite, setLocalCapWhite] = useState(0);
  const [localCapBlack, setLocalCapBlack] = useState(0);
  const [localKings, setLocalKings] = useState(0);
  const [localHistory, setLocalHistory] = useState<MoveHistoryEntry[]>([]);
  const [localSummary, setLocalSummary] = useState<{
    winner: PlayerColor | 'draw';
    reason: string;
  } | null>(null);
  const [botSessionId, setBotSessionId] = useState<string | null>(null);
  const [botError, setBotError] = useState<string | null>(null);
  const [isAiAnimating, setIsAiAnimating] = useState(false);
  const [localResetKey, setLocalResetKey] = useState(0);

  // Shared UI & FX State
  const [selectedPos, setSelectedPos] = useState<Position | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmModalAction>(null);
  const [captureBurstPos, setCaptureBurstPos] = useState<Position | null>(null);
  const [promotedPieceId, setPromotedPieceId] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedInviteUrl, setCopiedInviteUrl] = useState(false);
  const [historyOpenMobile, setHistoryOpenMobile] = useState(false);

  const localPositionsRef = useRef<Record<string, number>>({
    [serializeBoardPosition(createInitialBoard(), 'white')]: 1,
  });
  const prevOnlineMoveRef = useRef<number>(activeRoom?.moveCount ?? 0);
  const prevOnlineBoardRef = useRef<BoardState | null>(activeRoom?.board ?? null);
  const prevRoomWinnerRef = useRef<string | null>(activeRoom?.winner ?? null);
  const aiTimersRef = useRef<number[]>([]);
  const fxTimersRef = useRef<number[]>([]);
  const tokenRef = useRef<string | null>(token);
  tokenRef.current = token;
  const botSessionIdRef = useRef<string | null>(null);
  const botStartPromiseRef = useRef<Promise<string | null> | null>(null);
  const botMoveInFlightRef = useRef(false);
  const matchEpochRef = useRef(1);
  const pendingOnlineMoveRef = useRef<{
    moveCount: number;
    expiresAt: number;
  } | null>(null);

  const triggerCaptureEffect = useCallback((pos: Position | null) => {
    if (!pos) return;
    setCaptureBurstPos(pos);
    const id = window.setTimeout(() => {
      setCaptureBurstPos((curr) => (samePos(curr, pos) ? null : curr));
    }, 420);
    fxTimersRef.current.push(id);
  }, []);

  const triggerKingEffect = useCallback((pieceId: string | undefined) => {
    if (!pieceId) return;
    setPromotedPieceId(pieceId);
    const id = window.setTimeout(() => {
      setPromotedPieceId((curr) => (curr === pieceId ? null : curr));
    }, 750);
    fxTimersRef.current.push(id);
  }, []);

  useEffect(() => {
    return () => {
      matchEpochRef.current += 1;
      aiTimersRef.current.forEach((id) => window.clearTimeout(id));
      fxTimersRef.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  // Clear online move lock whenever authoritative room state or error arrives
  useEffect(() => {
    pendingOnlineMoveRef.current = null;
  }, [activeRoom, roomError]);

  // Start server-verified Bot session when entering Bot mode
  const startBotSession = useCallback(async (): Promise<string | null> => {
    const activeToken = tokenRef.current;
    if (!isBot || !activeToken) return null;
    if (botStartPromiseRef.current) {
      return botStartPromiseRef.current;
    }

    const difficulty =
      arenaConfig.kind === 'bot' ? arenaConfig.difficulty : 'medium';

    const promise = (async () => {
      try {
        const res = await fetch('/api/bot/start', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${activeToken}`,
          },
          body: JSON.stringify({ difficulty }),
        });
        if (res.ok) {
          const data = await res.json();
          botSessionIdRef.current = data.sessionId;
          setBotSessionId(data.sessionId);
          setBotError(null);
          return data.sessionId as string;
        }
      } catch {
        // Network error handled safely on move retry
      } finally {
        botStartPromiseRef.current = null;
      }
      return null;
    })();

    botStartPromiseRef.current = promise;
    return promise;
  }, [arenaConfig, isBot]);

  useEffect(() => {
    if (isBot && !botSessionIdRef.current) {
      startBotSession();
    }
  }, [isBot, startBotSession]);

  // Trigger audio, haptics, and animations on incoming online room updates
  useEffect(() => {
    if (!isOnline || !activeRoom) return;

    const myColorForRoom: PlayerColor =
      activeRoom.blackPlayer?.playerId === profile?.playerId
        ? 'black'
        : 'white';

    if (activeRoom.moveCount > prevOnlineMoveRef.current) {
      const latest = activeRoom.moveHistory[activeRoom.moveHistory.length - 1];
      if (
        activeRoom.status === 'playing' &&
        activeRoom.currentTurn === myColorForRoom &&
        activeRoom.mustContinueFrom
      ) {
        setSelectedPos(activeRoom.mustContinueFrom);
      } else {
        setSelectedPos(null);
      }

      if (latest?.captured) {
        triggerCaptureEffect(latest.captured);
      }
      if (latest?.promoted) {
        const piece = activeRoom.board[latest.to.row]?.[latest.to.col];
        triggerKingEffect(piece?.id);
        triggerHaptic('king');
        playGameSound('king');
      } else if (latest?.captured) {
        triggerHaptic('capture');
        playGameSound('capture');
      } else {
        triggerHaptic('move');
        playGameSound('move');
      }
    }

    if (activeRoom.moveCount === 0 && prevOnlineMoveRef.current > 0) {
      // Rematch started
      setSelectedPos(null);
      prevRoomWinnerRef.current = null;
      triggerHaptic('move');
      playGameSound('select');
    }

    prevOnlineMoveRef.current = activeRoom.moveCount;
    prevOnlineBoardRef.current = activeRoom.board;

    if (activeRoom.winner && prevRoomWinnerRef.current !== activeRoom.winner) {
      prevRoomWinnerRef.current = activeRoom.winner;
      if (activeRoom.winner === 'draw') {
        triggerHaptic('draw');
        playGameSound('draw');
      } else if (activeRoom.winner === myColorForRoom) {
        triggerHaptic('victory');
        playGameSound('win');
      } else {
        triggerHaptic('defeat');
        playGameSound('lose');
      }
    }
  }, [
    isOnline,
    activeRoom,
    profile?.playerId,
    triggerCaptureEffect,
    triggerKingEffect,
  ]);

  const myOnlineColor: PlayerColor = useMemo(() => {
    if (!isOnline || !activeRoom || !profile) return 'white';
    return activeRoom.blackPlayer?.playerId === profile.playerId
      ? 'black'
      : 'white';
  }, [isOnline, activeRoom, profile]);

  const board = isOnline && activeRoom ? activeRoom.board : localBoard;
  const turn = isOnline && activeRoom ? activeRoom.currentTurn : localTurn;
  const mustContinueFrom =
    isOnline && activeRoom ? activeRoom.mustContinueFrom : localMustContinue;
  const lastMove =
    isOnline && activeRoom ? activeRoom.lastMove : localLastMove;
  const moveHistory =
    isOnline && activeRoom ? activeRoom.moveHistory : localHistory;
  const moveCount =
    isOnline && activeRoom ? activeRoom.moveCount : localMoveCount;
  const capturedByWhite =
    isOnline && activeRoom ? activeRoom.capturedByWhite : localCapWhite;
  const capturedByBlack =
    isOnline && activeRoom ? activeRoom.capturedByBlack : localCapBlack;
  const isBoardFlipped = isOnline && myOnlineColor === 'black';

  // Always keep forced multi-jump piece selected in online mode (including after reconnect)
  useEffect(() => {
    if (
      isOnline &&
      activeRoom?.status === 'playing' &&
      activeRoom.currentTurn === myOnlineColor &&
      activeRoom.mustContinueFrom
    ) {
      setSelectedPos(activeRoom.mustContinueFrom);
    }
  }, [
    isOnline,
    activeRoom?.status,
    activeRoom?.currentTurn,
    activeRoom?.mustContinueFrom,
    myOnlineColor,
  ]);

  const summary = useMemo(() => {
    if (isOnline && activeRoom?.status === 'finished' && activeRoom.winner) {
      return {
        winner: activeRoom.winner,
        reason: activeRoom.winReason || 'Партия завершена',
      };
    }
    return localSummary;
  }, [isOnline, activeRoom, localSummary]);

  const isHumanTurn =
    !summary &&
    !isAiAnimating &&
    (isLocal ||
      (isBot && turn === 'white') ||
      (isOnline &&
        activeRoom?.status === 'playing' &&
        turn === myOnlineColor));

  const legalMoves = useMemo(() => {
    if (summary) return [];
    if (isOnline && activeRoom?.status !== 'playing') return [];
    return getValidMoves(board, turn, mustContinueFrom);
  }, [board, turn, mustContinueFrom, summary, isOnline, activeRoom?.status]);

  const mandatoryCaptureActive = useMemo(() => {
    if (summary) return false;
    if (isOnline && activeRoom?.status !== 'playing') return false;
    return hasAnyMandatoryCapture(board, turn, mustContinueFrom);
  }, [board, turn, mustContinueFrom, summary, isOnline, activeRoom?.status]);

  const selectableSources = useMemo(() => {
    const set = new Set<string>();
    for (const m of legalMoves) {
      set.add(`${m.from.row},${m.from.col}`);
    }
    return set;
  }, [legalMoves]);

  const selectedTargets = useMemo(() => {
    if (!selectedPos) return new Map<string, CheckersMove>();
    const map = new Map<string, CheckersMove>();
    for (const m of legalMoves) {
      if (samePos(m.from, selectedPos)) {
        map.set(`${m.to.row},${m.to.col}`, m);
      }
    }
    return map;
  }, [legalMoves, selectedPos]);

  const resetLocalOrBotMatch = useCallback(() => {
    matchEpochRef.current += 1;
    botMoveInFlightRef.current = false;
    botStartPromiseRef.current = null;
    botSessionIdRef.current = null;
    aiTimersRef.current.forEach((id) => window.clearTimeout(id));
    aiTimersRef.current = [];
    const initial = createInitialBoard();
    localPositionsRef.current = {
      [serializeBoardPosition(initial, 'white')]: 1,
    };
    setLocalBoard(initial);
    setLocalTurn('white');
    setLocalMustContinue(null);
    setLocalLastMove(null);
    setLocalMoveCount(0);
    setLocalQuietCount(0);
    setLocalCapWhite(0);
    setLocalCapBlack(0);
    setLocalKings(0);
    setLocalHistory([]);
    setLocalSummary(null);
    setBotError(null);
    setSelectedPos(null);
    setIsAiAnimating(false);
    setLocalResetKey((k) => k + 1);
    setConfirmAction(null);
    if (isBot) startBotSession();
    triggerHaptic('move');
  }, [isBot, startBotSession]);

  const handleBotMove = useCallback(
    async (move: CheckersMove) => {
      if (botMoveInFlightRef.current) return;
      botMoveInFlightRef.current = true;
      setBotError(null);

      const moveEpoch = matchEpochRef.current;
      const snapshot = {
        board: localBoard,
        turn: localTurn,
        mustContinue: localMustContinue,
        lastMove: localLastMove,
        moveCount: localMoveCount,
        quietCount: localQuietCount,
        capWhite: localCapWhite,
        capBlack: localCapBlack,
        kings: localKings,
        history: localHistory,
        positions: { ...localPositionsRef.current },
      };

      const rollbackToSnapshot = (message: string) => {
        if (matchEpochRef.current !== moveEpoch) return;
        aiTimersRef.current.forEach((id) => window.clearTimeout(id));
        aiTimersRef.current = [];
        localPositionsRef.current = snapshot.positions;
        setLocalBoard(snapshot.board);
        setLocalTurn(snapshot.turn);
        setLocalMustContinue(snapshot.mustContinue);
        setLocalLastMove(snapshot.lastMove);
        setLocalMoveCount(snapshot.moveCount);
        setLocalQuietCount(snapshot.quietCount);
        setLocalCapWhite(snapshot.capWhite);
        setLocalCapBlack(snapshot.capBlack);
        setLocalKings(snapshot.kings);
        setLocalHistory(snapshot.history);
        setSelectedPos(move.from);
        setIsAiAnimating(false);
        setBotError(message);
        botMoveInFlightRef.current = false;
      };

      let outcome: ReturnType<typeof applyStepMove>;
      try {
        outcome = applyStepMove(
          localBoard,
          move,
          localQuietCount,
          localPositionsRef.current,
        );
      } catch {
        botMoveInFlightRef.current = false;
        return;
      }

      const wasKing =
        localBoard[move.from.row]?.[move.from.col]?.isKing ?? false;
      const nextCount = localMoveCount + 1;
      const nextQuiet = move.captured || !wasKing ? 0 : localQuietCount + 1;
      const promotedPiece = outcome.board[move.to.row]?.[move.to.col];

      setLocalBoard(outcome.board);
      setLocalLastMove({ from: move.from, to: move.to });
      setLocalMoveCount(nextCount);
      setLocalQuietCount(nextQuiet);
      setLocalHistory((prev) => [
        ...prev,
        {
          ply: nextCount,
          color: 'white',
          from: move.from,
          to: move.to,
          captured: move.captured,
          promoted: outcome.promoted,
          notation: formatMoveNotation(move, outcome.promoted),
          timestamp: Date.now(),
        },
      ]);

      if (outcome.capturedPiece) {
        setLocalCapWhite((c) => c + 1);
        triggerCaptureEffect(move.captured);
      }
      if (outcome.promoted) {
        setLocalKings((k) => k + 1);
        triggerKingEffect(promotedPiece?.id);
        triggerHaptic('king');
        playGameSound('king');
      } else if (outcome.capturedPiece) {
        triggerHaptic('capture');
        playGameSound('capture');
      } else {
        triggerHaptic('move');
        playGameSound('move');
      }

      if (outcome.mustContinueFrom) {
        setLocalMustContinue(outcome.mustContinueFrom);
        setSelectedPos(outcome.mustContinueFrom);
        setLocalTurn('white');
      } else {
        const key = serializeBoardPosition(outcome.board, outcome.nextTurn);
        localPositionsRef.current[key] =
          (localPositionsRef.current[key] ?? 0) + 1;
        setLocalMustContinue(null);
        setSelectedPos(null);
        setLocalTurn(outcome.nextTurn);
        setIsAiAnimating(true);
      }

      try {
        if (!tokenRef.current) {
          rollbackToSnapshot('Сессия истекла. Пожалуйста, перезапустите PLAYX GAME.');
          return;
        }

        let activeSessionId = botSessionIdRef.current || botSessionId;
        if (!activeSessionId) {
          activeSessionId = await startBotSession();
        }
        if (matchEpochRef.current !== moveEpoch) {
          botMoveInFlightRef.current = false;
          return;
        }
        if (!activeSessionId) {
          rollbackToSnapshot('Подключение к игровому серверу. Нажмите на клетку ещё раз.');
          return;
        }

        const res = await fetch('/api/bot/move', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenRef.current}`,
          },
          body: JSON.stringify({
            sessionId: activeSessionId,
            from: move.from,
            to: move.to,
          }),
        });

        if (matchEpochRef.current !== moveEpoch) {
          botMoveInFlightRef.current = false;
          return;
        }

        if (!res.ok) {
          let errMsg = 'Ход отклонён — попробуйте ещё раз.';
          try {
            const errBody = await res.json();
            if (typeof errBody?.error === 'string') errMsg = errBody.error;
          } catch {
            // Ignore
          }
          rollbackToSnapshot(errMsg);
          return;
        }

        const data = await res.json();
        if (matchEpochRef.current !== moveEpoch) {
          botMoveInFlightRef.current = false;
          return;
        }

        const steps = (data.aiSteps ?? []) as Array<{
          from: Position;
          to: Position;
          captured: Position | null;
          promoted: boolean;
        }>;

        const syncAuthoritativeServerState = () => {
          if (matchEpochRef.current !== moveEpoch) return;
          if (data.board) setLocalBoard(data.board);
          if (data.currentTurn) setLocalTurn(data.currentTurn);
          setLocalMustContinue(data.mustContinueFrom ?? null);
          if (typeof data.moveCount === 'number') setLocalMoveCount(data.moveCount);
          if (typeof data.capturedByWhite === 'number') {
            setLocalCapWhite(data.capturedByWhite);
          }
          if (typeof data.capturedByBlack === 'number') {
            setLocalCapBlack(data.capturedByBlack);
          }
          if (typeof data.kingsPromoted === 'number') {
            setLocalKings(data.kingsPromoted);
          }
          if (Array.isArray(data.moveHistory)) {
            setLocalHistory(data.moveHistory);
            const last = data.moveHistory[data.moveHistory.length - 1];
            if (last) {
              setLocalLastMove({ from: last.from, to: last.to });
            }
          }
          if (data.mustContinueFrom) {
            setSelectedPos(data.mustContinueFrom);
          }
          setIsAiAnimating(false);
          botMoveInFlightRef.current = false;

          if (data.finished && data.winner) {
            setLocalSummary({
              winner: data.winner,
              reason: data.winReason || 'Партия завершена',
            });
            onProfileSyncFromBot(data.profile, data.history);
            if (data.winner === 'white') {
              triggerHaptic('victory');
              playGameSound('win');
            } else if (data.winner === 'draw') {
              triggerHaptic('draw');
              playGameSound('draw');
            } else {
              triggerHaptic('defeat');
              playGameSound('lose');
            }
          }
        };

        if (steps.length === 0) {
          syncAuthoritativeServerState();
          return;
        }

        let workingBoard = outcome.board;
        let workingQuiet = nextQuiet;
        let workingMoves = nextCount;
        let finalized = false;

        const finishAiSequence = () => {
          if (finalized) return;
          finalized = true;
          aiTimersRef.current.forEach((id) => window.clearTimeout(id));
          aiTimersRef.current = [];
          syncAuthoritativeServerState();
        };

        steps.forEach((step, idx) => {
          const timerId = window.setTimeout(() => {
            if (matchEpochRef.current !== moveEpoch || finalized) return;
            try {
              const stepWasKing =
                workingBoard[step.from.row]?.[step.from.col]?.isKing ?? false;
              const aiRes = applyStepMove(
                workingBoard,
                {
                  from: step.from,
                  to: step.to,
                  captured: step.captured,
                },
                workingQuiet,
                localPositionsRef.current,
              );
              workingBoard = aiRes.board;
              workingQuiet = step.captured || !stepWasKing ? 0 : workingQuiet + 1;
              workingMoves += 1;
              const aiPiece = aiRes.board[step.to.row]?.[step.to.col];

              setLocalBoard(aiRes.board);
              setLocalLastMove({ from: step.from, to: step.to });
              setLocalMoveCount(workingMoves);
              setLocalQuietCount(workingQuiet);
              setLocalTurn(aiRes.nextTurn);
              setLocalHistory((prev) => [
                ...prev,
                {
                  ply: workingMoves,
                  color: 'black',
                  from: step.from,
                  to: step.to,
                  captured: step.captured,
                  promoted: step.promoted,
                  notation: formatMoveNotation(
                    { from: step.from, to: step.to, captured: step.captured },
                    step.promoted,
                  ),
                  timestamp: Date.now(),
                },
              ]);

              if (!aiRes.mustContinueFrom) {
                const posKey = serializeBoardPosition(aiRes.board, aiRes.nextTurn);
                localPositionsRef.current[posKey] =
                  (localPositionsRef.current[posKey] ?? 0) + 1;
              }

              if (step.captured) {
                setLocalCapBlack((c) => c + 1);
                triggerCaptureEffect(step.captured);
              }
              if (step.promoted) {
                setLocalKings((k) => k + 1);
                triggerKingEffect(aiPiece?.id);
                triggerHaptic('king');
                playGameSound('king');
              } else if (step.captured) {
                triggerHaptic('capture');
                playGameSound('capture');
              } else {
                triggerHaptic('move');
                playGameSound('move');
              }
            } catch {
              // Ensure animation finishes even if intermediate step visualization differs
              finishAiSequence();
              return;
            }

            if (idx === steps.length - 1) {
              finishAiSequence();
            }
          }, (idx + 1) * 340);

          aiTimersRef.current.push(timerId);
        });

        // Watchdog timer guarantees AI animation can never permanently lock input
        const watchdogId = window.setTimeout(() => {
          finishAiSequence();
        }, (steps.length + 1) * 340 + 1200);
        aiTimersRef.current.push(watchdogId);
      } catch {
        rollbackToSnapshot('Ошибка сети — пожалуйста, повторите ход.');
      }
    },
    [
      botSessionId,
      localBoard,
      localCapBlack,
      localCapWhite,
      localHistory,
      localKings,
      localLastMove,
      localMoveCount,
      localMustContinue,
      localQuietCount,
      localTurn,
      onProfileSyncFromBot,
      startBotSession,
      token,
      triggerCaptureEffect,
      triggerKingEffect,
    ],
  );

  const handleLocalPvpMove = useCallback(
    (move: CheckersMove) => {
      const wasKing = localBoard[move.from.row]?.[move.from.col]?.isKing ?? false;
      const outcome = applyStepMove(
        localBoard,
        move,
        localQuietCount,
        localPositionsRef.current,
      );
      const nextCount = localMoveCount + 1;
      const promotedPiece = outcome.board[move.to.row]?.[move.to.col];

      setLocalBoard(outcome.board);
      setLocalLastMove({ from: move.from, to: move.to });
      setLocalMoveCount(nextCount);
      setLocalQuietCount(move.captured || !wasKing ? 0 : localQuietCount + 1);
      setLocalHistory((prev) => [
        ...prev,
        {
          ply: nextCount,
          color: localTurn,
          from: move.from,
          to: move.to,
          captured: move.captured,
          promoted: outcome.promoted,
          notation: formatMoveNotation(move, outcome.promoted),
          timestamp: Date.now(),
        },
      ]);

      if (outcome.capturedPiece) {
        if (localTurn === 'white') setLocalCapWhite((c) => c + 1);
        else setLocalCapBlack((c) => c + 1);
        triggerCaptureEffect(move.captured);
      }

      if (outcome.promoted) {
        setLocalKings((k) => k + 1);
        triggerKingEffect(promotedPiece?.id);
        triggerHaptic('king');
        playGameSound('king');
      } else if (outcome.capturedPiece) {
        triggerHaptic('capture');
        playGameSound('capture');
      } else {
        triggerHaptic('move');
        playGameSound('move');
      }

      if (outcome.mustContinueFrom) {
        setLocalMustContinue(outcome.mustContinueFrom);
        setSelectedPos(outcome.mustContinueFrom);
      } else {
        const key = serializeBoardPosition(outcome.board, outcome.nextTurn);
        localPositionsRef.current[key] =
          (localPositionsRef.current[key] ?? 0) + 1;
        setLocalMustContinue(null);
        setSelectedPos(null);
        setLocalTurn(outcome.nextTurn);
      }

      if (outcome.winner && outcome.winReason) {
        setLocalSummary({ winner: outcome.winner, reason: outcome.winReason });
        triggerHaptic(outcome.winner === 'draw' ? 'draw' : 'victory');
        playGameSound(outcome.winner === 'draw' ? 'draw' : 'win');
      }
    },
    [
      localBoard,
      localMoveCount,
      localQuietCount,
      localTurn,
      triggerCaptureEffect,
      triggerKingEffect,
    ],
  );

  const handleSquarePress = useCallback(
    (row: number, col: number) => {
      if (!isHumanTurn || summary) return;
      if (!isPlayableSquare(row, col)) return;

      const targetMove = selectedTargets.get(`${row},${col}`);
      if (targetMove) {
        if (isOnline && activeRoom) {
          const pending = pendingOnlineMoveRef.current;
          if (
            pending &&
            pending.moveCount === activeRoom.moveCount &&
            Date.now() < pending.expiresAt
          ) {
            return;
          }
          pendingOnlineMoveRef.current = {
            moveCount: activeRoom.moveCount,
            expiresAt: Date.now() + 2500,
          };
          onSendOnlineMove(
            activeRoom.roomId,
            targetMove.from,
            targetMove.to,
            activeRoom.moveCount,
          );
          setSelectedPos(null);
        } else if (isBot) {
          handleBotMove(targetMove);
        } else {
          handleLocalPvpMove(targetMove);
        }
        return;
      }

      if (mustContinueFrom) {
        if (!samePos(selectedPos, mustContinueFrom)) {
          setSelectedPos(mustContinueFrom);
          triggerHaptic('selection');
        } else {
          triggerHaptic('tap');
        }
        return;
      }

      const clickedPiece = board[row][col];
      const allowedColor = isOnline ? myOnlineColor : turn;
      if (clickedPiece && clickedPiece.color === allowedColor && turn === allowedColor) {
        if (selectableSources.has(`${row},${col}`)) {
          if (samePos(selectedPos, { row, col })) {
            setSelectedPos(null);
          } else {
            setSelectedPos({ row, col });
            triggerHaptic('selection');
            playGameSound('select');
          }
        } else {
          triggerHaptic('tap');
        }
        return;
      }

      if (selectedPos) setSelectedPos(null);
    },
    [
      activeRoom,
      board,
      handleBotMove,
      handleLocalPvpMove,
      isBot,
      isHumanTurn,
      isOnline,
      mustContinueFrom,
      myOnlineColor,
      onSendOnlineMove,
      selectableSources,
      selectedPos,
      selectedTargets,
      summary,
      turn,
    ],
  );

  const requestExit = useCallback(() => {
    if (isOnline && activeRoom?.status === 'waiting') {
      onLeaveOnlineRoom(activeRoom.roomId);
      onExitToHome();
      return;
    }
    if (summary || moveCount === 0) {
      if (isOnline && activeRoom) {
        onLeaveOnlineRoom(activeRoom.roomId);
      }
      onExitToHome();
      return;
    }
    triggerHaptic('tap');
    setConfirmAction('exit');
  }, [
    isOnline,
    activeRoom,
    onLeaveOnlineRoom,
    onExitToHome,
    summary,
    moveCount,
  ]);

  useTelegramBackButton(true, requestExit);

  const isWaitingForFriend = Boolean(isOnline && activeRoom?.status === 'waiting');

  const counts = countPieces(board);
  const topColor: PlayerColor = isBoardFlipped ? 'white' : 'black';
  const bottomColor: PlayerColor = isBoardFlipped ? 'black' : 'white';

  const topPlayer = isOnline && activeRoom
    ? topColor === 'white'
      ? activeRoom.whitePlayer
      : activeRoom.blackPlayer
    : null;
  const bottomPlayer = isOnline && activeRoom
    ? bottomColor === 'white'
      ? activeRoom.whitePlayer
      : activeRoom.blackPlayer
    : null;

  const topName = isOnline
    ? isWaitingForFriend && !topPlayer
      ? 'Ожидание друга...'
      : topPlayer?.displayName || 'Соперник'
    : isBot
      ? `Бот PLAYX (${arenaConfig.kind === 'bot' && arenaConfig.difficulty === 'easy' ? 'Обычный' : 'Мастер'})`
      : 'Игрок 2';
  const bottomName = isOnline
    ? bottomPlayer?.displayName || profile?.displayName || 'Вы'
    : isBot
      ? profile?.displayName || 'Вы'
      : 'Игрок 1';

  const tableShareUrl =
    isOnline && activeRoom
      ? resolveAbsoluteTableInviteUrl(
          activeRoom.inviteUrl,
          activeRoom.inviteToken,
        )
      : '';

  const handleCopyInviteLink = async () => {
    if (!tableShareUrl) return;
    triggerHaptic('selection');
    try {
      await navigator.clipboard.writeText(tableShareUrl);
      setCopiedInviteUrl(true);
      window.setTimeout(() => setCopiedInviteUrl(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCopyTableCode = async () => {
    if (!activeRoom) return;
    triggerHaptic('selection');
    try {
      await navigator.clipboard.writeText(activeRoom.roomCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleInviteFriendAtTable = async () => {
    if (!activeRoom) return;
    triggerHaptic('move');
    const sharedViaTelegram = shareTelegramTableInvite(
      tableShareUrl,
      activeRoom.roomCode,
      activeRoom.inviteToken,
    );
    if (sharedViaTelegram) return;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'PLAYX GAME — Приглашение за игровой стол',
          text: `Сыграем в шашки на PLAYX GAME! Зайди по ссылке за мой игровой стол (код: ${activeRoom.roomCode}):`,
          url: tableShareUrl,
        });
        return;
      } catch {
        // Fall back to clipboard copy below
      }
    }

    await handleCopyInviteLink();
  };

  const opponentDisconnected =
    isOnline &&
    activeRoom?.status === 'playing' &&
    topPlayer &&
    !topPlayer.connected;

  const incomingDrawOffer =
    isOnline &&
    activeRoom?.status === 'playing' &&
    activeRoom.drawOfferBy &&
    activeRoom.drawOfferBy !== myOnlineColor;

  const myDrawOfferPending =
    isOnline &&
    activeRoom?.status === 'playing' &&
    activeRoom.drawOfferBy === myOnlineColor;

  const turnLabel = summary
    ? summary.winner === 'draw'
      ? 'Ничья'
      : isOnline
        ? summary.winner === myOnlineColor
          ? 'Победа!'
          : 'Поражение'
        : isBot
          ? summary.winner === 'white'
            ? 'Победа!'
            : 'Победил бот PLAYX'
          : summary.winner === 'white'
            ? 'Победил Игрок 1'
            : 'Победил Игрок 2'
    : isWaitingForFriend
      ? 'ИГРОВОЙ СТОЛ · ОЖИДАНИЕ'
      : isAiAnimating
        ? 'Бот PLAYX думает...'
        : isOnline
          ? turn === myOnlineColor
            ? 'ВАШ ХОД'
            : 'ХОД СОПЕРНИКА'
          : isBot
            ? 'ВАШ ХОД'
            : turn === 'white'
              ? 'ХОД БЕЛЫХ'
              : 'ХОД ЧЁРНЫХ';

  const myRematchVoted = Boolean(activeRoom?.rematchVotes?.[myOnlineColor]);
  const oppRematchVoted = Boolean(
    activeRoom?.rematchVotes?.[getOpponent(myOnlineColor)],
  );

  return (
    <div
      className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#09090d] text-white select-none touch-manipulation"
      style={{
        paddingTop: 'var(--safe-top)',
        paddingBottom: 'var(--safe-bottom)',
      }}
    >
      {/* Arena Header */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#12131a] px-3 sm:px-6">
        <button
          type="button"
          onClick={requestExit}
          className="flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/10 sm:text-sm"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>PLAYX GAME</span>
        </button>

        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`h-3 w-3 shrink-0 rounded-full border ${
              turn === 'white'
                ? 'border-slate-300 bg-white'
                : 'border-slate-500 bg-slate-900'
            }`}
            aria-hidden="true"
          />
          <span className="font-display truncate text-sm font-bold sm:text-base">
            {turnLabel}
          </span>
          {!summary && mandatoryCaptureActive && isHumanTurn && (
            <span className="font-mono-tabular text-xs font-bold text-red-400 whitespace-nowrap">
              · Бой обязателен!
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              setHistoryOpenMobile((v) => !v);
            }}
            aria-label="История ходов"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-300 hover:bg-white/10 lg:hidden"
          >
            <History className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onToggleSound}
            aria-label={soundEnabled ? 'Выключить звук' : 'Включить звук'}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-300 hover:bg-white/10"
          >
            {soundEnabled ? (
              <Volume2 className="h-4 w-4" />
            ) : (
              <VolumeX className="h-4 w-4" />
            )}
          </button>
        </div>
      </header>

      {/* Main Responsive Arena Grid */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center justify-center gap-6 overflow-hidden px-3 py-2 sm:px-6 lg:py-4">
        {/* Board Column */}
        <div className="flex h-full w-full max-w-[520px] flex-col items-center justify-evenly">
          {isOnline && !wsConnected && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-300">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Переподключение к серверу...</span>
            </div>
          )}

          {opponentDisconnected && wsConnected && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-300">
              <WifiOff className="h-3.5 w-3.5" />
              <span>Соперник отключился · ожидание возврата...</span>
            </div>
          )}

          {incomingDrawOffer && activeRoom && (
            <div className="flex w-full items-center justify-between gap-2 rounded-xl border border-violet-500/45 bg-violet-600/20 px-3.5 py-2 text-xs">
              <span className="font-semibold text-violet-100">
                Соперник предлагает ничью
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onRespondDrawOnline(activeRoom.roomId, true)}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
                >
                  Принять
                </button>
                <button
                  type="button"
                  onClick={() => onRespondDrawOnline(activeRoom.roomId, false)}
                  className="rounded-lg bg-[#222533] px-3 py-1.5 font-semibold text-slate-200 hover:bg-white/15"
                >
                  Отклонить
                </button>
              </div>
            </div>
          )}

          {(roomError || botError) && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-300">
              {roomError || botError}
            </div>
          )}

          {/* Top Player Card */}
          <div
            className={`flex w-full max-w-[min(92vw,52dvh,460px)] sm:max-w-[min(84vw,58dvh,510px)] items-center justify-between rounded-xl border px-3.5 py-2 transition-colors ${
              !summary && turn === topColor
                ? 'border-violet-500/60 bg-[#171926]'
                : 'border-white/10 bg-[#12131a]'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border ${
                  topColor === 'white'
                    ? 'border-slate-300 bg-white text-slate-900'
                    : 'border-slate-500 bg-slate-900 text-white'
                }`}
              >
                {isBot ? (
                  <Bot className="h-4 w-4" />
                ) : (
                  <UserIcon className="h-4 w-4" />
                )}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">
                  {topName}
                  {topPlayer ? (
                    <span className="font-mono-tabular ml-1.5 text-xs font-normal text-violet-300">
                      ({topPlayer.rating})
                    </span>
                  ) : null}
                </p>
                <p className="font-mono-tabular text-xs text-slate-400">
                  {topColor === 'white' ? 'Белые' : 'Чёрные'} ·{' '}
                  {topColor === 'white' ? counts.white : counts.black} ост. ·{' '}
                  {topColor === 'white' ? capturedByWhite : capturedByBlack} сбито
                </p>
              </div>
            </div>

            {isOnline && activeRoom ? (
              <OnlineMatchClock
                baseMs={
                  topColor === 'white'
                    ? activeRoom.whiteTimeMs
                    : activeRoom.blackTimeMs
                }
                turnStartedAt={activeRoom.turnStartedAt}
                isRunning={
                  activeRoom.status === 'playing' &&
                  activeRoom.currentTurn === topColor
                }
              />
            ) : (
              <LocalElapsedClock
                paused={Boolean(summary)}
                resetKey={localResetKey}
              />
            )}
          </div>

          {/* In-Table Friend Invitation Bar (Seat 2 empty while host waits at table) */}
          {isWaitingForFriend && activeRoom && (
            <div className="w-full max-w-[min(92vw,52dvh,460px)] sm:max-w-[min(84vw,58dvh,510px)] rounded-xl border border-violet-500/40 bg-[#151624] px-3 py-2.5 shadow-lg">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-400" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-white">
                      Место соперника свободно · стол{' '}
                      <span className="font-mono-tabular text-violet-300">
                        {activeRoom.roomCode}
                      </span>
                    </p>
                    <p className="truncate text-[11px] text-slate-400">
                      {copiedInviteUrl
                        ? 'Ссылка-приглашение скопирована!'
                        : 'Друг сразу подключится именно за этот стол'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleInviteFriendAtTable}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-lg bg-gradient-to-r from-violet-600 to-purple-600 px-3 text-xs font-bold text-white shadow-md shadow-violet-950/60 transition-all hover:from-violet-500 hover:to-purple-500 active:scale-[0.98]"
                  >
                    <Share2 className="h-3.5 w-3.5 shrink-0" />
                    <span>ПРИГЛАСИТЬ ДРУГА</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyInviteLink}
                    title="Скопировать ссылку-приглашение"
                    aria-label="Скопировать ссылку-приглашение"
                    className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-white/10 bg-[#1f2131] text-slate-200 transition-colors hover:bg-white/10"
                  >
                    {copiedInviteUrl ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyTableCode}
                    title="Скопировать код стола"
                    className="font-mono-tabular flex min-h-[38px] items-center gap-1 rounded-lg border border-white/10 bg-[#1f2131] px-2 text-[11px] font-bold text-violet-300 transition-colors hover:bg-white/10"
                  >
                    {copiedCode ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <span>{activeRoom.roomCode}</span>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Interactive 8x8 Board */}
          <CheckersBoard
            board={board}
            flipped={isBoardFlipped}
            selectedPos={selectedPos}
            lastMove={lastMove}
            selectableSources={selectableSources}
            selectedTargets={selectedTargets}
            mandatoryCaptureActive={mandatoryCaptureActive}
            isInteractive={isHumanTurn}
            captureBurstPos={captureBurstPos}
            promotedPieceId={promotedPieceId}
            onSquarePress={handleSquarePress}
          />

          {/* Bottom Player Card */}
          <div
            className={`flex w-full max-w-[min(92vw,52dvh,460px)] sm:max-w-[min(84vw,58dvh,510px)] items-center justify-between rounded-xl border px-3.5 py-2 transition-colors ${
              !summary && turn === bottomColor
                ? 'border-violet-500/60 bg-[#171926]'
                : 'border-white/10 bg-[#12131a]'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border ${
                  bottomColor === 'white'
                    ? 'border-slate-300 bg-white text-slate-900'
                    : 'border-slate-500 bg-slate-900 text-white'
                }`}
              >
                <UserIcon className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">
                  {bottomName}
                  {bottomPlayer ? (
                    <span className="font-mono-tabular ml-1.5 text-xs font-normal text-violet-300">
                      ({bottomPlayer.rating})
                    </span>
                  ) : null}
                </p>
                <p className="font-mono-tabular text-xs text-slate-400">
                  {bottomColor === 'white' ? 'Белые' : 'Чёрные'} ·{' '}
                  {bottomColor === 'white' ? counts.white : counts.black} ост. ·{' '}
                  {bottomColor === 'white' ? capturedByWhite : capturedByBlack} сбито
                </p>
              </div>
            </div>

            {isOnline && activeRoom ? (
              <OnlineMatchClock
                baseMs={
                  bottomColor === 'white'
                    ? activeRoom.whiteTimeMs
                    : activeRoom.blackTimeMs
                }
                turnStartedAt={activeRoom.turnStartedAt}
                isRunning={
                  activeRoom.status === 'playing' &&
                  activeRoom.currentTurn === bottomColor
                }
              />
            ) : (
              <LocalElapsedClock
                paused={Boolean(summary)}
                resetKey={localResetKey}
              />
            )}
          </div>
        </div>

        {/* Desktop Move History Side Panel */}
        <aside className="hidden h-[min(80vh,580px)] w-72 shrink-0 flex-col rounded-2xl border border-white/10 bg-[#12131a] lg:flex">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-violet-400" />
              <h2 className="font-display text-sm font-bold text-white">
                История ходов
              </h2>
            </div>
            <span className="font-mono-tabular text-xs text-slate-400">
              {formatMovesCount(moveCount)}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            {moveHistory.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                Ходы появятся здесь после начала партии.
              </p>
            ) : (
              <div className="space-y-1.5">
                {moveHistory.map((m) => (
                  <div
                    key={m.ply}
                    className="flex items-center justify-between rounded-lg bg-[#191b24] px-3 py-2 text-xs"
                  >
                    <span className="font-mono-tabular text-slate-400">
                      #{m.ply}
                    </span>
                    <span className="font-semibold text-slate-200">
                      {m.color === 'white' ? 'Белые' : 'Чёрные'}
                    </span>
                    <span
                      className={`font-mono-tabular font-bold ${
                        m.captured ? 'text-rose-400' : 'text-violet-300'
                      }`}
                    >
                      {m.notation}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </main>

      {/* Bottom Action Bar (Cancel waiting table OR Resign + Draw Offer / Restart) */}
      <footer className="shrink-0 border-t border-white/10 bg-[#12131a] px-3 py-2.5 sm:px-6">
        <div className="mx-auto grid max-w-lg grid-cols-2 gap-2.5">
          {isWaitingForFriend && activeRoom ? (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onLeaveOnlineRoom(activeRoom.roomId);
                onExitToHome();
              }}
              className="col-span-2 flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/20 sm:text-sm"
            >
              <ArrowLeft className="h-4 w-4 shrink-0" />
              <span>Отменить игровой стол</span>
            </button>
          ) : isOnline ? (
            <>
              <button
                type="button"
                disabled={Boolean(summary) || Boolean(myDrawOfferPending) || activeRoom?.status !== 'playing'}
                onClick={() => {
                  if (activeRoom) {
                    triggerHaptic('selection');
                    onOfferDrawOnline(activeRoom.roomId);
                  }
                }}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#191b24] px-3 text-xs font-semibold text-slate-200 transition-colors hover:border-violet-500/40 disabled:opacity-45 sm:text-sm"
              >
                <Handshake className="h-4 w-4 shrink-0 text-violet-400" />
                <span className="truncate">
                  {myDrawOfferPending ? 'Ничья предложена...' : 'ПРЕДЛОЖИТЬ НИЧЬЮ'}
                </span>
              </button>

              <button
                type="button"
                disabled={Boolean(summary) || activeRoom?.status !== 'playing'}
                onClick={() => {
                  triggerHaptic('tap');
                  setConfirmAction('resign');
                }}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/20 disabled:opacity-45 sm:text-sm"
              >
                <Flag className="h-4 w-4 shrink-0" />
                <span>СДАТЬСЯ</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  if (moveCount === 0 || summary) {
                    resetLocalOrBotMatch();
                  } else {
                    triggerHaptic('tap');
                    setConfirmAction('restart');
                  }
                }}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#191b24] px-3 text-xs font-semibold text-slate-200 transition-colors hover:border-violet-500/40 sm:text-sm"
              >
                <RotateCcw className="h-4 w-4 shrink-0 text-violet-400" />
                <span>Начать заново</span>
              </button>

              <button
                type="button"
                disabled={Boolean(summary)}
                onClick={() => {
                  triggerHaptic('tap');
                  setConfirmAction('resign');
                }}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/20 disabled:opacity-45 sm:text-sm"
              >
                <Flag className="h-4 w-4 shrink-0" />
                <span>СДАТЬСЯ</span>
              </button>
            </>
          )}
        </div>
      </footer>

      {/* Mobile Move History Drawer */}
      {historyOpenMobile && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs lg:hidden"
          onClick={() => setHistoryOpenMobile(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="animate-modal-enter max-h-[65vh] w-full max-w-md overflow-hidden rounded-t-3xl border border-white/15 bg-[#12131a]"
            style={{ paddingBottom: 'var(--safe-bottom)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
              <h2 className="font-display text-base font-bold text-white">
                История ходов ({moveCount})
              </h2>
              <button
                type="button"
                onClick={() => setHistoryOpenMobile(false)}
                className="text-xs font-semibold text-violet-400"
              >
                Закрыть
              </button>
            </div>
            <div className="max-h-[48vh] overflow-y-auto p-4 space-y-1.5">
              {moveHistory.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-400">
                  Ходы ещё не сделаны.
                </p>
              ) : (
                moveHistory.map((m) => (
                  <div
                    key={m.ply}
                    className="flex items-center justify-between rounded-lg bg-[#191b24] px-3 py-2 text-xs"
                  >
                    <span className="font-mono-tabular text-slate-400">
                      #{m.ply}
                    </span>
                    <span className="font-semibold text-slate-200">
                      {m.color === 'white' ? 'Белые' : 'Чёрные'}
                    </span>
                    <span
                      className={`font-mono-tabular font-bold ${
                        m.captured ? 'text-rose-400' : 'text-violet-300'
                      }`}
                    >
                      {m.notation}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={() => setConfirmAction(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="animate-modal-enter w-full max-w-sm rounded-t-3xl border border-white/15 bg-[#12131a] p-5 shadow-2xl sm:rounded-2xl"
            style={{ paddingBottom: 'calc(1.25rem + var(--safe-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-display text-lg font-bold text-white">
              {confirmAction === 'exit'
                ? 'Выйти из партии?'
                : confirmAction === 'restart'
                  ? 'Начать партию заново?'
                  : 'Сдаться в партии?'}
            </h2>
            <p className="mt-1.5 text-sm text-slate-400">
              {confirmAction === 'exit'
                ? isOnline
                  ? 'Выход из активной онлайн-партии засчитывается как поражение.'
                  : 'Текущий прогресс на доске будет потерян.'
                : confirmAction === 'restart'
                  ? 'Сбросить доску и начать новую партию.'
                  : 'Победа будет немедленно присуждена сопернику.'}
            </p>

            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="min-h-[48px] rounded-xl border border-white/10 bg-[#191b24] text-sm font-semibold text-white"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={async () => {
                  const action = confirmAction;
                  setConfirmAction(null);
                  if (action === 'exit') {
                    if (isOnline && activeRoom) onLeaveOnlineRoom(activeRoom.roomId);
                    onExitToHome();
                  } else if (action === 'restart') {
                    resetLocalOrBotMatch();
                  } else if (action === 'resign') {
                    if (isOnline && activeRoom) {
                      onResignOnline(activeRoom.roomId);
                    } else if (isBot && tokenRef.current && botSessionId) {
                      try {
                        const res = await fetch('/api/bot/resign', {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            Authorization: `Bearer ${tokenRef.current}`,
                          },
                          body: JSON.stringify({ sessionId: botSessionId }),
                        });
                        if (res.ok) {
                          const data = await res.json();
                          onProfileSyncFromBot(data.profile, data.history);
                        }
                      } catch {
                        // Ignore
                      }
                      setLocalSummary({
                        winner: 'black',
                        reason: 'Вы сдались',
                      });
                      triggerHaptic('defeat');
                      playGameSound('lose');
                    } else {
                      const w = getOpponent(turn);
                      setLocalSummary({
                        winner: w,
                        reason: `${turn === 'white' ? 'Игрок 1' : 'Игрок 2'} сдался`,
                      });
                      triggerHaptic('victory');
                      playGameSound('win');
                    }
                  }
                }}
                className={`min-h-[48px] rounded-xl text-sm font-semibold text-white ${
                  confirmAction === 'resign' ? 'bg-rose-600' : 'bg-violet-600'
                }`}
              >
                Подтвердить
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Match Result Summary Modal */}
      {summary && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="animate-modal-enter w-full max-w-sm rounded-t-3xl border border-white/15 bg-[#12131a] p-6 text-center shadow-2xl sm:rounded-2xl"
            style={{ paddingBottom: 'calc(1.5rem + var(--safe-bottom))' }}
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-600/20 text-amber-400 ring-1 ring-violet-500/40">
              {summary.winner === 'draw' ? (
                <Handshake className="h-7 w-7 text-slate-200" />
              ) : (isBot && summary.winner === 'black') ||
                (isOnline && summary.winner !== myOnlineColor) ? (
                <ShieldAlert className="h-7 w-7 text-rose-400" />
              ) : (
                <Trophy className="h-7 w-7 text-amber-400" />
              )}
            </div>

            <h2 className="font-display mt-4 text-2xl font-extrabold text-white">
              {summary.winner === 'draw'
                ? 'Ничья'
                : isOnline
                  ? summary.winner === myOnlineColor
                    ? 'Победа!'
                    : 'Поражение'
                  : isBot
                    ? summary.winner === 'white'
                      ? 'Победа!'
                      : 'Победил бот PLAYX'
                    : summary.winner === 'white'
                      ? 'Победил Игрок 1'
                      : 'Победил Игрок 2'}
            </h2>
            <p className="mt-1.5 text-sm text-slate-400">{summary.reason}</p>

            {/* Match Stats */}
            <div className="mt-5 grid grid-cols-3 divide-x divide-white/10 rounded-xl border border-white/10 bg-[#191b24] py-3">
              <div>
                <p className="font-mono-tabular text-lg font-bold text-white">
                  {moveCount}
                </p>
                <p className="text-xs text-slate-400">Ходы</p>
              </div>
              <div>
                <p className="font-mono-tabular text-lg font-bold text-white">
                  {isOnline
                    ? myOnlineColor === 'white'
                      ? capturedByWhite
                      : capturedByBlack
                    : isBot
                      ? capturedByWhite
                      : capturedByWhite + capturedByBlack}
                </p>
                <p className="text-xs text-slate-400">Взятия</p>
              </div>
              <div>
                <p className="font-mono-tabular text-lg font-bold text-amber-400">
                  {isOnline && activeRoom?.ratingDelta
                    ? (() => {
                        const d =
                          myOnlineColor === 'white'
                            ? activeRoom.ratingDelta.white
                            : activeRoom.ratingDelta.black;
                        return d > 0 ? `+${d}` : d === 0 ? '±0' : String(d);
                      })()
                    : localKings}
                </p>
                <p className="text-xs text-slate-400">
                  {isOnline ? 'Изм. ELO' : 'Дамки'}
                </p>
              </div>
            </div>

            <div className="mt-5 flex flex-col gap-2.5">
              {isOnline && activeRoom ? (
                <button
                  type="button"
                  disabled={myRematchVoted}
                  onClick={() => onOfferRematchOnline(activeRoom.roomId)}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-violet-600 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-70"
                >
                  {myRematchVoted ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Ожидание соперника...</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw className="h-4 w-4" />
                      <span>
                        {oppRematchVoted ? 'Принять реванш' : 'Реванш'}
                      </span>
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={resetLocalOrBotMatch}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-violet-600 text-sm font-semibold text-white hover:bg-violet-500"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Сыграть ещё раз</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  if (isOnline && activeRoom) onLeaveOnlineRoom(activeRoom.roomId);
                  onExitToHome();
                }}
                className="flex min-h-[48px] w-full items-center justify-center rounded-xl border border-white/10 bg-[#191b24] text-sm font-semibold text-white hover:bg-white/10"
              >
                Вернуться в PLAYX GAME
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
