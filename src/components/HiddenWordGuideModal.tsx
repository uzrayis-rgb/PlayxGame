import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  Send,
  Users,
  X,
} from 'lucide-react';
import type {
  HiddenWordOverviewData,
  HiddenWordPublicRoomState,
} from '../shared/types';
import { openTelegramUrl, triggerHaptic } from '../services/telegram';

interface HiddenWordGuideModalProps {
  open: boolean;
  sessionToken: string | null;
  onClose: () => void;
}

function formatElapsedUz(totalSec: number | null): string {
  if (typeof totalSec !== 'number' || !Number.isFinite(totalSec)) return '—';
  const safe = Math.max(1, Math.round(totalSec));
  if (safe < 60) return `${safe} soniya`;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return secs > 0 ? `${mins} daq ${secs} son` : `${mins} daqiqa`;
}

export function HiddenWordGuideModal({
  open,
  sessionToken,
  onClose,
}: HiddenWordGuideModalProps) {
  const [overview, setOverview] = useState<HiddenWordOverviewData | null>(null);
  const [room, setRoom] = useState<HiddenWordPublicRoomState | null>(null);
  const [myActorId, setMyActorId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [privateWord, setPrivateWord] = useState<{
    roundNumber: number;
    describerTelegramId: number | null;
    word: string;
    category: string | null;
  } | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: 'error' | 'info' } | null>(
    null,
  );
  const [guessText, setGuessText] = useState('');
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [showGroupHelp, setShowGroupHelp] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const noticeTimerRef = useRef<number | null>(null);

  const flashNotice = useCallback((text: string, tone: 'error' | 'info' = 'error') => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setNotice({ text, tone });
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const loadOverview = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const res = await fetch('/api/soz/overview', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.sozOverview) {
        const ov = data.sozOverview as HiddenWordOverviewData;
        setOverview(ov);
        if (typeof ov.myActorId === 'number') {
          setMyActorId(ov.myActorId);
        }
        if (ov.activeRoom) {
          setRoom(ov.activeRoom);
          window.dispatchEvent(
            new CustomEvent('playx:soz-watch', {
              detail: { gameId: ov.activeRoom.gameId },
            }),
          );
        }
      }
    } catch {
      // Ignore network hiccup
    } finally {
      setLoading(false);
    }
  }, [sessionToken]);

  useEffect(() => {
    if (!open || !sessionToken) return;
    loadOverview();
  }, [open, sessionToken, loadOverview]);

  // Real-time WebSocket synchronization from server
  useEffect(() => {
    if (!open) return;
    const onSozState = (evt: Event) => {
      const nextRoom = (evt as CustomEvent<HiddenWordPublicRoomState | null>).detail;
      if (!nextRoom) return;
      setRoom((prev) => {
        if (prev && prev.gameId !== nextRoom.gameId) return prev;
        return nextRoom;
      });
    };
    window.addEventListener('playx:soz-state', onSozState);
    return () => {
      window.removeEventListener('playx:soz-state', onSozState);
    };
  }, [open]);

  // Watch room whenever gameId changes, and unwatch on close
  useEffect(() => {
    if (!open || !room?.gameId) return;
    window.dispatchEvent(
      new CustomEvent('playx:soz-watch', { detail: { gameId: room.gameId } }),
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent('playx:soz-watch', { detail: { gameId: null } }),
      );
    };
  }, [open, room?.gameId]);

  // Clear local private secret word immediately when turn or round changes
  useEffect(() => {
    if (!room) {
      setPrivateWord(null);
      return;
    }
    setPrivateWord((prev) => {
      if (!prev) return null;
      if (
        prev.roundNumber !== room.roundNumber ||
        prev.describerTelegramId !== room.describerTelegramId ||
        room.status !== 'active'
      ) {
        return null;
      }
      return prev;
    });
  }, [room]);

  if (!open) return null;

  const isMyTurn =
    room !== null &&
    myActorId !== null &&
    room.status === 'active' &&
    room.describerTelegramId === myActorId;

  const visiblePrivateWord =
    privateWord &&
    room &&
    isMyTurn &&
    privateWord.roundNumber === room.roundNumber &&
    privateWord.describerTelegramId === room.describerTelegramId
      ? privateWord
      : null;

  const isInRoom =
    room !== null &&
    myActorId !== null &&
    room.players.some((p) => p.telegramId === myActorId && p.active);

  const isHost =
    room !== null && myActorId !== null && room.hostTelegramId === myActorId;

  const activePlayers = room ? room.players.filter((p) => p.active) : [];

  const postSozApi = async (path: string, body?: Record<string, unknown>) => {
    if (!sessionToken) return null;
    setActionBusy(true);
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify(body ?? {}),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        flashNotice(json?.error || 'Amalni bajarib bo‘lmadi', 'error');
        return null;
      }
      if (json?.room) {
        setRoom(json.room as HiddenWordPublicRoomState);
      }
      return json;
    } catch {
      flashNotice('Server bilan aloqa uzildi', 'error');
      return null;
    } finally {
      setActionBusy(false);
    }
  };

  const handleCreateRoom = async () => {
    triggerHaptic('move');
    const data = await postSozApi('/api/soz/room/create');
    if (data?.room) {
      setPrivateWord(null);
      setShowGroupHelp(false);
    }
  };

  const handleJoinRoom = async () => {
    const code = joinCodeInput.trim();
    if (!code) {
      flashNotice('Xona kodini kiriting', 'error');
      return;
    }
    triggerHaptic('selection');
    const data = await postSozApi(`/api/soz/room/${encodeURIComponent(code)}/join`);
    if (data?.room) {
      setJoinCodeInput('');
      setShowGroupHelp(false);
    }
  };

  const handleStartRoom = async () => {
    if (!room) return;
    triggerHaptic('move');
    await postSozApi(`/api/soz/room/${encodeURIComponent(room.gameId)}/start`);
  };

  const handleRevealWord = async () => {
    if (!room || actionBusy) return;
    if (!isMyTurn) {
      triggerHaptic('defeat');
      flashNotice('⛔ Bu sizning navbatingiz emas!', 'error');
      return;
    }
    triggerHaptic('selection');
    const data = await postSozApi(`/api/soz/room/${encodeURIComponent(room.gameId)}/reveal`);
    if (data?.secretWord) {
      setPrivateWord({
        roundNumber: data.room?.roundNumber ?? room.roundNumber,
        describerTelegramId: data.room?.describerTelegramId ?? room.describerTelegramId,
        word: String(data.secretWord),
        category: data.secretCategory ? String(data.secretCategory) : null,
      });
    }
  };

  const handleRerollWord = async () => {
    if (!room || actionBusy) return;
    if (!isMyTurn) {
      triggerHaptic('defeat');
      flashNotice('⛔ Bu sizning navbatingiz emas!', 'error');
      return;
    }
    triggerHaptic('move');
    const data = await postSozApi(`/api/soz/room/${encodeURIComponent(room.gameId)}/reroll`);
    if (data?.secretWord) {
      setPrivateWord({
        roundNumber: data.room?.roundNumber ?? room.roundNumber,
        describerTelegramId: data.room?.describerTelegramId ?? room.describerTelegramId,
        word: String(data.secretWord),
        category: data.secretCategory ? String(data.secretCategory) : null,
      });
    }
  };

  const handleNextParticipant = async () => {
    if (!room || actionBusy) return;
    if (!isMyTurn) {
      triggerHaptic('defeat');
      flashNotice('⛔ Bu sizning navbatingiz emas!', 'error');
      return;
    }
    triggerHaptic('move');
    const data = await postSozApi(`/api/soz/room/${encodeURIComponent(room.gameId)}/next`);
    if (data?.room) {
      setPrivateWord(null);
    }
  };

  const handleGuessSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!room || !guessText.trim() || actionBusy) return;
    triggerHaptic('selection');
    const data = await postSozApi(`/api/soz/room/${encodeURIComponent(room.gameId)}/guess`, {
      guess: guessText.trim(),
    });
    if (data) {
      setGuessText('');
      if (data.cheated) {
        flashNotice('🚫 Qoida buzildi: tushuntiruvchi yashirin so‘zni yozib qo‘ydi!', 'error');
      } else if (!data.guessed) {
        flashNotice('Topilmadi — yana urinib ko‘ring', 'info');
      } else {
        triggerHaptic('victory');
      }
    }
  };

  const handleStopRoom = async () => {
    if (!room || actionBusy) return;
    triggerHaptic('move');
    const res = await postSozApi(`/api/soz/room/${encodeURIComponent(room.gameId)}/stop`);
    if (res?.ok) {
      setRoom(null);
      setPrivateWord(null);
      loadOverview();
    }
  };

  const openBotPmUrl = overview?.botUsername
    ? `https://t.me/${encodeURIComponent(overview.botUsername)}?start=soz`
    : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#060B11]/85 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="soz-modal-title"
    >
      <div
        className="animate-modal-enter flex max-h-[94dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-cyan-400/20 bg-[#0E1621] text-white shadow-2xl sm:rounded-2xl"
        style={{ paddingBottom: 'var(--safe-bottom)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Telegram-Style Header */}
        <header className="flex items-center justify-between border-b border-white/[0.08] bg-[#17212B] px-4 py-3">
          <div className="min-w-0">
            <h2
              id="soz-modal-title"
              className="truncate font-display text-lg font-extrabold tracking-tight text-white"
            >
              🎮 Yashirin So‘z
            </h2>
            {room && room.status === 'active' && (
              <p className="mt-0.5 truncate text-sm font-semibold text-cyan-300">
                Hozirgi navbat:{' '}
                <span className="font-bold text-white">
                  {room.describerName ?? 'Ishtirokchi'}
                </span>
              </p>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setShowGroupHelp((prev) => !prev);
              }}
              aria-label="Qoidalar va guruh statistikasi"
              className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border transition-colors ${
                showGroupHelp
                  ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-300'
                  : 'border-white/10 bg-[#0E1621] text-slate-300 hover:text-white'
              }`}
            >
              <Info className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Yopish"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/10 bg-[#0E1621] text-slate-300 transition-colors hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
          {/* Inline Notification Toast */}
          {notice && (
            <div
              role="alert"
              className={`rounded-xl border px-3.5 py-2.5 text-sm font-semibold ${
                notice.tone === 'error'
                  ? 'border-rose-400/40 bg-rose-500/15 text-rose-200'
                  : 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200'
              }`}
            >
              {notice.text}
            </div>
          )}

          {/* Active Game Screen */}
          {room && (room.status === 'active' || room.status === 'paused') && !showGroupHelp && (
            <div className="space-y-3.5">
              {/* Main Game Result / Turn Card */}
              <div className="rounded-2xl border border-white/10 bg-[#17212B] p-4 shadow-lg">
                {room.lastFoundWord && room.lastWinnerName ? (
                  <div className="space-y-3.5">
                    {/* Celebration Header */}
                    <p className="text-lg font-extrabold text-white">
                      🎉 {room.lastWinnerName} topdi!
                    </p>

                    {/* Highlighted Secret Word / Result Card */}
                    <div className="rounded-xl border border-cyan-400/35 bg-[#1D2C3D] p-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-cyan-300">
                          🔤 So‘z:
                        </span>
                        <span className="text-xl font-extrabold tracking-wide text-white">
                          {room.lastFoundWord}
                        </span>
                      </div>
                      <div className="mt-2.5 flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-cyan-300">
                          ⏱ Vaqt:
                        </span>
                        <span className="font-mono-tabular text-sm font-bold text-white">
                          {formatElapsedUz(room.lastElapsedSec)}
                        </span>
                      </div>
                    </div>

                    {/* Horizontal Divider */}
                    <hr className="border-t border-white/10" />

                    {/* Next Starter & Group Chat Prompt */}
                    <div className="space-y-1.5">
                      <p className="text-base font-bold text-white">
                        👑 Keyingi boshlovchi:{' '}
                        <span className="text-cyan-300">
                          {room.describerName ?? 'Ishtirokchi'}
                        </span>
                      </p>
                      <p className="text-sm text-slate-300">
                        💬 Taxminlaringizni guruh chatiga yozing.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    <div className="rounded-xl border border-cyan-400/30 bg-[#1D2C3D] p-4">
                      <p className="text-base font-bold text-white">
                        👑 Keyingi boshlovchi:{' '}
                        <span className="text-cyan-300">
                          {room.describerName ?? 'Ishtirokchi'}
                        </span>
                      </p>
                    </div>

                    <hr className="border-t border-white/10" />

                    <p className="text-sm text-slate-300">
                      💬 Taxminlaringizni guruh chatiga yozing.
                    </p>
                  </div>
                )}

                {/* Active Turn Holder's Private Revealed Word Card */}
                {visiblePrivateWord && (
                  <div className="mt-4 rounded-xl border border-cyan-400/50 bg-[#112638] p-4 text-center">
                    <p className="text-xs font-semibold text-cyan-300">
                      Faqat siz ko‘rasiz
                    </p>
                    <p className="mt-1 text-2xl font-extrabold tracking-wide text-white">
                      {visiblePrivateWord.word}
                    </p>
                  </div>
                )}

                {/* Guess Form for Mini App Rooms when not the active describer */}
                {room.chatId > 0 && !isMyTurn && isInRoom && (
                  <form onSubmit={handleGuessSubmit} className="mt-4 flex gap-2">
                    <input
                      type="text"
                      value={guessText}
                      onChange={(e) => setGuessText(e.target.value)}
                      placeholder="Taxminingizni yozing..."
                      className="min-h-[46px] flex-1 rounded-xl border border-white/15 bg-[#0E1621] px-3.5 text-sm text-white placeholder-slate-400 focus:border-cyan-400 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={actionBusy || !guessText.trim()}
                      className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-cyan-500 px-4 text-sm font-bold text-[#07131E] transition-colors hover:bg-cyan-400 disabled:opacity-50"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </form>
                )}
              </div>

              {/* Compact Participant Scores */}
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-white/[0.08] bg-[#17212B] px-3.5 py-2.5 text-xs text-slate-300">
                <span className="font-semibold text-cyan-300">
                  Ishtirokchilar ({activePlayers.length}):
                </span>
                <span className="font-mono-tabular truncate text-white">
                  {activePlayers
                    .map((p) => `${p.displayName} (${p.score})`)
                    .join(' · ')}
                </span>
              </div>

              {/* Bottom Action Buttons (Matching Reference Colors & Sizes) */}
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={handleRevealWord}
                    className="flex min-h-[50px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-2.5 text-[13px] font-extrabold whitespace-nowrap text-white shadow-md transition-colors hover:bg-emerald-500 active:scale-[0.99] disabled:opacity-60 sm:px-3 sm:text-sm"
                  >
                    <span>👁 So&apos;zni ko&apos;rish</span>
                  </button>

                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={handleRerollWord}
                    className="flex min-h-[50px] items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-2.5 text-[13px] font-extrabold whitespace-nowrap text-white shadow-md transition-colors hover:bg-blue-500 active:scale-[0.99] disabled:opacity-60 sm:px-3 sm:text-sm"
                  >
                    <span>🔄 Boshqa so&apos;z</span>
                  </button>
                </div>

                {/* Automatically shown after active participant has viewed the word */}
                {room.wordRevealed && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={handleNextParticipant}
                    className="flex min-h-[50px] w-full items-center justify-center rounded-xl bg-cyan-500 px-4 text-sm font-extrabold whitespace-nowrap text-[#07131E] shadow-md transition-colors hover:bg-cyan-400 active:scale-[0.99] disabled:opacity-60"
                  >
                    Keyingi ishtirokchi
                  </button>
                )}

                {isHost && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={handleStopRoom}
                    className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-white/10 bg-[#17212B] px-4 text-xs font-bold text-slate-300 transition-colors hover:text-white"
                  >
                    O‘yinni yakunlash
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Registration Lobby State */}
          {room && room.status === 'registration' && !showGroupHelp && (
            <div className="space-y-3.5">
              <div className="rounded-2xl border border-white/10 bg-[#17212B] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-base font-extrabold text-white">
                      Ishtirokchilar ro‘yxati
                    </p>
                    <p className="text-xs text-cyan-300">
                      Kamida 3 ta ishtirokchi · Hozir {activePlayers.length} ta
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(room.gameId);
                        setCopiedId(true);
                        window.setTimeout(() => setCopiedId(false), 1800);
                      } catch {
                        // Ignore clipboard errors
                      }
                    }}
                    className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-[#1D2C3D] px-3 text-xs font-bold text-cyan-300"
                  >
                    {copiedId ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedId ? 'Nusxalandi' : room.gameId}</span>
                  </button>
                </div>

                <hr className="border-t border-white/10" />

                <ul className="space-y-1.5 text-sm text-white">
                  {activePlayers.map((p, idx) => (
                    <li
                      key={p.telegramId}
                      className="flex items-center justify-between rounded-xl bg-[#0E1621] px-3 py-2"
                    >
                      <span className="font-semibold">
                        {idx + 1}. {p.displayName}
                      </span>
                      {p.telegramId === room.hostTelegramId && (
                        <span className="text-xs font-semibold text-cyan-300">
                          👑 Boshlovchi
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {!isInRoom && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => postSozApi(`/api/soz/room/${encodeURIComponent(room.gameId)}/join`)}
                    className="flex min-h-[50px] items-center justify-center rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white hover:bg-emerald-500"
                  >
                    ➕ O‘yinga qo‘shilish
                  </button>
                )}

                {isHost && (
                  <button
                    type="button"
                    disabled={actionBusy || activePlayers.length < 3}
                    onClick={handleStartRoom}
                    className="flex min-h-[50px] items-center justify-center rounded-xl bg-blue-600 px-4 text-sm font-extrabold text-white hover:bg-blue-500 disabled:opacity-50"
                  >
                    ▶️ O‘yinni boshlash
                  </button>
                )}
              </div>

              {isHost && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={handleStopRoom}
                  className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-white/10 bg-[#17212B] px-4 text-xs font-bold text-slate-300"
                >
                  Bekor qilish
                </button>
              )}
            </div>
          )}

          {/* Home / Entry or Group Help View */}
          {(!room || showGroupHelp) && (
            <div className="space-y-3.5">
              {/* Mini App Synchronized Room Launch */}
              {!room && (
                <div className="rounded-2xl border border-white/10 bg-[#17212B] p-4 space-y-3">
                  <p className="text-base font-extrabold text-white">
                    Mini App jonli o‘yini
                  </p>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={handleCreateRoom}
                    className="flex min-h-[50px] w-full items-center justify-center rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white transition-colors hover:bg-emerald-500"
                  >
                    + Yangi xona ochish
                  </button>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={joinCodeInput}
                      onChange={(e) => setJoinCodeInput(e.target.value)}
                      placeholder="Xona kodi (soz_...)"
                      className="min-h-[46px] flex-1 rounded-xl border border-white/15 bg-[#0E1621] px-3 text-sm text-white placeholder-slate-400 focus:border-cyan-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={handleJoinRoom}
                      className="flex min-h-[46px] items-center justify-center rounded-xl bg-blue-600 px-4 text-sm font-bold text-white hover:bg-blue-500"
                    >
                      Qo‘shilish
                    </button>
                  </div>
                </div>
              )}

              {/* Telegram Group Launch Card */}
              <div className="rounded-2xl border border-white/10 bg-[#17212B] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-base font-extrabold text-white">
                    Telegram guruhida o‘ynash
                  </p>
                  {loading && <Loader2 className="h-4 w-4 animate-spin text-cyan-300" />}
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  {overview?.addToGroupUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('move');
                        openTelegramUrl(overview.addToGroupUrl!);
                      }}
                      className="flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-extrabold whitespace-nowrap text-white hover:bg-blue-500"
                    >
                      <Users className="h-4 w-4 shrink-0" />
                      <span>Botni guruhga qo‘shish</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                    </button>
                  )}

                  {openBotPmUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('selection');
                        openTelegramUrl(openBotPmUrl);
                      }}
                      className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-cyan-400/35 bg-[#1D2C3D] px-4 text-xs font-bold whitespace-nowrap text-cyan-200"
                    >
                      <span>Botda /start</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={async () => {
                    triggerHaptic('selection');
                    try {
                      await navigator.clipboard.writeText('/soz');
                      setCopiedCmd(true);
                      window.setTimeout(() => setCopiedCmd(false), 1800);
                    } catch {
                      // Ignore
                    }
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#0E1621] px-4 text-xs font-bold text-slate-200"
                >
                  {copiedCmd ? (
                    <>
                      <Check className="h-4 w-4 text-emerald-400" />
                      <span className="text-emerald-300">/soz nusxalandi</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      <span>Guruh uchun /soz buyrug‘ini nusxalash</span>
                    </>
                  )}
                </button>
              </div>

              {/* Compact Leaderboard & Stats */}
              <div className="rounded-2xl border border-white/10 bg-[#17212B] p-4 space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-300">
                  <span className="font-bold text-white">Statistika</span>
                  <span className="font-mono-tabular text-cyan-300">
                    {overview?.activeGroupGamesCount ?? 0} faol · {overview?.totalFinishedGamesCount ?? 0} yakunlangan
                  </span>
                </div>

                {overview && overview.topPlayers.length > 0 && (
                  <div className="divide-y divide-white/[0.08] overflow-hidden rounded-xl border border-white/[0.08] bg-[#0E1621]">
                    {overview.topPlayers.slice(0, 5).map((p, idx) => (
                      <div
                        key={p.telegramId}
                        className="flex items-center justify-between px-3 py-2 text-xs"
                      >
                        <span className="truncate font-semibold text-white">
                          {idx + 1}. {p.displayName}
                        </span>
                        <span className="font-mono-tabular shrink-0 text-cyan-300">
                          {p.totalPoints} ochko · {p.roundsWon} so‘z
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
