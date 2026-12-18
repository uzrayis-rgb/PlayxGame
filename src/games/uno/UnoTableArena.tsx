import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertTriangle,
  Award,
  Bot,
  Check,
  Clock,
  Copy,
  Crown,
  LogOut,
  Medal,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Share2,
  ShieldAlert,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { UnoCard, UnoColor } from '../../shared/unoEngine';
import {
  UNO_COLORS,
  UNO_COLOR_LABELS_RU,
  canPlayUnoCard,
} from '../../shared/unoEngine';
import type { UnoClientPlayer, UnoClientRoomState } from '../../shared/types';
import { PlayerAvatar } from '../../components/PlayerAvatar';
import { playGameSound } from '../../services/sound';
import {
  resolveAbsoluteTableInviteUrl,
  shareTelegramUnoInvite,
  triggerHaptic,
} from '../../services/telegram';
import {
  UNO_COLOR_BORDER_GLOW,
  UNO_COLOR_DOT_CLASS,
  UNO_COLOR_RING_HEX,
  UnoCardBack,
  UnoCardIcon,
  UnoCardView,
} from './UnoCardView';
import { UnoConfetti } from './UnoConfetti';

interface UnoTableArenaProps {
  room: UnoClientRoomState;
  currentPlayerId: string;
  wsConnected: boolean;
  roomError: string | null;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onStartFriendsGame: (roomId: string) => void;
  onCancelRoom: (roomId: string) => void;
  onLeaveRoom: (roomId: string) => void;
  onPlayCard: (
    roomId: string,
    cardId: string,
    chosenColor?: UnoColor,
    expectedTurnSeq?: number,
  ) => void;
  onDrawCard: (roomId: string, expectedTurnSeq?: number) => void;
  onPassTurn: (roomId: string, expectedTurnSeq?: number) => void;
  onCallUno: (roomId: string) => void;
  onCatchUno: (roomId: string, targetSeat: number) => void;
  onRespondWild4Challenge: (roomId: string, challenge: boolean) => void;
  onOfferRematch: (roomId: string) => void;
  onDeclineRematch: (roomId: string) => void;
  onSetPaused: (roomId: string, paused: boolean) => void;
  onExitToHome: () => void;
}

interface FlightCard {
  id: string;
  card: UnoCard | null;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  active: boolean;
  rotation: number;
}

interface ActiveDragState {
  card: UnoCard;
  pointerId: number;
  startX: number;
  startY: number;
  originLeft: number;
  originTop: number;
  originWidth: number;
  originHeight: number;
  originAngle: number;
  hasMoved: boolean;
  returning: boolean;
}

const COLOR_PICKER_STYLES: Record<
  UnoColor,
  { bg: string; label: string; ring: string }
> = {
  red: {
    bg: 'from-rose-500 to-red-700',
    label: 'Красный',
    ring: 'hover:ring-rose-300',
  },
  blue: {
    bg: 'from-sky-500 to-blue-700',
    label: 'Синий',
    ring: 'hover:ring-sky-300',
  },
  green: {
    bg: 'from-emerald-500 to-green-700',
    label: 'Зелёный',
    ring: 'hover:ring-emerald-300',
  },
  yellow: {
    bg: 'from-amber-300 to-amber-500 text-slate-950',
    label: 'Жёлтый',
    ring: 'hover:ring-amber-200',
  },
};

function formatDurationMmSs(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function getCardPluralRu(n: number): string {
  if (n === 1) return 'карта';
  if (n >= 2 && n <= 4) return 'карты';
  return 'карт';
}

function isRectHit(
  x: number,
  y: number,
  rect: DOMRect,
  margin: number,
): boolean {
  return (
    x >= rect.left - margin &&
    x <= rect.right + margin &&
    y >= rect.top - margin &&
    y <= rect.bottom + margin
  );
}

export function UnoTableArena({
  room,
  currentPlayerId,
  wsConnected,
  roomError,
  soundEnabled,
  onToggleSound,
  onStartFriendsGame,
  onCancelRoom,
  onLeaveRoom,
  onPlayCard,
  onDrawCard,
  onPassTurn,
  onCallUno,
  onCatchUno,
  onRespondWild4Challenge,
  onOfferRematch,
  onDeclineRematch,
  onSetPaused,
  onExitToHome,
}: UnoTableArenaProps) {
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [pauseMenuOpen, setPauseMenuOpen] = useState(false);
  const [confirmExitInPause, setConfirmExitInPause] = useState(false);
  const [pendingWildCard, setPendingWildCard] = useState<UnoCard | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(35);

  // Deal animation & card flights
  const [dealingActive, setDealingActive] = useState(false);
  const [dealtSeatCounts, setDealtSeatCounts] = useState<Record<number, number>>({});
  const [dealtDiscardVisible, setDealtDiscardVisible] = useState(true);
  const [flightCards, setFlightCards] = useState<FlightCard[]>([]);

  // Finger/Mouse Dragging state
  const [draggingCard, setDraggingCard] = useState<ActiveDragState | null>(null);
  const [overDropZone, setOverDropZone] = useState(false);
  const [invalidToast, setInvalidToast] = useState<string | null>(null);
  const [shakeCardId, setShakeCardId] = useState<string | null>(null);
  const [handWidth, setHandWidth] = useState<number>(360);

  // Strict single-rematch guard per matchSeq
  const [rematchLockedSeq, setRematchLockedSeq] = useState<number | null>(null);

  const clockOffsetRef = useRef<number>(0);
  const prevTurnSeqRef = useRef<number>(room.turnSeq);
  const prevStatusRef = useRef<string>(room.status);
  const prevTopCardIdRef = useRef<string | null>(room.topCard?.id ?? null);
  const prevCountsBySeatRef = useRef<Record<number, number>>({});
  const animatedDealKeyRef = useRef<string | null>(null);
  const inFlightTurnSeqRef = useRef<number | null>(null);
  const timersRef = useRef<number[]>([]);
  const rafsRef = useRef<number[]>([]);

  const drawPileRef = useRef<HTMLDivElement | null>(null);
  const discardZoneRef = useRef<HTMLDivElement | null>(null);
  const handFanRef = useRef<HTMLDivElement | null>(null);
  const seatRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const dragOverlayRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<ActiveDragState | null>(null);

  const registerTimer = useCallback((fn: () => void, ms: number): number => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  const clearScheduledAnimations = useCallback(() => {
    for (const t of timersRef.current) window.clearTimeout(t);
    timersRef.current = [];
    for (const r of rafsRef.current) window.cancelAnimationFrame(r);
    rafsRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      clearScheduledAnimations();
    };
  }, [clearScheduledAnimations]);

  useEffect(() => {
    clockOffsetRef.current = room.serverTimeMs - Date.now();
  }, [room.serverTimeMs]);

  // Clear in-flight move & rematch locks cleanly when turn or match advances
  useEffect(() => {
    if (
      inFlightTurnSeqRef.current !== null &&
      inFlightTurnSeqRef.current !== room.turnSeq
    ) {
      inFlightTurnSeqRef.current = null;
    }
  }, [room.turnSeq]);

  useEffect(() => {
    setRematchLockedSeq(null);
    inFlightTurnSeqRef.current = null;
  }, [room.matchSeq, room.roomId]);

  useEffect(() => {
    if (room.rematchDeclinedBy) {
      setRematchLockedSeq(null);
    }
  }, [room.rematchDeclinedBy]);

  // Observe hand container width for dynamic responsive overlapping fan
  useEffect(() => {
    const el = handFanRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      setHandWidth(el.clientWidth || 360);
    };
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, [room.status]);

  // Server-synced countdown timer
  useEffect(() => {
    if (room.status !== 'playing' || !room.turnStartedAt || room.paused) {
      if (room.status !== 'playing') {
        setSecondsLeft(Math.ceil(room.turnDurationMs / 1000));
      }
      return;
    }

    const tick = () => {
      const serverNow = Date.now() + clockOffsetRef.current;
      const elapsed = Math.max(0, serverNow - room.turnStartedAt!);
      const remaining = Math.max(
        0,
        Math.ceil((room.turnDurationMs - elapsed) / 1000),
      );
      setSecondsLeft(remaining);
    };

    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [room.status, room.turnStartedAt, room.turnDurationMs, room.paused]);

  // Clear pending wild color picker if turn changes or match ends
  useEffect(() => {
    if (
      room.status !== 'playing' ||
      room.currentTurnSeat !== room.mySeat ||
      room.wild4Challenge !== null ||
      room.paused
    ) {
      setPendingWildCard(null);
    }
  }, [room.status, room.currentTurnSeat, room.mySeat, room.wild4Challenge, room.paused]);

  // Helper to spawn a flying card clone between two centers
  const spawnFlight = useCallback(
    (params: {
      id: string;
      card: UnoCard | null;
      fromRect: DOMRect;
      toRect: DOMRect;
      durationMs?: number;
      rotation?: number;
      onArrive?: () => void;
    }) => {
      const durationMs = params.durationMs ?? 250;
      const fromX = params.fromRect.left + params.fromRect.width / 2 - 32;
      const fromY = params.fromRect.top + params.fromRect.height / 2 - 46;
      const toX = params.toRect.left + params.toRect.width / 2 - 32;
      const toY = params.toRect.top + params.toRect.height / 2 - 46;

      setFlightCards((prev) => [
        ...prev.slice(-14),
        {
          id: params.id,
          card: params.card,
          fromX,
          fromY,
          toX,
          toY,
          active: false,
          rotation: params.rotation ?? 0,
        },
      ]);

      const raf = window.requestAnimationFrame(() => {
        const raf2 = window.requestAnimationFrame(() => {
          setFlightCards((prev) =>
            prev.map((fc) =>
              fc.id === params.id ? { ...fc, active: true } : fc,
            ),
          );
        });
        rafsRef.current.push(raf2);
      });
      rafsRef.current.push(raf);

      registerTimer(() => {
        params.onArrive?.();
        setFlightCards((prev) => prev.filter((fc) => fc.id !== params.id));
      }, durationMs);
    },
    [registerTimer],
  );

  // =========================================================================
  // INITIAL DEALING ANIMATION (Round-robin from central deck to all seats)
  // =========================================================================
  useEffect(() => {
    const dealKey = `${room.roomId}:${room.matchSeq}`;

    if (room.status !== 'playing') {
      if (room.status === 'waiting') {
        animatedDealKeyRef.current = null;
      }
      setDealingActive(false);
      setDealtDiscardVisible(true);
      return;
    }

    const isFreshMatchStart =
      room.turnSeq === 1 && room.lastActionType === 'start';

    if (!isFreshMatchStart) {
      animatedDealKeyRef.current = dealKey;
      setDealingActive(false);
      setDealtDiscardVisible(true);
      return;
    }

    if (animatedDealKeyRef.current === dealKey) {
      return;
    }
    animatedDealKeyRef.current = dealKey;

    clearScheduledAnimations();

    // Respect reduced motion immediately without blocking gameplay
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      setDealingActive(false);
      setDealtDiscardVisible(true);
      return;
    }

    const zeroCounts: Record<number, number> = {};
    for (const p of room.players) {
      zeroCounts[p.seat] = 0;
    }
    setDealingActive(true);
    setDealtSeatCounts(zeroCounts);
    setDealtDiscardVisible(false);

    // Measure rects on next frame after arena mounts
    const startDealId = window.requestAnimationFrame(() => {
      const deckRect = drawPileRef.current?.getBoundingClientRect();
      const discardRect = discardZoneRef.current?.getBoundingClientRect();
      const handRect = handFanRef.current?.getBoundingClientRect();

      if (!deckRect || !discardRect) {
        setDealingActive(false);
        setDealtDiscardVisible(true);
        return;
      }

      const seatsOrdered = [...room.players].sort((a, b) => a.seat - b.seat);
      const cardsPerPlayer = 7;
      const staggerMs = room.players.length >= 4 ? 46 : 56;
      const flightMs = 230;
      let stepIndex = 0;

      for (let round = 0; round < cardsPerPlayer; round++) {
        for (const p of seatsOrdered) {
          const currentStep = stepIndex++;
          registerTimer(() => {
            const targetRect =
              p.seat === room.mySeat
                ? handRect ?? deckRect
                : seatRefs.current.get(p.seat)?.getBoundingClientRect() ??
                  deckRect;

            playGameSound('uno_draw');
            spawnFlight({
              id: `deal_${dealKey}_${currentStep}_${p.seat}`,
              card: null,
              fromRect: deckRect,
              toRect: targetRect,
              durationMs: flightMs,
              rotation: (round % 3 - 1) * 8,
              onArrive: () => {
                setDealtSeatCounts((prev) => ({
                  ...prev,
                  [p.seat]: (prev[p.seat] ?? 0) + 1,
                }));
              },
            });
          }, currentStep * staggerMs);
        }
      }

      // Final step: flip first discard card from deck onto discard pile
      const flipDelay = stepIndex * staggerMs + 110;
      registerTimer(() => {
        playGameSound('uno_card');
        spawnFlight({
          id: `deal_top_${dealKey}`,
          card: room.topCard,
          fromRect: deckRect,
          toRect: discardRect,
          durationMs: 260,
          onArrive: () => {
            setDealtDiscardVisible(true);
            setDealingActive(false);
          },
        });
      }, flipDelay);
    });
    rafsRef.current.push(startDealId);
  }, [
    room.roomId,
    room.matchSeq,
    room.status,
    room.turnSeq,
    room.lastActionType,
    room.players,
    room.mySeat,
    room.topCard,
    clearScheduledAnimations,
    registerTimer,
    spawnFlight,
  ]);

  // =========================================================================
  // REAL-TIME AUDIO & IN-GAME CARD FLIGHT SYNC (Draws & Opponent Plays)
  // =========================================================================
  useEffect(() => {
    const prevCounts = prevCountsBySeatRef.current;
    const nextCounts: Record<number, number> = {};
    for (const p of room.players) {
      nextCounts[p.seat] = p.cardCount;
    }

    if (
      prevStatusRef.current !== room.status &&
      room.status === 'finished'
    ) {
      const won = room.winnerPlayerId === currentPlayerId;
      playGameSound(won ? 'win' : 'lose');
      triggerHaptic(won ? 'victory' : 'defeat');
    } else if (
      prevTurnSeqRef.current !== room.turnSeq &&
      room.status === 'playing' &&
      !(room.turnSeq === 1 && room.lastActionType === 'start')
    ) {
      switch (room.lastActionType) {
        case 'uno':
          playGameSound('uno_call');
          break;
        case 'penalty':
        case 'challenge':
          playGameSound('uno_penalty');
          break;
        case 'skip':
        case 'reverse':
        case 'draw2':
        case 'wild':
        case 'wild4':
          playGameSound('uno_special');
          break;
        case 'draw':
          playGameSound('uno_draw');
          break;
        case 'play':
          playGameSound('uno_card');
          break;
        default:
          break;
      }

      const deckRect = drawPileRef.current?.getBoundingClientRect();
      const discardRect = discardZoneRef.current?.getBoundingClientRect();
      const handRect = handFanRef.current?.getBoundingClientRect();

      // Animate opponent card plays flying from opponent seat to discard pile
      if (
        discardRect &&
        room.topCard &&
        room.topCard.id !== prevTopCardIdRef.current &&
        (room.lastActionType === 'play' ||
          room.lastActionType === 'skip' ||
          room.lastActionType === 'reverse' ||
          room.lastActionType === 'draw2' ||
          room.lastActionType === 'wild' ||
          room.lastActionType === 'wild4')
      ) {
        const actor = room.players.find(
          (p) =>
            p.seat !== room.mySeat &&
            typeof prevCounts[p.seat] === 'number' &&
            p.cardCount < prevCounts[p.seat],
        );
        if (actor) {
          const seatRect = seatRefs.current.get(actor.seat)?.getBoundingClientRect();
          if (seatRect) {
            spawnFlight({
              id: `play_${room.turnSeq}_${actor.seat}`,
              card: room.topCard,
              fromRect: seatRect,
              toRect: discardRect,
              durationMs: 240,
            });
          }
        }
      }

      // Animate drawn cards flying from Draw Pile to recipient hand/seat
      if (deckRect) {
        for (const p of room.players) {
          const prevC = prevCounts[p.seat];
          if (typeof prevC === 'number' && p.cardCount > prevC) {
            const diff = Math.min(4, p.cardCount - prevC);
            const targetRect =
              p.seat === room.mySeat
                ? handRect ?? deckRect
                : seatRefs.current.get(p.seat)?.getBoundingClientRect() ??
                  deckRect;
            for (let k = 0; k < diff; k++) {
              registerTimer(() => {
                spawnFlight({
                  id: `draw_${room.turnSeq}_${p.seat}_${k}`,
                  card: null,
                  fromRect: deckRect,
                  toRect: targetRect,
                  durationMs: 250,
                  rotation: (k - 1) * 6,
                });
              }, k * 75);
            }
          }
        }
      }
    }

    prevCountsBySeatRef.current = nextCounts;
    prevTurnSeqRef.current = room.turnSeq;
    prevStatusRef.current = room.status;
    prevTopCardIdRef.current = room.topCard?.id ?? null;
  }, [
    room.turnSeq,
    room.status,
    room.lastActionType,
    room.winnerPlayerId,
    room.players,
    room.topCard,
    room.mySeat,
    currentPlayerId,
    registerTimer,
    spawnFlight,
  ]);

  const mySeat = room.mySeat;
  const me: UnoClientPlayer | null =
    mySeat !== null
      ? room.players.find((p) => p.seat === mySeat) ?? null
      : null;
  const isCreator = room.creatorPlayerId === currentPlayerId;
  const isMyTurn =
    room.status === 'playing' &&
    !dealingActive &&
    !room.paused &&
    mySeat !== null &&
    room.currentTurnSeat === mySeat;

  // Arrange opponents clockwise starting after mySeat:
  // 2 players: [Top]
  // 3 players: [Top-Left, Top-Right]
  // 4 players: [Left (+1), Top (+2), Right (+3)]
  const orderedOpponents: UnoClientPlayer[] = useMemo(() => {
    if (room.players.length <= 1) return [];
    const sorted = [...room.players].sort((a, b) => a.seat - b.seat);
    if (mySeat === null) return sorted;
    const myIdx = sorted.findIndex((p) => p.seat === mySeat);
    if (myIdx < 0) return sorted.filter((p) => p.playerId !== currentPlayerId);
    const rotated: UnoClientPlayer[] = [];
    for (let i = 1; i < sorted.length; i++) {
      rotated.push(sorted[(myIdx + i) % sorted.length]);
    }
    return rotated;
  }, [room.players, mySeat, currentPlayerId]);

  const visibleHand = useMemo(() => {
    if (!dealingActive || mySeat === null) return room.myHand;
    const count = Math.min(room.myHand.length, dealtSeatCounts[mySeat] ?? 0);
    return room.myHand.slice(0, count);
  }, [dealingActive, mySeat, room.myHand, dealtSeatCounts]);

  const isCardPlayable = useCallback(
    (card: UnoCard): boolean => {
      if (!isMyTurn || room.wild4Challenge) return false;
      if (room.drawnPlayableCardId) {
        return card.id === room.drawnPlayableCardId;
      }
      if (!room.topCard) return false;
      return canPlayUnoCard(card, room.topCard, room.activeColor);
    },
    [isMyTurn, room.wild4Challenge, room.drawnPlayableCardId, room.topCard, room.activeColor],
  );

  const showInvalidHint = useCallback(
    (cardId: string, text: string) => {
      triggerHaptic('selection');
      setShakeCardId(cardId);
      setInvalidToast(text);
      registerTimer(() => {
        setShakeCardId((prev) => (prev === cardId ? null : prev));
      }, 320);
      registerTimer(() => {
        setInvalidToast((prev) => (prev === text ? null : prev));
      }, 2000);
    },
    [registerTimer],
  );

  const submitPlayCard = useCallback(
    (card: UnoCard) => {
      if (!isMyTurn || room.wild4Challenge || dealingActive) return;
      if (inFlightTurnSeqRef.current === room.turnSeq) return;
      if (!isCardPlayable(card)) return;

      triggerHaptic('move');
      if (card.color === 'wild') {
        setPendingWildCard(card);
        return;
      }
      inFlightTurnSeqRef.current = room.turnSeq;
      onPlayCard(room.roomId, card.id, undefined, room.turnSeq);
    },
    [
      isMyTurn,
      room.wild4Challenge,
      room.turnSeq,
      room.roomId,
      dealingActive,
      isCardPlayable,
      onPlayCard,
    ],
  );

  const handlePickWildColor = (color: UnoColor) => {
    if (!pendingWildCard) return;
    if (inFlightTurnSeqRef.current === room.turnSeq) return;
    triggerHaptic('capture');
    const cardId = pendingWildCard.id;
    setPendingWildCard(null);
    inFlightTurnSeqRef.current = room.turnSeq;
    onPlayCard(room.roomId, cardId, color, room.turnSeq);
  };

  const dragCallbacksRef = useRef({
    dealingActive,
    isCardPlayable,
    isMyTurn,
    drawnPlayableCardId: room.drawnPlayableCardId,
    showInvalidHint,
    submitPlayCard,
  });
  dragCallbacksRef.current = {
    dealingActive,
    isCardPlayable,
    isMyTurn,
    drawnPlayableCardId: room.drawnPlayableCardId,
    showInvalidHint,
    submitPlayCard,
  };

  // =========================================================================
  // REAL FINGER & MOUSE DRAG-AND-DROP SYSTEM (Zero React rerender per pixel)
  // =========================================================================
  const isDragActive = draggingCard !== null;
  useEffect(() => {
    if (!isDragActive) return;

    const handlePointerMove = (e: PointerEvent) => {
      const current = dragStateRef.current;
      if (!current || e.pointerId !== current.pointerId || current.returning) {
        return;
      }

      const dx = e.clientX - current.startX;
      const dy = e.clientY - current.startY;
      if (!current.hasMoved && Math.hypot(dx, dy) > 8) {
        current.hasMoved = true;
      }

      const overlay = dragOverlayRef.current;
      if (overlay) {
        const tilt = Math.max(-14, Math.min(14, dx * 0.06));
        overlay.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(1.09) rotate(${tilt}deg)`;
      }

      const discardRect = discardZoneRef.current?.getBoundingClientRect();
      if (discardRect) {
        const cardCenterX =
          current.originLeft + current.originWidth / 2 + dx;
        const cardCenterY =
          current.originTop + current.originHeight / 2 + dy;
        const inside =
          isRectHit(e.clientX, e.clientY, discardRect, 58) ||
          isRectHit(cardCenterX, cardCenterY, discardRect, 46);
        setOverDropZone((prev) => (prev !== inside ? inside : prev));
      }
    };

    const finishDrag = (e: PointerEvent, cancelled: boolean) => {
      const current = dragStateRef.current;
      if (!current || e.pointerId !== current.pointerId || current.returning) {
        return;
      }

      const cb = dragCallbacksRef.current;
      const dx = e.clientX - current.startX;
      const dy = e.clientY - current.startY;
      const dist = Math.hypot(dx, dy);

      const discardRect = discardZoneRef.current?.getBoundingClientRect();
      const cardCenterX = current.originLeft + current.originWidth / 2 + dx;
      const cardCenterY = current.originTop + current.originHeight / 2 + dy;
      const droppedOnDiscard =
        !cancelled &&
        Boolean(discardRect) &&
        (isRectHit(e.clientX, e.clientY, discardRect!, 58) ||
          isRectHit(cardCenterX, cardCenterY, discardRect!, 46));

      // Case 1: Quick tap on a playable card
      if (!cancelled && !current.hasMoved && dist < 10) {
        dragStateRef.current = null;
        setDraggingCard(null);
        setOverDropZone(false);
        if (cb.isCardPlayable(current.card)) {
          cb.submitPlayCard(current.card);
        } else if (!cb.isMyTurn) {
          cb.showInvalidHint(current.card.id, 'Сейчас ход другого игрока');
        } else {
          cb.showInvalidHint(
            current.card.id,
            'Эту карту нельзя положить — не совпадает цвет или номинал',
          );
        }
        return;
      }

      // Case 2: Valid card dragged onto the discard pile -> animate snap & play
      if (droppedOnDiscard && cb.isCardPlayable(current.card)) {
        const targetX =
          discardRect!.left +
          discardRect!.width / 2 -
          (current.originLeft + current.originWidth / 2);
        const targetY =
          discardRect!.top +
          discardRect!.height / 2 -
          (current.originTop + current.originHeight / 2);

        current.returning = true;
        const overlay = dragOverlayRef.current;
        if (overlay) {
          overlay.style.transition =
            'transform 150ms cubic-bezier(0.22, 1, 0.36, 1)';
          overlay.style.transform = `translate3d(${targetX}px, ${targetY}px, 0) scale(1.04) rotate(0deg)`;
        }

        const playedCard = current.card;
        registerTimer(() => {
          dragStateRef.current = null;
          setDraggingCard(null);
          setOverDropZone(false);
          dragCallbacksRef.current.submitPlayCard(playedCard);
        }, 145);
        return;
      }

      // Case 3: Dropped on discard pile with invalid card OR dropped outside -> spring back smoothly
      current.returning = true;
      setOverDropZone(false);

      if (droppedOnDiscard && !cb.isCardPlayable(current.card)) {
        if (cb.dealingActive) {
          cb.showInvalidHint(current.card.id, 'Дождитесь окончания раздачи карт');
        } else if (!cb.isMyTurn) {
          cb.showInvalidHint(current.card.id, 'Дождитесь своего хода');
        } else if (cb.drawnPlayableCardId) {
          cb.showInvalidHint(
            current.card.id,
            'Можно сыграть только вытянутую карту или нажать «Пас»',
          );
        } else {
          cb.showInvalidHint(
            current.card.id,
            'Карта не подходит по цвету или номиналу',
          );
        }
      }

      const overlay = dragOverlayRef.current;
      if (overlay) {
        overlay.style.transition =
          'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)';
        overlay.style.transform = `translate3d(0px, 0px, 0) scale(1) rotate(${current.originAngle}deg)`;
      }

      registerTimer(() => {
        dragStateRef.current = null;
        setDraggingCard(null);
      }, 240);
    };

    const onUp = (e: PointerEvent) => finishDrag(e, false);
    const onCancel = (e: PointerEvent) => finishDrag(e, true);

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [isDragActive, registerTimer]);

  const handleCardPointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    card: UnoCard,
    originAngle: number,
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (room.status !== 'playing' || room.paused || dealingActive) return;
    if (dragStateRef.current) return;

    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const drag: ActiveDragState = {
      card,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originLeft: rect.left,
      originTop: rect.top,
      originWidth: rect.width,
      originHeight: rect.height,
      originAngle,
      hasMoved: false,
      returning: false,
    };
    dragStateRef.current = drag;
    setDraggingCard(drag);
    triggerHaptic('selection');
  };

  // Dynamic overlapping fan geometry
  const fanLayout = useMemo(() => {
    const count = visibleHand.length;
    const isDesktop = handWidth >= 600;
    const cardW = isDesktop ? 86 : 74;
    const step =
      count <= 1
        ? cardW
        : Math.min(
            cardW * 0.64,
            Math.max(15, (handWidth - cardW - 12) / (count - 1)),
          );
    const totalW = count === 0 ? 0 : cardW + step * (count - 1);
    const centerIdx = (count - 1) / 2;
    const maxAngle = Math.min(16, count * 1.6);

    return {
      count,
      cardW,
      step,
      totalW,
      centerIdx,
      maxAngle,
    };
  }, [visibleHand.length, handWidth]);

  const modeLabel =
    room.mode === 'friends'
      ? 'С друзьями'
      : room.mode === 'random'
        ? 'Онлайн-матч'
        : 'Против ботов';

  const activeTurnPlayer =
    room.players.find((p) => p.seat === room.currentTurnSeat) ?? null;

  const canCallUnoNow = Boolean(
    room.status === 'playing' &&
      !dealingActive &&
      me &&
      room.myHand.length === 1 &&
      !me.saidUno,
  );

  const inviteLinkAbsolute = resolveAbsoluteTableInviteUrl(
    room.inviteUrl,
    room.inviteToken,
  );

  const handleCopyCode = async () => {
    triggerHaptic('selection');
    try {
      await navigator.clipboard.writeText(room.roomCode);
      setCopiedCode(true);
      registerTimer(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCopyLink = async () => {
    triggerHaptic('selection');
    try {
      await navigator.clipboard.writeText(inviteLinkAbsolute);
      setCopiedLink(true);
      registerTimer(() => setCopiedLink(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleShareTelegram = async () => {
    triggerHaptic('move');
    const shared = shareTelegramUnoInvite(
      room.inviteUrl,
      room.roomCode,
      room.targetPlayerCount,
      room.inviteToken,
    );
    if (shared) return;

    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: 'PLAYX GAME · UNO',
          text: `Приглашаю тебя в UNO (${room.targetPlayerCount} игрока)! Код: ${room.roomCode}`,
          url: inviteLinkAbsolute,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await handleCopyLink();
  };

  const openPauseMenu = () => {
    triggerHaptic('selection');
    setConfirmExitInPause(false);
    setPauseMenuOpen(true);
    if (room.mode === 'bots' && room.status === 'playing' && !room.paused) {
      onSetPaused(room.roomId, true);
    }
  };

  const closePauseMenu = () => {
    triggerHaptic('selection');
    setPauseMenuOpen(false);
    setConfirmExitInPause(false);
    if (room.mode === 'bots' && room.status === 'playing' && room.paused) {
      onSetPaused(room.roomId, false);
    }
  };

  // =========================================================================
  // 1. WAITING LOBBY (Play with Friends before creator starts game)
  // =========================================================================
  if (room.status === 'waiting') {
    const canStart = room.players.length === room.targetPlayerCount;
    const neededCount = Math.max(0, room.targetPlayerCount - room.players.length);

    return (
      <div
        className="flex min-h-[100dvh] flex-col bg-gradient-to-b from-[#0a132c] via-[#070d1f] to-[#050814] text-white"
        style={{ paddingBottom: 'var(--safe-bottom)' }}
      >
        <header className="flex items-center justify-between border-b border-white/10 bg-[#081026]/90 px-4 py-3 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-2.5">
            <UnoCardIcon className="h-8 w-8" />
            <div>
              <h1 className="font-display text-base font-extrabold text-white">
                Комната UNO · {room.targetPlayerCount} игрока
              </h1>
              <p className="text-[11px] text-slate-400">
                {modeLabel} · Код {room.roomCode}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              if (isCreator) {
                onCancelRoom(room.roomId);
              } else {
                onLeaveRoom(room.roomId);
              }
            }}
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-semibold text-slate-300 hover:bg-rose-500/20 hover:text-rose-200"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{isCreator ? 'Отменить' : 'Выйти'}</span>
          </button>
        </header>

        <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-5 px-4 py-6 sm:px-6">
          {roomError && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-500/45 bg-rose-500/15 px-4 py-3 text-xs font-semibold text-rose-200"
            >
              {roomError}
            </div>
          )}

          <section className="rounded-3xl border border-emerald-400/25 bg-[#0d1730] p-5 shadow-2xl">
            <div className="flex flex-col items-center justify-between gap-4 sm:flex-row">
              <div>
                <p className="text-xs font-semibold text-slate-400">
                  Код комнаты UNO
                </p>
                <div className="mt-1 flex items-center gap-2.5">
                  <span className="font-mono-tabular text-3xl font-black tracking-widest text-white">
                    {room.roomCode}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    aria-label="Скопировать код комнаты"
                    className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-white/10 bg-[#152244] text-slate-300 hover:text-white"
                  >
                    {copiedCode ? (
                      <Check className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                <button
                  type="button"
                  onClick={handleShareTelegram}
                  className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-green-600 px-4 text-xs font-extrabold text-white shadow-lg shadow-emerald-950/60 hover:brightness-110 active:scale-[0.98]"
                >
                  <Share2 className="h-4 w-4" />
                  <span>ПРИГЛАСИТЬ ДРУЗЕЙ</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#152244] px-3.5 text-xs font-semibold text-slate-200 hover:bg-white/10"
                >
                  {copiedLink ? (
                    <>
                      <Check className="h-4 w-4 text-emerald-400" />
                      <span>Скопировано</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      <span>Ссылка</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="mt-6 border-t border-white/10 pt-5">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-emerald-400" />
                  <span className="text-sm font-bold text-white">
                    Игроки за столом
                  </span>
                </div>
                <span className="font-mono-tabular text-xs font-extrabold text-emerald-300">
                  {room.players.length} / {room.targetPlayerCount}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {Array.from({ length: room.targetPlayerCount }).map((_, idx) => {
                  const player = room.players[idx];
                  if (!player) {
                    return (
                      <div
                        key={`empty_${idx}`}
                        className="flex min-h-[62px] items-center gap-3 rounded-2xl border border-dashed border-white/15 bg-[#091126]/70 px-4 py-3 text-slate-400"
                      >
                        <div className="flex h-9 w-9 items-center justify-center rounded-full border border-dashed border-white/20 text-xs font-bold">
                          {idx + 1}
                        </div>
                        <span className="text-xs font-medium">
                          Ожидание игрока...
                        </span>
                      </div>
                    );
                  }

                  const seatIsCreator = player.playerId === room.creatorPlayerId;
                  const seatIsMe = player.playerId === currentPlayerId;
                  return (
                    <div
                      key={player.playerId}
                      className={`flex min-h-[62px] items-center justify-between gap-3 rounded-2xl border px-4 py-3 ${
                        seatIsMe
                          ? 'border-emerald-400/50 bg-emerald-600/15'
                          : 'border-white/10 bg-[#121e3b]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <PlayerAvatar
                          displayName={player.displayName}
                          avatarUrl={player.avatarUrl}
                          size="sm"
                          online={player.connected}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-sm font-bold text-white">
                              {player.displayName}
                            </p>
                            {seatIsCreator && (
                              <Crown
                                className="h-3.5 w-3.5 shrink-0 text-amber-400"
                                aria-label="Организатор"
                              />
                            )}
                          </div>
                          <p className="text-[11px] text-slate-400">
                            {seatIsMe ? 'Это вы' : `@${player.username}`}
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-semibold text-emerald-400">
                        Готов
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
              {isCreator ? (
                <>
                  <button
                    type="button"
                    disabled={!canStart || !wsConnected}
                    onClick={() => {
                      triggerHaptic('move');
                      onStartFriendsGame(room.roomId);
                    }}
                    className="flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-green-600 px-5 text-sm font-extrabold text-white shadow-lg shadow-emerald-950/50 transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    <span>
                      {canStart
                        ? 'НАЧАТЬ ИГРУ'
                        : `Ожидаем ещё ${neededCount} ${
                            neededCount === 1 ? 'игрока' : 'игроков'
                          }`}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      onCancelRoom(room.roomId);
                    }}
                    className="flex min-h-[50px] items-center justify-center rounded-2xl border border-white/12 bg-[#152244] px-5 text-xs font-bold text-slate-300 hover:bg-rose-500/20 hover:text-rose-200"
                  >
                    Отменить комнату
                  </button>
                </>
              ) : (
                <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-slate-300">
                    {canStart
                      ? 'Все места заняты — организатор может запускать игру!'
                      : `Ждём подключения ещё ${neededCount} ${
                          neededCount === 1 ? 'игрока' : 'игроков'
                        }...`}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      onLeaveRoom(room.roomId);
                    }}
                    className="flex min-h-[44px] items-center justify-center rounded-xl border border-white/12 bg-[#152244] px-4 text-xs font-bold text-slate-200 hover:bg-rose-500/20"
                  >
                    Покинуть стол
                  </button>
                </div>
              )}
            </div>
          </section>
        </main>
      </div>
    );
  }

  // =========================================================================
  // 2. ACTIVE & FINISHED UNO TABLE (Dark Navy BG + Large Dark Green Table)
  // =========================================================================
  const humanPlayersInRoom = room.players.filter((p) => !p.isBot);
  const totalHumansInRoom = humanPlayersInRoom.length;
  const myVotedRematch = room.rematchVotes.includes(currentPlayerId);
  const rematchInitiator =
    room.rematchVotes.length > 0
      ? room.players.find((p) => p.playerId === room.rematchVotes[0]) ?? null
      : null;
  const rematchPendingClick = rematchLockedSeq === room.matchSeq;
  const rematchButtonDisabled =
    !wsConnected ||
    myVotedRematch ||
    rematchPendingClick ||
    Boolean(room.rematchDeclinedBy);

  const winnerEntry =
    room.results.find((r) => r.playerId === room.winnerPlayerId) ??
    room.results[0] ??
    null;
  const winnerPlayerObj =
    room.players.find((p) => p.playerId === room.winnerPlayerId) ?? null;

  const renderOpponentSeat = (opp: UnoClientPlayer, compact = false) => {
    const isOppTurn =
      room.status === 'playing' &&
      !dealingActive &&
      room.currentTurnSeat === opp.seat;
    const isThinking = room.thinkingSeat === opp.seat;
    const shownCount = dealingActive
      ? Math.min(opp.cardCount, dealtSeatCounts[opp.seat] ?? 0)
      : opp.cardCount;
    const visibleBacks = Math.min(compact ? 4 : 6, Math.max(0, shownCount));

    return (
      <div
        key={opp.playerId}
        ref={(node) => {
          if (node) seatRefs.current.set(opp.seat, node);
          else seatRefs.current.delete(opp.seat);
        }}
        className={`relative flex flex-col items-center rounded-2xl border px-2.5 py-2 text-center transition-all sm:px-3.5 sm:py-2.5 ${
          isOppTurn
            ? 'border-amber-300 bg-[#0b2347]/95 shadow-[0_0_20px_rgba(251,191,36,0.3)]'
            : 'border-white/12 bg-[#081229]/85'
        }`}
      >
        <div className="relative">
          <div
            className={`rounded-full p-0.5 ${
              isOppTurn ? 'ring-2 ring-amber-400' : ''
            }`}
          >
            <PlayerAvatar
              displayName={opp.displayName}
              avatarUrl={opp.avatarUrl}
              size="sm"
              online={opp.connected}
            />
          </div>
          <span
            className="font-mono-tabular absolute -right-1.5 -bottom-1 flex h-5 min-w-[20px] items-center justify-center rounded-full border border-white/25 bg-[#0f172a] px-1 text-[10px] font-black text-white shadow"
            aria-label={`Карт: ${shownCount}`}
          >
            {shownCount}
          </span>
        </div>

        <div className="mt-1.5 flex max-w-[110px] items-center justify-center gap-1">
          <span className="truncate text-[11px] font-bold text-white sm:text-xs">
            {opp.displayName}
          </span>
          {opp.isBot && (
            <Bot
              className="h-3 w-3 shrink-0 text-sky-300"
              aria-label="Бот"
            />
          )}
        </div>

        {/* Opponent mini card backs fanned cleanly */}
        <div className="mt-1.5 flex items-center justify-center -space-x-3.5 py-0.5">
          {Array.from({ length: visibleBacks }).map((_, idx) => (
            <div
              key={idx}
              style={{
                transform: `rotate(${(idx - (visibleBacks - 1) / 2) * 5}deg)`,
              }}
            >
              <UnoCardBack size="xs" />
            </div>
          ))}
        </div>

        {/* Dynamic UNO status / catch button / turn timer */}
        <div className="mt-1 flex min-h-[20px] items-center justify-center">
          {opp.saidUno && shownCount === 1 ? (
            <span className="rounded-md bg-rose-600 px-2 py-0.5 font-display text-[10px] font-black tracking-wide text-white shadow">
              UNO!
            </span>
          ) : opp.unoCatchable && room.status === 'playing' && !dealingActive ? (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('capture');
                onCatchUno(room.roomId, opp.seat);
              }}
              className="animate-uno-pulse min-h-[28px] rounded-lg bg-rose-600 px-2 text-[10px] font-extrabold text-white shadow-md hover:bg-rose-500"
            >
              ПОЙМАТЬ (+2)!
            </button>
          ) : isThinking ? (
            <span className="text-[10px] font-semibold text-amber-200">
              думает...
            </span>
          ) : isOppTurn ? (
            <span className="font-mono-tabular text-[10px] font-bold text-amber-300">
              ход · {secondsLeft}с
            </span>
          ) : (
            <span className="font-mono-tabular text-[10px] text-slate-400">
              {shownCount} {getCardPluralRu(shownCount)}
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className="relative flex min-h-[100dvh] flex-col overflow-hidden bg-gradient-to-b from-[#0a132c] via-[#070d1f] to-[#050814] text-white select-none"
      style={{ paddingBottom: 'var(--safe-bottom)' }}
    >
      {/* Top Bar: Pause Button in Top-Left, Mode Info Center, Sound in Top-Right */}
      <header className="relative z-20 flex items-center justify-between px-3 pt-2.5 pb-1.5 sm:px-6 sm:pt-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={openPauseMenu}
            aria-label="Пауза"
            className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl border border-white/15 bg-[#0e1936]/90 text-white shadow-md backdrop-blur-sm transition-transform hover:bg-[#162652] active:scale-95"
          >
            <Pause className="h-5 w-5" />
          </button>

          <div className="flex flex-col">
            <div className="flex items-center gap-1.5">
              <UnoCardIcon className="h-5 w-5" />
              <span className="font-display text-sm font-extrabold tracking-tight text-white">
                UNO
              </span>
              <span className="text-xs text-slate-400">· {modeLabel}</span>
            </div>
            {!wsConnected && (
              <span className="text-[11px] font-semibold text-amber-300">
                Переподключение...
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {room.status === 'playing' && (
            <div className="font-mono-tabular flex items-center gap-1 rounded-xl border border-white/10 bg-[#0e1936]/90 px-2.5 py-1.5 text-xs font-bold text-slate-200">
              <Clock className="h-3.5 w-3.5 text-amber-300" />
              <span className={secondsLeft <= 8 ? 'text-rose-400' : ''}>
                {room.paused ? 'Пауза' : `${secondsLeft}с`}
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={onToggleSound}
            aria-label={soundEnabled ? 'Выключить звук' : 'Включить звук'}
            className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl border border-white/15 bg-[#0e1936]/90 text-slate-200 shadow-md hover:text-white active:scale-95"
          >
            {soundEnabled ? (
              <Volume2 className="h-4 w-4" />
            ) : (
              <VolumeX className="h-4 w-4 text-slate-500" />
            )}
          </button>
        </div>
      </header>

      {/* Error Toast */}
      {roomError && (
        <div className="relative z-20 mx-auto w-full max-w-4xl px-3 sm:px-6" role="alert">
          <div className="rounded-xl border border-rose-500/45 bg-rose-500/20 px-3.5 py-2 text-center text-xs font-semibold text-rose-200">
            {roomError}
          </div>
        </div>
      )}

      {/* Main Arena: Large Dark Green Table + Bottom Player Hand Fan */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-between gap-2 px-2.5 pt-1 pb-2 sm:gap-3 sm:px-6 sm:pb-4">
        {/* DARK GREEN FELT PLAYING TABLE WITH ROUNDED CORNERS */}
        <section
          aria-label="Игровой стол UNO"
          className="relative flex flex-1 flex-col justify-between rounded-[32px] border-[4px] border-[#1f754d] bg-[radial-gradient(ellipse_at_center,#176841_0%,#0e462b_62%,#072919_100%)] px-3 py-3 shadow-[inset_0_0_60px_rgba(0,0,0,0.58),0_18px_45px_rgba(0,0,0,0.6)] sm:rounded-[40px] sm:px-6 sm:py-5"
        >
          {/* Subtle inner felt table line */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-2.5 rounded-[24px] border border-emerald-200/15 sm:inset-3.5 sm:rounded-[30px]"
          />

          {/* OPPONENTS AROUND TOP / SIDES OF TABLE */}
          {orderedOpponents.length === 1 && (
            <div className="relative z-10 flex justify-center">
              {renderOpponentSeat(orderedOpponents[0])}
            </div>
          )}

          {orderedOpponents.length === 2 && (
            <div className="relative z-10 grid grid-cols-2 gap-3 sm:mx-auto sm:w-full sm:max-w-xl sm:gap-8">
              <div className="flex justify-start sm:justify-center">
                {renderOpponentSeat(orderedOpponents[0])}
              </div>
              <div className="flex justify-end sm:justify-center">
                {renderOpponentSeat(orderedOpponents[1])}
              </div>
            </div>
          )}

          {orderedOpponents.length >= 3 && (
            <div className="relative z-10 grid grid-cols-3 items-start gap-1.5 sm:gap-4">
              <div className="flex justify-start sm:mt-4">
                {renderOpponentSeat(orderedOpponents[0], true)}
              </div>
              <div className="flex justify-center">
                {renderOpponentSeat(orderedOpponents[1], true)}
              </div>
              <div className="flex justify-end sm:mt-4">
                {renderOpponentSeat(orderedOpponents[2], true)}
              </div>
            </div>
          )}

          {/* CENTER OF TABLE: Draw Pile, Discard Pile Drop Zone, Active Color & Direction */}
          <div className="relative z-10 my-auto flex flex-col items-center justify-center py-2 sm:py-3">
            {/* Active Color & Direction Strip */}
            <div className="mb-3 flex flex-wrap items-center justify-center gap-3 rounded-full bg-black/30 px-4 py-1.5 text-xs ring-1 ring-white/15 backdrop-blur-sm">
              <div className="flex items-center gap-2">
                <span
                  className={`h-3.5 w-3.5 rounded-full shadow-md ring-2 ring-white/70 ${UNO_COLOR_DOT_CLASS[room.activeColor]}`}
                  aria-hidden="true"
                />
                <span className="font-bold text-white">
                  Цвет: {UNO_COLOR_LABELS_RU[room.activeColor]}
                </span>
              </div>
              <span className="text-white/30" aria-hidden="true">
                ·
              </span>
              <div className="flex items-center gap-1.5 text-emerald-100">
                {room.direction === 1 ? (
                  <RotateCw className="h-3.5 w-3.5 text-amber-300" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5 text-amber-300" />
                )}
                <span className="font-medium">
                  {room.direction === 1 ? 'По часовой' : 'Против часовой'}
                </span>
              </div>
            </div>

            {/* Central Draw Pile + Discard Pile */}
            <div className="flex items-center justify-center gap-6 sm:gap-12">
              {/* Draw Pile (stacked effect) */}
              <div className="flex flex-col items-center gap-1.5">
                <div ref={drawPileRef} className="relative">
                  <div
                    aria-hidden="true"
                    className="absolute -top-1 -left-1 h-full w-full rounded-2xl border border-white/30 bg-[#0d1426]"
                  />
                  <UnoCardBack
                    size="lg"
                    label={`${room.drawPileCount}`}
                    disabled={
                      !isMyTurn ||
                      Boolean(room.drawnPlayableCardId) ||
                      Boolean(room.wild4Challenge)
                    }
                    onClick={
                      isMyTurn &&
                      !room.drawnPlayableCardId &&
                      !room.wild4Challenge
                        ? () => {
                            if (inFlightTurnSeqRef.current === room.turnSeq) return;
                            triggerHaptic('move');
                            inFlightTurnSeqRef.current = room.turnSeq;
                            onDrawCard(room.roomId, room.turnSeq);
                          }
                        : undefined
                    }
                    className={
                      isMyTurn &&
                      !room.drawnPlayableCardId &&
                      !room.wild4Challenge
                        ? 'ring-2 ring-amber-300/90'
                        : ''
                    }
                  />
                </div>
                <span className="text-[11px] font-semibold text-emerald-100/80">
                  Колода
                </span>
              </div>

              {/* Discard Pile + Finger Drop Target */}
              <div className="flex flex-col items-center gap-1.5">
                <div
                  ref={discardZoneRef}
                  className={`relative rounded-2xl p-1 transition-all duration-150 ${
                    overDropZone
                      ? 'scale-105 ring-4 ring-amber-300 bg-white/15'
                      : draggingCard && isCardPlayable(draggingCard.card)
                        ? 'ring-2 ring-dashed ring-white/60 bg-white/5'
                        : `ring-2 ${UNO_COLOR_BORDER_GLOW[room.activeColor]}`
                  }`}
                  style={{
                    boxShadow: overDropZone
                      ? `0 0 28px ${UNO_COLOR_RING_HEX[room.activeColor]}`
                      : undefined,
                  }}
                >
                  {dealtDiscardVisible && room.topCard ? (
                    <div
                      key={room.topCard.id}
                      className="animate-uno-card relative"
                    >
                      <UnoCardView card={room.topCard} size="lg" />
                    </div>
                  ) : (
                    <div className="flex h-[118px] w-[82px] items-center justify-center rounded-2xl border-2 border-dashed border-white/25 bg-black/25 text-center text-[10px] font-bold text-white/60 sm:h-[136px] sm:w-[96px]">
                      Сброс
                    </div>
                  )}

                  {draggingCard && isCardPlayable(draggingCard.card) && (
                    <span className="pointer-events-none absolute -bottom-2.5 left-1/2 -translate-x-1/2 rounded-full bg-amber-300 px-2 py-0.5 text-[9px] font-black whitespace-nowrap text-slate-950 shadow">
                      {overDropZone ? 'Отпустите!' : 'Сюда'}
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-semibold text-emerald-100/80">
                  Сброс ({room.discardPileCount})
                </span>
              </div>
            </div>

            {/* Live Action & Drag Feedback Line */}
            <div className="mt-3 min-h-[24px] max-w-md px-2 text-center">
              {invalidToast ? (
                <p className="rounded-xl bg-rose-950/90 px-3 py-1 text-xs font-bold text-rose-200 ring-1 ring-rose-400/50">
                  {invalidToast}
                </p>
              ) : (
                <p className="text-xs leading-snug font-semibold text-emerald-50/90">
                  {dealingActive ? 'Раздаём карты игрокам...' : room.lastActionText}
                </p>
              )}
              {room.wild4Challenge && room.wild4Challenge.targetSeat !== mySeat && (
                <p className="mt-1 text-xs font-bold text-amber-300">
                  Ожидаем решение {room.wild4Challenge.targetName} по +4...
                </p>
              )}
            </div>
          </div>

          {/* BOTTOM INSIDE GREEN TABLE: Your Seat + Turn + UNO! / Pass */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              {me && (
                <div
                  className={`rounded-full p-0.5 ${
                    isMyTurn ? 'ring-2 ring-amber-300' : ''
                  }`}
                >
                  <PlayerAvatar
                    displayName={me.displayName}
                    avatarUrl={me.avatarUrl}
                    size="sm"
                    online={me.connected}
                  />
                </div>
              )}
              <div className="flex flex-col">
                <span
                  className={`text-xs font-extrabold ${
                    isMyTurn ? 'text-amber-300' : 'text-emerald-100/80'
                  }`}
                >
                  {dealingActive
                    ? 'Раздача карт...'
                    : isMyTurn
                      ? 'Ваш ход · перетяните карту на сброс'
                      : `Ходит: ${activeTurnPlayer?.displayName ?? '—'}`}
                </span>
                <span className="font-mono-tabular text-[11px] text-emerald-200/75">
                  На руках: {visibleHand.length}{' '}
                  {getCardPluralRu(visibleHand.length)}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {isMyTurn && room.drawnPlayableCardId && (
                <button
                  type="button"
                  onClick={() => {
                    if (inFlightTurnSeqRef.current === room.turnSeq) return;
                    triggerHaptic('selection');
                    inFlightTurnSeqRef.current = room.turnSeq;
                    onPassTurn(room.roomId, room.turnSeq);
                  }}
                  className="min-h-[42px] rounded-xl border border-amber-300/60 bg-amber-400 px-3.5 text-xs font-extrabold text-slate-950 shadow-md hover:brightness-105 active:scale-95"
                >
                  Пас
                </button>
              )}

              {/* Big Glowing UNO! button */}
              <button
                type="button"
                disabled={!canCallUnoNow}
                onClick={() => {
                  if (!canCallUnoNow) return;
                  triggerHaptic('king');
                  onCallUno(room.roomId);
                }}
                className={`min-h-[42px] rounded-xl px-4 font-display text-sm font-black tracking-wide transition-all ${
                  canCallUnoNow
                    ? 'animate-uno-pulse bg-gradient-to-r from-rose-500 via-red-600 to-amber-500 text-white shadow-lg shadow-rose-950/70 ring-2 ring-amber-300 hover:brightness-110 active:scale-95'
                    : me?.saidUno && room.myHand.length === 1
                      ? 'border border-emerald-300/50 bg-emerald-500/25 text-emerald-200'
                      : 'border border-white/15 bg-black/35 text-white/45'
                }`}
              >
                {me?.saidUno && room.myHand.length === 1 ? 'UNO ✓' : 'UNO!'}
              </button>
            </div>
          </div>
        </section>

        {/* PLAYER CARDS: OVERLAPPING FAN LAYOUT AT BOTTOM */}
        <section
          ref={handFanRef}
          aria-label="Ваши карты UNO"
          className="relative z-20 flex h-[142px] w-full items-end justify-center overflow-visible pt-4 pb-1 sm:h-[164px]"
          style={{ touchAction: 'none' }}
        >
          {visibleHand.length > 0 ? (
            <div
              className="relative h-full"
              style={{ width: `${fanLayout.totalW}px` }}
            >
              {visibleHand.map((card, idx) => {
                const playable = isCardPlayable(card);
                const dimmed = Boolean(isMyTurn && !playable);
                const isBeingDragged = draggingCard?.card.id === card.id;
                const isShaking = shakeCardId === card.id;

                const offset = idx - fanLayout.centerIdx;
                const angleDeg =
                  fanLayout.count > 1 && fanLayout.centerIdx > 0
                    ? (offset / fanLayout.centerIdx) * fanLayout.maxAngle
                    : 0;
                const arcRatio =
                  fanLayout.centerIdx > 0
                    ? Math.abs(offset) / fanLayout.centerIdx
                    : 0;
                const arcY = Math.pow(arcRatio, 1.55) * 14;
                const playableLift = playable ? -14 : 0;
                const leftPx = idx * fanLayout.step;

                return (
                  <div
                    key={card.id}
                    onPointerDown={(e) => handleCardPointerDown(e, card, angleDeg)}
                    role="button"
                    tabIndex={0}
                    aria-label={`Карта ${card.color} ${card.value}`}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (playable) submitPlayCard(card);
                      }
                    }}
                    className={`absolute bottom-1 cursor-grab select-none focus-visible:outline-none active:cursor-grabbing ${
                      isShaking ? 'animate-uno-shake' : ''
                    } ${isBeingDragged ? 'opacity-0' : 'opacity-100'}`}
                    style={{
                      left: `${leftPx}px`,
                      zIndex: playable ? 30 + idx : 10 + idx,
                      touchAction: 'none',
                      transform: `translate3d(0, ${arcY + playableLift}px, 0) rotate(${angleDeg}deg)`,
                      transformOrigin: 'center bottom',
                      transition: 'transform 160ms cubic-bezier(0.16, 1, 0.3, 1)',
                    }}
                  >
                    <UnoCardView
                      card={card}
                      size="md"
                      playable={playable}
                      dimmed={dimmed}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="mb-6 text-xs font-semibold text-slate-400">
              {dealingActive ? 'Раздача карт...' : 'У вас не осталось карт'}
            </p>
          )}
        </section>
      </main>

      {/* GPU COMPOSITOR OVERLAY: FLYING DEAL / DRAW / PLAY CARDS */}
      {flightCards.length > 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-40 overflow-hidden"
        >
          {flightCards.map((fc) => (
            <div
              key={fc.id}
              className="fixed top-0 left-0"
              style={{
                transform: fc.active
                  ? `translate3d(${fc.toX}px, ${fc.toY}px, 0) scale(0.92) rotate(0deg)`
                  : `translate3d(${fc.fromX}px, ${fc.fromY}px, 0) scale(0.75) rotate(${fc.rotation}deg)`,
                transition: 'transform 230ms cubic-bezier(0.22, 1, 0.36, 1)',
                willChange: 'transform',
              }}
            >
              {fc.card ? (
                <UnoCardView card={fc.card} size="sm" />
              ) : (
                <UnoCardBack size="sm" />
              )}
            </div>
          ))}
        </div>
      )}

      {/* GPU COMPOSITOR OVERLAY: ACTIVE DRAGGED CARD UNDER FINGER */}
      {draggingCard && (
        <div
          ref={dragOverlayRef}
          aria-hidden="true"
          className="pointer-events-none fixed z-50"
          style={{
            left: `${draggingCard.originLeft}px`,
            top: `${draggingCard.originTop}px`,
            transform: `translate3d(0px, 0px, 0) scale(1.06) rotate(${draggingCard.originAngle}deg)`,
            transformOrigin: 'center center',
            willChange: 'transform',
          }}
        >
          <UnoCardView
            card={draggingCard.card}
            size="md"
            playable={isCardPlayable(draggingCard.card)}
          />
        </div>
      )}

      {/* PAUSE MODAL (Triggered by top-left Pause button) */}
      {pauseMenuOpen && room.status === 'playing' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="uno-pause-title"
          onClick={closePauseMenu}
        >
          <div
            className="animate-modal-enter w-full max-w-sm rounded-3xl border border-white/15 bg-[#0c1631] p-6 text-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2
              id="uno-pause-title"
              className="font-display text-xl font-extrabold text-white"
            >
              Пауза · UNO
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {room.mode === 'bots'
                ? 'Таймер партии с ботами остановлен.'
                : 'В сетевой игре таймер других игроков продолжает идти.'}
            </p>

            <div className="mt-5 space-y-2.5">
              <button
                type="button"
                onClick={closePauseMenu}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-green-600 px-5 text-sm font-extrabold text-white shadow-lg hover:brightness-110 active:scale-[0.98]"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Продолжить игру</span>
              </button>

              <button
                type="button"
                onClick={onToggleSound}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-white/12 bg-[#13224a] px-5 text-xs font-bold text-slate-200 hover:bg-white/10"
              >
                {soundEnabled ? (
                  <>
                    <Volume2 className="h-4 w-4 text-emerald-400" />
                    <span>Звук: Включён</span>
                  </>
                ) : (
                  <>
                    <VolumeX className="h-4 w-4 text-slate-400" />
                    <span>Звук: Выключен</span>
                  </>
                )}
              </button>

              {confirmExitInPause ? (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setPauseMenuOpen(false);
                      onLeaveRoom(room.roomId);
                    }}
                    className="min-h-[44px] rounded-xl bg-rose-600 text-xs font-extrabold text-white hover:bg-rose-500"
                  >
                    Выйти точно
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmExitInPause(false)}
                    className="min-h-[44px] rounded-xl border border-white/12 bg-[#13224a] text-xs font-bold text-slate-300"
                  >
                    Отмена
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmExitInPause(true)}
                  className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-5 text-xs font-bold text-rose-200 hover:bg-rose-500/20"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Выйти в меню</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* WILD COLOR PICKER MODAL */}
      {pendingWildCard && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="uno-color-picker-title"
          onClick={() => setPendingWildCard(null)}
        >
          <div
            className="animate-modal-enter w-full max-w-sm rounded-3xl border border-white/15 bg-[#0c1631] p-5 text-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2
              id="uno-color-picker-title"
              className="font-display text-lg font-extrabold text-white"
            >
              Выберите новый цвет
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {pendingWildCard.value === 'wild4'
                ? 'Дикая +4: следующий игрок возьмёт 4 карты или оспорит блеф.'
                : 'Следующие карты должны соответствовать выбранному цвету.'}
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3">
              {UNO_COLORS.map((c) => {
                const st = COLOR_PICKER_STYLES[c];
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => handlePickWildColor(c)}
                    className={`flex min-h-[64px] items-center justify-center rounded-2xl bg-gradient-to-br font-display text-sm font-black shadow-lg ring-2 ring-transparent transition-transform active:scale-95 ${st.bg} ${st.ring}`}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setPendingWildCard(null)}
              className="mt-4 min-h-[42px] w-full rounded-xl border border-white/10 bg-[#13224a] text-xs font-semibold text-slate-300 hover:bg-white/10"
            >
              Отмена
            </button>
          </div>
        </div>
      )}

      {/* WILD +4 BLUFF CHALLENGE MODAL (Shown strictly to targeted seat) */}
      {room.status === 'playing' &&
        room.wild4Challenge &&
        room.wild4Challenge.targetSeat === mySeat && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="uno-wild4-challenge-title"
          >
            <div className="animate-modal-enter w-full max-w-md rounded-3xl border border-amber-400/40 bg-[#0c1631] p-6 text-center shadow-2xl">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-300">
                <ShieldAlert className="h-7 w-7" />
              </div>

              <h2
                id="uno-wild4-challenge-title"
                className="font-display mt-3 text-xl font-extrabold text-white"
              >
                {room.wild4Challenge.playedByName} сыграл Дикая +4!
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-slate-300">
                Выбран цвет:{' '}
                <strong className="text-white">
                  {UNO_COLOR_LABELS_RU[room.wild4Challenge.chosenColor]}
                </strong>
                . Если у соперника был{' '}
                <strong className="text-white">
                  {UNO_COLOR_LABELS_RU[room.wild4Challenge.previousColor]}
                </strong>
                , он возьмёт 4 карты вместо вас. Если блефа не было — вы возьмёте 6 карт.
              </p>

              <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('move');
                    onRespondWild4Challenge(room.roomId, false);
                  }}
                  className="flex min-h-[48px] items-center justify-center rounded-2xl border border-white/15 bg-[#13224a] px-4 text-xs font-extrabold text-white hover:bg-white/10"
                >
                  Принять (+4 карты)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('capture');
                    onRespondWild4Challenge(room.roomId, true);
                  }}
                  className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-600 px-4 text-xs font-extrabold text-slate-950 shadow-lg hover:brightness-110"
                >
                  <AlertTriangle className="h-4 w-4" />
                  <span>Оспорить блеф</span>
                </button>
              </div>
            </div>
          </div>
        )}

      {/* ===================================================================== */}
      {/* 3. VICTORY SCREEN + CONFETTI + SINGLE REMATCH BUTTON (Shown once)     */}
      {/* ===================================================================== */}
      {room.status === 'finished' && (
        <>
          <UnoConfetti active />
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#040814]/85 p-4 backdrop-blur-md"
            role="dialog"
            aria-modal="true"
            aria-labelledby="uno-finish-title"
          >
            <div className="animate-modal-enter max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-[28px] border border-amber-400/35 bg-gradient-to-b from-[#0f1d3e] via-[#0a142d] to-[#070d1f] p-6 shadow-2xl">
              {/* Large Golden First-Place Medal + Winner Avatar */}
              <div className="flex flex-col items-center text-center">
                <div className="relative flex flex-col items-center">
                  <div className="animate-uno-medal relative flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-amber-200 via-amber-400 to-amber-600 p-1 shadow-[0_0_35px_rgba(251,191,36,0.45)]">
                    <div className="flex h-full w-full flex-col items-center justify-center rounded-full border-2 border-amber-100/70 bg-gradient-to-b from-amber-300 to-amber-600 text-slate-950">
                      <Medal className="h-9 w-9" strokeWidth={2.4} />
                      <span className="font-display -mt-0.5 text-xs font-black">
                        1 МЕСТО
                      </span>
                    </div>
                  </div>
                  {winnerPlayerObj && (
                    <div className="-mt-4 rounded-full border-2 border-amber-300 bg-[#0a142d] p-0.5 shadow-lg">
                      <PlayerAvatar
                        displayName={winnerPlayerObj.displayName}
                        avatarUrl={winnerPlayerObj.avatarUrl}
                        size="md"
                        online
                      />
                    </div>
                  )}
                </div>

                <h2
                  id="uno-finish-title"
                  className="font-display mt-3 text-2xl font-black text-white"
                >
                  {room.winnerPlayerId === currentPlayerId
                    ? 'Победа в UNO!'
                    : `Победил ${room.winnerName ?? 'игрок'}`}
                </h2>
                <p className="mt-1 text-xs text-slate-300">
                  {winnerEntry ? (
                    <>
                      Награда чемпиона:{' '}
                      <span className="font-bold text-amber-300">
                        +{winnerEntry.pointsEarned} очков
                      </span>
                    </>
                  ) : null}
                  {' · '}Длительность {formatDurationMmSs(room.durationSec)}
                </p>
              </div>

              {/* Player Rankings, Remaining Cards, Scores & Rewards */}
              <div className="mt-5 divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/12 bg-[#070e21]/90">
                {room.results.map((r) => {
                  const isMe = r.playerId === currentPlayerId;
                  const playerObj = room.players.find(
                    (p) => p.playerId === r.playerId,
                  );
                  return (
                    <div
                      key={r.playerId}
                      className={`flex items-center justify-between gap-2.5 px-3.5 py-3 ${
                        r.placement === 1
                          ? 'bg-amber-400/10'
                          : isMe
                            ? 'bg-sky-500/10'
                            : ''
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`font-mono-tabular flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-black ${
                            r.placement === 1
                              ? 'bg-amber-400 text-slate-950'
                              : r.placement === 2
                                ? 'bg-slate-300 text-slate-950'
                                : 'bg-white/10 text-slate-300'
                          }`}
                        >
                          {r.placement}
                        </span>
                        {playerObj && (
                          <PlayerAvatar
                            displayName={playerObj.displayName}
                            avatarUrl={playerObj.avatarUrl}
                            size="sm"
                            online={playerObj.connected}
                          />
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-white">
                            {r.displayName} {isMe ? '(Вы)' : ''}
                          </p>
                          <p className="font-mono-tabular text-[11px] text-slate-400">
                            Карт осталось: {r.remainingCards}
                          </p>
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <p className="font-mono-tabular flex items-center justify-end gap-1 text-xs font-extrabold text-amber-300">
                          <Award className="h-3.5 w-3.5" />+{r.pointsEarned} очк.
                        </p>
                        {r.ratingDelta !== 0 && !r.isBot && (
                          <p
                            className={`font-mono-tabular text-[11px] font-bold ${
                              r.ratingDelta > 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                            }`}
                          >
                            {r.ratingDelta > 0
                              ? `+${r.ratingDelta}`
                              : r.ratingDelta}{' '}
                            рейтинг
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Multiplayer Rematch Status / Reject Notification */}
              {room.mode !== 'bots' && room.rematchDeclinedBy && (
                <div
                  role="status"
                  className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2.5 text-center text-xs font-semibold text-rose-200"
                >
                  {room.rematchDeclinedBy} отклонил реванш
                </div>
              )}

              {room.mode !== 'bots' &&
                !room.rematchDeclinedBy &&
                room.rematchVotes.length > 0 &&
                !myVotedRematch &&
                rematchInitiator && (
                  <p className="mt-4 text-center text-xs font-semibold text-emerald-300">
                    {rematchInitiator.displayName} предлагает сыграть ещё раз
                  </p>
                )}

              {/* SINGLE REMATCH BUTTON + SINGLE MENU BUTTON */}
              <div className="mt-4 space-y-2.5">
                {!room.rematchDeclinedBy && (
                  <button
                    type="button"
                    disabled={rematchButtonDisabled}
                    onClick={() => {
                      if (rematchButtonDisabled) return;
                      triggerHaptic('move');
                      setRematchLockedSeq(room.matchSeq);
                      onOfferRematch(room.roomId);
                    }}
                    className="flex min-h-[50px] w-full items-center justify-center rounded-2xl bg-gradient-to-r from-emerald-500 to-green-600 px-5 text-sm font-extrabold text-white shadow-lg shadow-emerald-950/60 transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <span>
                      {room.mode !== 'bots' && (myVotedRematch || rematchPendingClick)
                        ? `Ожидание соперников (${Math.max(1, room.rematchVotes.length)} / ${totalHumansInRoom})`
                        : room.mode !== 'bots' && room.rematchVotes.length > 0
                          ? `Принять реванш (${room.rematchVotes.length} / ${totalHumansInRoom})`
                          : 'Реванш'}
                    </span>
                  </button>
                )}

                {room.mode !== 'bots' &&
                  !room.rematchDeclinedBy &&
                  room.rematchVotes.length > 0 &&
                  !myVotedRematch && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('selection');
                        onDeclineRematch(room.roomId);
                      }}
                      className="flex min-h-[42px] w-full items-center justify-center rounded-2xl border border-rose-500/35 bg-rose-500/15 px-5 text-xs font-bold text-rose-200 hover:bg-rose-500/25"
                    >
                      Отклонить предложение
                    </button>
                  )}

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    onExitToHome();
                  }}
                  className="flex min-h-[46px] w-full items-center justify-center rounded-2xl border border-white/15 bg-[#13224a] px-5 text-xs font-bold text-slate-200 hover:bg-white/10"
                >
                  В меню
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
