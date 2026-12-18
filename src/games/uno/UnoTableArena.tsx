import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Clock,
  Copy,
  Crown,
  LogOut,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Share2,
  ShieldAlert,
  Trophy,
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
  UnoCardBack,
  UnoCardIcon,
  UnoCardView,
} from './UnoCardView';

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
  onExitToHome: () => void;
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
  onExitToHome,
}: UnoTableArenaProps) {
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);
  const [pendingWildCard, setPendingWildCard] = useState<UnoCard | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(35);

  const clockOffsetRef = useRef<number>(0);
  const prevTurnSeqRef = useRef<number>(room.turnSeq);
  const prevStatusRef = useRef<string>(room.status);

  useEffect(() => {
    clockOffsetRef.current = room.serverTimeMs - Date.now();
  }, [room.serverTimeMs]);

  useEffect(() => {
    if (room.status !== 'playing' || !room.turnStartedAt) {
      setSecondsLeft(Math.ceil(room.turnDurationMs / 1000));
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
  }, [room.status, room.turnStartedAt, room.turnDurationMs]);

  // Clear pending wild color modal if turn changes or game ends
  useEffect(() => {
    if (
      room.status !== 'playing' ||
      room.currentTurnSeat !== room.mySeat ||
      room.wild4Challenge !== null
    ) {
      setPendingWildCard(null);
    }
  }, [room.status, room.currentTurnSeat, room.mySeat, room.wild4Challenge]);

  // Audio feedback for UNO transitions
  useEffect(() => {
    if (prevStatusRef.current !== room.status && room.status === 'finished') {
      const won = room.winnerPlayerId === currentPlayerId;
      playGameSound(won ? 'win' : 'lose');
      triggerHaptic(won ? 'victory' : 'defeat');
    } else if (prevTurnSeqRef.current !== room.turnSeq && room.status === 'playing') {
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
    }
    prevTurnSeqRef.current = room.turnSeq;
    prevStatusRef.current = room.status;
  }, [room.turnSeq, room.status, room.lastActionType, room.winnerPlayerId, currentPlayerId]);

  const mySeat = room.mySeat;
  const me: UnoClientPlayer | null =
    mySeat !== null
      ? room.players.find((p) => p.seat === mySeat) ?? null
      : null;
  const isCreator = room.creatorPlayerId === currentPlayerId;
  const isMyTurn =
    room.status === 'playing' &&
    mySeat !== null &&
    room.currentTurnSeat === mySeat;

  // Arrange opponents clockwise starting right after mySeat
  const orderedOpponents: UnoClientPlayer[] = (() => {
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
  })();

  const modeLabel =
    room.mode === 'friends'
      ? 'С друзьями'
      : room.mode === 'random'
        ? 'Онлайн-матч'
        : 'Против ботов';

  const activeTurnPlayer =
    room.players.find((p) => p.seat === room.currentTurnSeat) ?? null;

  const inviteLinkAbsolute = resolveAbsoluteTableInviteUrl(
    room.inviteUrl,
    room.inviteToken,
  );

  const handleCopyCode = async () => {
    triggerHaptic('selection');
    try {
      await navigator.clipboard.writeText(room.roomCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCopyLink = async () => {
    triggerHaptic('selection');
    try {
      await navigator.clipboard.writeText(inviteLinkAbsolute);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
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

  const handleCardTap = (card: UnoCard) => {
    if (!isMyTurn || room.wild4Challenge) return;
    if (room.drawnPlayableCardId && card.id !== room.drawnPlayableCardId) return;
    if (!room.drawnPlayableCardId && room.topCard) {
      if (!canPlayUnoCard(card, room.topCard, room.activeColor)) return;
    }

    triggerHaptic('move');
    if (card.color === 'wild') {
      setPendingWildCard(card);
      return;
    }
    onPlayCard(room.roomId, card.id, undefined, room.turnSeq);
  };

  const handlePickWildColor = (color: UnoColor) => {
    if (!pendingWildCard) return;
    triggerHaptic('capture');
    const cardId = pendingWildCard.id;
    setPendingWildCard(null);
    onPlayCard(room.roomId, cardId, color, room.turnSeq);
  };

  const canCallUnoNow = Boolean(
    room.status === 'playing' &&
      me &&
      room.myHand.length === 1 &&
      !me.saidUno,
  );

  // =========================================================================
  // 1. WAITING LOBBY (Play with Friends before creator taps Start Game)
  // =========================================================================
  if (room.status === 'waiting') {
    const canStart = room.players.length === room.targetPlayerCount;
    const neededCount = Math.max(0, room.targetPlayerCount - room.players.length);

    return (
      <div
        className="flex min-h-[100dvh] flex-col bg-[#09090d] text-white"
        style={{ paddingBottom: 'var(--safe-bottom)' }}
      >
        <header className="flex items-center justify-between border-b border-white/10 bg-[#11121a] px-4 py-3 sm:px-6">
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

          {/* Room Code & Invite Card */}
          <section className="rounded-3xl border border-violet-500/35 bg-[#12131a] p-5 shadow-2xl">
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
                    className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-white/10 bg-[#1a1c27] text-slate-300 hover:text-white"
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
                  className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-4 text-xs font-extrabold text-white shadow-lg shadow-violet-950/60 hover:from-violet-500 hover:to-indigo-500 active:scale-[0.98]"
                >
                  <Share2 className="h-4 w-4" />
                  <span>ПРИГЛАСИТЬ ДРУЗЕЙ</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#1a1c27] px-3.5 text-xs font-semibold text-slate-200 hover:bg-white/10"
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

            {/* Seated Players Progress */}
            <div className="mt-6 border-t border-white/10 pt-5">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-violet-400" />
                  <span className="text-sm font-bold text-white">
                    Игроки за столом
                  </span>
                </div>
                <span className="font-mono-tabular text-xs font-extrabold text-violet-300">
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
                        className="flex min-h-[62px] items-center gap-3 rounded-2xl border border-dashed border-white/15 bg-[#161822]/60 px-4 py-3 text-slate-500"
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
                          ? 'border-violet-400/50 bg-violet-600/15'
                          : 'border-white/10 bg-[#181a24]'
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

            {/* Creator Start / Cancel OR Guest Waiting */}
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
                    className="flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-600 to-green-600 px-5 text-sm font-extrabold text-white shadow-lg shadow-emerald-950/50 transition-all hover:from-emerald-500 hover:to-green-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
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
                    className="flex min-h-[50px] items-center justify-center rounded-2xl border border-white/12 bg-[#1a1c27] px-5 text-xs font-bold text-slate-300 hover:bg-rose-500/20 hover:text-rose-200"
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
                    className="flex min-h-[44px] items-center justify-center rounded-xl border border-white/12 bg-[#1a1c27] px-4 text-xs font-bold text-slate-200 hover:bg-rose-500/20"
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
  // 2. ACTIVE & FINISHED UNO TABLE
  // =========================================================================
  const totalHumansInRoom = room.players.filter((p) => !p.isBot).length;
  const myVotedRematch = room.rematchVotes.includes(currentPlayerId);
  const rematchLabel =
    room.mode === 'bots'
      ? 'РЕВАНШ (ИГРАТЬ СНОВА)'
      : myVotedRematch
        ? `Ожидание соперников (${room.rematchVotes.length} / ${totalHumansInRoom})`
        : room.rematchVotes.length > 0
          ? `РЕВАНШ (${room.rematchVotes.length} / ${totalHumansInRoom})`
          : 'РЕВАНШ';

  return (
    <div
      className="relative flex min-h-[100dvh] flex-col overflow-hidden bg-[#09090d] text-white"
      style={{ paddingBottom: 'var(--safe-bottom)' }}
    >
      {/* Top Compact HUD Bar */}
      <header className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#101119]/95 px-3 py-2.5 backdrop-blur-md sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <UnoCardIcon className="h-7 w-7" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-display text-sm font-extrabold tracking-tight text-white">
                UNO
              </span>
              <span className="text-xs text-slate-400 truncate">
                {modeLabel} · {room.targetPlayerCount} игр.
              </span>
            </div>
            {!wsConnected && (
              <p className="text-[11px] font-semibold text-amber-300">
                Переподключение...
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onToggleSound}
            aria-label={soundEnabled ? 'Выключить звук' : 'Включить звук'}
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-white/10 bg-[#181a24] text-slate-300 hover:text-white"
          >
            {soundEnabled ? (
              <Volume2 className="h-4 w-4" />
            ) : (
              <VolumeX className="h-4 w-4 text-slate-500" />
            )}
          </button>

          {room.status === 'playing' ? (
            confirmExit ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmExit(false);
                    onLeaveRoom(room.roomId);
                  }}
                  className="min-h-[40px] rounded-xl bg-rose-600 px-3 text-xs font-bold text-white hover:bg-rose-500"
                >
                  Выйти точно
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmExit(false)}
                  className="min-h-[40px] rounded-xl border border-white/10 bg-[#181a24] px-2.5 text-xs font-semibold text-slate-300"
                >
                  Нет
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  setConfirmExit(true);
                }}
                className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-[#181a24] px-3 text-xs font-semibold text-slate-300 hover:bg-rose-500/20 hover:text-rose-200"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Выйти</span>
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={onExitToHome}
              className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-[#181a24] px-3 text-xs font-semibold text-slate-200 hover:bg-white/10"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>В меню</span>
            </button>
          )}
        </div>
      </header>

      {/* Error Toast */}
      {roomError && (
        <div className="mx-auto mt-2 w-full max-w-4xl px-3 sm:px-6" role="alert">
          <div className="rounded-xl border border-rose-500/45 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200">
            {roomError}
          </div>
        </div>
      )}

      {/* Main Arena Layout */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-between gap-3 px-3 py-3 sm:gap-4 sm:px-6 sm:py-4">
        {/* TOP: Opponents Row */}
        <section
          aria-label="Соперники"
          className={`grid gap-2.5 ${
            orderedOpponents.length === 1
              ? 'mx-auto w-full max-w-sm grid-cols-1'
              : orderedOpponents.length === 2
                ? 'grid-cols-2'
                : 'grid-cols-3'
          }`}
        >
          {orderedOpponents.map((opp) => {
            const isOppTurn =
              room.status === 'playing' && room.currentTurnSeat === opp.seat;
            const isThinking = room.thinkingSeat === opp.seat;
            const visibleBacks = Math.min(5, Math.max(0, opp.cardCount));

            return (
              <div
                key={opp.playerId}
                className={`relative flex flex-col justify-between rounded-2xl border p-2.5 transition-all sm:p-3.5 ${
                  isOppTurn
                    ? 'border-violet-400 bg-violet-600/15 shadow-lg shadow-violet-950/50'
                    : 'border-white/10 bg-[#13141d]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <PlayerAvatar
                      displayName={opp.displayName}
                      avatarUrl={opp.avatarUrl}
                      size="sm"
                      online={opp.connected}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <p className="truncate text-xs font-bold text-white sm:text-sm">
                          {opp.displayName}
                        </p>
                        {opp.isBot && (
                          <Bot
                            className="h-3.5 w-3.5 shrink-0 text-violet-300"
                            aria-label="Бот"
                          />
                        )}
                      </div>
                      <p className="font-mono-tabular text-[11px] text-slate-400">
                        {opp.cardCount}{' '}
                        {opp.cardCount === 1
                          ? 'карта'
                          : opp.cardCount >= 2 && opp.cardCount <= 4
                            ? 'карты'
                            : 'карт'}
                      </p>
                    </div>
                  </div>

                  {opp.saidUno && opp.cardCount === 1 && (
                    <span className="rounded-lg bg-rose-600 px-2 py-0.5 font-display text-[10px] font-black tracking-wide text-white shadow">
                      UNO!
                    </span>
                  )}
                </div>

                {/* Opponent mini fanned backs + thinking indicator + Catch UNO button */}
                <div className="mt-2 flex items-center justify-between gap-2">
                  <div className="flex items-center -space-x-3 overflow-hidden py-0.5">
                    {Array.from({ length: visibleBacks }).map((_, i) => (
                      <UnoCardBack key={i} size="xs" />
                    ))}
                  </div>

                  {isThinking ? (
                    <span className="text-[11px] font-semibold text-violet-300">
                      думает...
                    </span>
                  ) : opp.unoCatchable && room.status === 'playing' ? (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('capture');
                        onCatchUno(room.roomId, opp.seat);
                      }}
                      className="animate-uno-pulse min-h-[34px] shrink-0 rounded-lg bg-rose-600 px-2.5 text-[11px] font-extrabold text-white shadow-md hover:bg-rose-500"
                    >
                      ПОЙМАТЬ (+2)!
                    </button>
                  ) : isOppTurn ? (
                    <span className="font-mono-tabular text-[11px] font-bold text-amber-300">
                      {secondsLeft}с
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </section>

        {/* CENTER: Felt Table (Draw Pile + Discard Pile + Active Color + Direction) */}
        <section
          aria-label="Игровой стол UNO"
          className={`relative flex flex-col items-center justify-center rounded-3xl border bg-gradient-to-b from-[#161826] via-[#11121c] to-[#0d0e15] px-4 py-5 shadow-2xl transition-colors sm:py-7 ${UNO_COLOR_BORDER_GLOW[room.activeColor]}`}
        >
          {/* Active Color & Direction Header */}
          <div className="mb-4 flex flex-wrap items-center justify-center gap-4 text-xs">
            <div className="flex items-center gap-2">
              <span
                className={`h-3.5 w-3.5 rounded-full shadow-md ${UNO_COLOR_DOT_CLASS[room.activeColor]}`}
                aria-hidden="true"
              />
              <span className="font-bold text-white">
                Цвет: {UNO_COLOR_LABELS_RU[room.activeColor]}
              </span>
            </div>

            <span className="text-slate-600" aria-hidden="true">
              ·
            </span>

            <div className="flex items-center gap-1.5 text-slate-300">
              {room.direction === 1 ? (
                <RotateCw className="h-4 w-4 text-violet-300" />
              ) : (
                <RotateCcw className="h-4 w-4 text-violet-300" />
              )}
              <span>
                {room.direction === 1 ? 'По часовой' : 'Против часовой'}
              </span>
            </div>
          </div>

          {/* Draw & Discard Piles */}
          <div className="flex items-center justify-center gap-6 sm:gap-10">
            {/* Draw Pile */}
            <div className="flex flex-col items-center gap-1.5">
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
                        triggerHaptic('move');
                        onDrawCard(room.roomId, room.turnSeq);
                      }
                    : undefined
                }
                className={
                  isMyTurn && !room.drawnPlayableCardId && !room.wild4Challenge
                    ? 'ring-2 ring-violet-400/75'
                    : ''
                }
              />
              <span className="text-[11px] font-semibold text-slate-400">
                Колода ({room.drawPileCount})
              </span>
            </div>

            {/* Top Discard Card */}
            <div className="flex flex-col items-center gap-1.5">
              {room.topCard ? (
                <div key={room.topCard.id} className="animate-uno-card relative">
                  <UnoCardView card={room.topCard} size="lg" />
                </div>
              ) : (
                <div className="h-32 w-[88px] rounded-2xl border border-dashed border-white/15 bg-black/30 sm:h-36 sm:w-[98px]" />
              )}
              <span className="text-[11px] font-semibold text-slate-400">
                Сброс ({room.discardPileCount})
              </span>
            </div>
          </div>

          {/* Live Action Feed */}
          <div className="mt-4 max-w-md text-center">
            <p className="text-xs leading-relaxed font-semibold text-slate-200 sm:text-sm">
              {room.lastActionText}
            </p>
            {room.wild4Challenge && room.wild4Challenge.targetSeat !== mySeat && (
              <p className="mt-1 text-xs font-semibold text-amber-300">
                Ожидаем решение {room.wild4Challenge.targetName} по карте +4...
              </p>
            )}
          </div>
        </section>

        {/* BOTTOM: Your Turn Banner, Actions, UNO Button & Card Hand */}
        <section
          aria-label="Ваши карты UNO"
          className="rounded-3xl border border-white/10 bg-[#12131a] p-3.5 shadow-xl sm:p-4"
        >
          {/* Status & Action Controls Row */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              {isMyTurn ? (
                <span className="rounded-xl bg-emerald-500/20 px-3 py-1.5 text-xs font-extrabold text-emerald-300 ring-1 ring-emerald-400/40">
                  ВАШ ХОД
                </span>
              ) : (
                <span className="rounded-xl bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-300">
                  Ход: {activeTurnPlayer?.displayName ?? '—'}
                </span>
              )}

              {room.status === 'playing' && (
                <div className="font-mono-tabular flex items-center gap-1 text-xs font-bold text-slate-300">
                  <Clock className="h-3.5 w-3.5 text-violet-400" />
                  <span
                    className={secondsLeft <= 8 ? 'text-rose-400' : 'text-slate-200'}
                  >
                    {secondsLeft}с
                  </span>
                </div>
              )}
            </div>

            {/* Action Buttons: Draw / Pass / UNO! */}
            <div className="flex items-center gap-2">
              {isMyTurn && room.drawnPlayableCardId && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    onPassTurn(room.roomId, room.turnSeq);
                  }}
                  className="min-h-[42px] rounded-xl border border-amber-400/40 bg-amber-500/15 px-3.5 text-xs font-extrabold text-amber-200 hover:bg-amber-500/25 active:scale-95"
                >
                  Пас (оставить карту)
                </button>
              )}

              {isMyTurn && !room.drawnPlayableCardId && !room.wild4Challenge && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('move');
                    onDrawCard(room.roomId, room.turnSeq);
                  }}
                  className="min-h-[42px] rounded-xl border border-violet-400/40 bg-violet-600/20 px-3.5 text-xs font-extrabold text-violet-200 hover:bg-violet-600/35 active:scale-95"
                >
                  Взять карту
                </button>
              )}

              {/* Big Glowing UNO! Button — strictly enabled when 1 card left and !saidUno */}
              <button
                type="button"
                disabled={!canCallUnoNow}
                onClick={() => {
                  if (!canCallUnoNow) return;
                  triggerHaptic('king');
                  onCallUno(room.roomId);
                }}
                className={`min-h-[44px] rounded-xl px-4 font-display text-sm font-black tracking-wide transition-all ${
                  canCallUnoNow
                    ? 'animate-uno-pulse bg-gradient-to-r from-rose-500 via-red-600 to-amber-500 text-white shadow-lg shadow-rose-950/70 ring-2 ring-amber-300 hover:brightness-110 active:scale-95'
                    : me?.saidUno && room.myHand.length === 1
                      ? 'border border-emerald-400/40 bg-emerald-500/20 text-emerald-300'
                      : 'border border-white/10 bg-[#1a1c27] text-slate-500 opacity-60'
                }`}
              >
                {me?.saidUno && room.myHand.length === 1 ? 'UNO ✓' : 'UNO!'}
              </button>
            </div>
          </div>

          {isMyTurn && room.drawnPlayableCardId && (
            <p className="mb-2.5 text-xs font-semibold text-amber-300">
              Вытянутую карту можно сразу сыграть (подсвечена) или нажать «Пас».
            </p>
          )}

          {/* Player Hand Fan / Horizontal Scroll Row */}
          <div className="flex items-end gap-1.5 overflow-x-auto px-1 pt-3 pb-1.5 sm:justify-center sm:gap-2">
            {room.myHand.map((card) => {
              const playable = Boolean(
                isMyTurn &&
                  !room.wild4Challenge &&
                  (room.drawnPlayableCardId
                    ? card.id === room.drawnPlayableCardId
                    : room.topCard &&
                      canPlayUnoCard(card, room.topCard, room.activeColor)),
              );
              const dimmed = Boolean(isMyTurn && !playable);

              return (
                <UnoCardView
                  key={card.id}
                  card={card}
                  size="md"
                  playable={playable}
                  dimmed={dimmed}
                  disabled={!playable}
                  onClick={() => handleCardTap(card)}
                />
              );
            })}
          </div>
        </section>
      </main>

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
            className="animate-modal-enter w-full max-w-sm rounded-3xl border border-white/15 bg-[#12131a] p-5 text-center shadow-2xl"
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
                ? 'Дикая +4: следующий игрок возьмёт 4 карты (или оспорит блеф).'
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
              className="mt-4 min-h-[42px] w-full rounded-xl border border-white/10 bg-[#1a1c27] text-xs font-semibold text-slate-300 hover:bg-white/10"
            >
              Отмена
            </button>
          </div>
        </div>
      )}

      {/* WILD +4 CHALLENGE BLUFF MODAL (Shown strictly to targeted seat) */}
      {room.status === 'playing' &&
        room.wild4Challenge &&
        room.wild4Challenge.targetSeat === mySeat && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="uno-wild4-challenge-title"
          >
            <div className="animate-modal-enter w-full max-w-md rounded-3xl border border-amber-400/40 bg-[#12131a] p-6 text-center shadow-2xl">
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
                Выбран новый цвет:{' '}
                <strong className="text-white">
                  {UNO_COLOR_LABELS_RU[room.wild4Challenge.chosenColor]}
                </strong>
                . Если у соперника был{' '}
                <strong className="text-white">
                  {UNO_COLOR_LABELS_RU[room.wild4Challenge.previousColor]}
                </strong>
                , он нарушил правило и возьмёт 4 карты вместо вас. Если блефа не было — вы возьмёте 6 карт и пропустите ход.
              </p>

              <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('move');
                    onRespondWild4Challenge(room.roomId, false);
                  }}
                  className="flex min-h-[48px] items-center justify-center rounded-2xl border border-white/15 bg-[#1b1d2a] px-4 text-xs font-extrabold text-white hover:bg-white/10"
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

      {/* GAME RESULT MODAL (status === 'finished') */}
      {room.status === 'finished' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="uno-finish-title"
        >
          <div className="animate-modal-enter max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-3xl border border-violet-500/40 bg-[#12131a] p-6 shadow-2xl">
            <div className="text-center">
              <div
                className={`mx-auto flex h-16 w-16 items-center justify-center rounded-2xl ${
                  room.winnerPlayerId === currentPlayerId
                    ? 'bg-amber-400/20 text-amber-300 ring-2 ring-amber-400/50'
                    : 'bg-violet-500/20 text-violet-300'
                }`}
              >
                <Trophy className="h-8 w-8" />
              </div>

              <h2
                id="uno-finish-title"
                className="font-display mt-3 text-2xl font-extrabold text-white"
              >
                {room.winnerPlayerId === currentPlayerId
                  ? 'Вы победили в UNO!'
                  : `Победил ${room.winnerName ?? 'игрок'}`}
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Длительность партии: {formatDurationMmSs(room.durationSec)} ·{' '}
                {room.targetPlayerCount} игрока
              </p>
            </div>

            {/* Standings Table */}
            <div className="mt-5 divide-y divide-white/8 overflow-hidden rounded-2xl border border-white/10 bg-[#171923]">
              {room.results.map((r) => {
                const isMe = r.playerId === currentPlayerId;
                return (
                  <div
                    key={r.playerId}
                    className={`flex items-center justify-between gap-3 px-4 py-3 ${
                      isMe ? 'bg-violet-600/15' : ''
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`font-mono-tabular flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold ${
                          r.placement === 1
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-white/8 text-slate-300'
                        }`}
                      >
                        #{r.placement}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-white">
                          {r.displayName} {isMe ? '(Вы)' : ''}
                        </p>
                        <p className="font-mono-tabular text-[11px] text-slate-400">
                          Осталось карт: {r.remainingCards}
                        </p>
                      </div>
                    </div>

                    <div className="text-right">
                      <p className="font-mono-tabular text-xs font-extrabold text-amber-300">
                        +{r.pointsEarned} очк.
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
                          UNO ELO
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-5 space-y-2.5">
              <button
                type="button"
                disabled={myVotedRematch || !wsConnected}
                onClick={() => {
                  triggerHaptic('move');
                  onOfferRematch(room.roomId);
                }}
                className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-violet-600 to-indigo-600 px-5 text-sm font-extrabold text-white shadow-lg shadow-violet-950/60 hover:from-violet-500 hover:to-indigo-500 active:scale-[0.98] disabled:opacity-60"
              >
                <RefreshCw className="h-4 w-4" />
                <span>{rematchLabel}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  onExitToHome();
                }}
                className="flex min-h-[46px] w-full items-center justify-center rounded-2xl border border-white/12 bg-[#1a1c27] px-5 text-xs font-bold text-slate-200 hover:bg-white/10"
              >
                В ГЛАВНОЕ МЕНЮ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
