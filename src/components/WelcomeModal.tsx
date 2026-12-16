import { useState } from 'react';
import { triggerHaptic } from '../services/telegram';

interface WelcomeModalProps {
  open: boolean;
  userName: string;
  onStartGame: () => Promise<void> | void;
}

export function WelcomeModal({
  open,
  userName,
  onStartGame,
}: WelcomeModalProps) {
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const cleanName = userName.trim() || 'Игрок';

  const handleStart = async () => {
    if (submitting) return;
    setSubmitting(true);
    triggerHaptic('victory');
    try {
      await onStartGame();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="playx-welcome-title"
    >
      <div className="animate-modal-enter relative w-full max-w-md overflow-hidden rounded-3xl border border-violet-500/35 bg-gradient-to-b from-[#171926] via-[#12131c] to-[#0d0e15] p-6 shadow-2xl shadow-violet-950/60 sm:p-7">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 h-48 w-64 -translate-x-1/2 rounded-full bg-violet-600/20 blur-3xl"
        />

        <div className="relative">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-violet-400/30 bg-violet-600/20 text-3xl shadow-inner">
            🎮
          </div>

          <h2
            id="playx-welcome-title"
            className="mt-4 text-center font-display text-xl font-extrabold tracking-tight text-white sm:text-2xl"
          >
            🎮 Добро пожаловать в PLAYX GAME!
          </h2>

          <p className="mt-3 text-center text-base font-bold text-amber-300">
            Привет, {cleanName}! 👋
          </p>

          <div className="mt-3 space-y-1.5 text-center text-sm leading-relaxed text-slate-300">
            <p className="font-semibold text-white">
              Рады видеть тебя в PlayX Game!
            </p>
            <p>
              Играй, соревнуйся с друзьями, зарабатывай очки и поднимайся в
              рейтинге!
            </p>
          </div>

          <ul className="mt-5 space-y-2.5 rounded-2xl border border-white/10 bg-[#0b0c12]/80 p-4 text-sm font-medium text-slate-100">
            <li className="flex items-center gap-2.5">
              <span aria-hidden="true">🏆</span>
              <span>Соревнуйся с другими игроками</span>
            </li>
            <li className="flex items-center gap-2.5">
              <span aria-hidden="true">🎯</span>
              <span>Зарабатывай очки рейтинга</span>
            </li>
            <li className="flex items-center gap-2.5">
              <span aria-hidden="true">👥</span>
              <span>Приглашай друзей</span>
            </li>
            <li className="flex items-center gap-2.5">
              <span aria-hidden="true">🎮</span>
              <span>Наслаждайся игрой!</span>
            </li>
          </ul>

          <button
            type="button"
            disabled={submitting}
            onClick={handleStart}
            className="mt-6 flex min-h-[50px] w-full items-center justify-center rounded-2xl bg-gradient-to-r from-violet-600 to-indigo-600 px-5 text-sm font-extrabold tracking-wide text-white shadow-lg shadow-violet-900/50 transition-all hover:from-violet-500 hover:to-indigo-500 active:scale-[0.98] disabled:opacity-60"
          >
            НАЧАТЬ ИГРУ
          </button>
        </div>
      </div>
    </div>
  );
}
