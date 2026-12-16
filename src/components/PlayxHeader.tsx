import { Bell, Settings } from 'lucide-react';
import type { UserProfile } from '../shared/types';
import { PlayerAvatar } from './PlayerAvatar';
import { triggerHaptic } from '../services/telegram';

interface PlayxHeaderProps {
  profile: UserProfile | null;
  onlinePlayers: number;
  unreadNotificationsCount: number;
  onOpenNotifications: () => void;
  onOpenSettings: () => void;
  onOpenProfile: () => void;
  onGoHome: () => void;
}

export function PlayxBrandLogo() {
  return (
    <div className="flex shrink-0 items-center gap-2.5">
      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-purple-800 shadow-lg shadow-violet-950/50 ring-1 ring-white/15">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" aria-hidden="true">
          <path
            d="M4.5 5.5L12 12L19.5 5.5M4.5 18.5L12 12L19.5 18.5"
            stroke="#ffffff"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="4.2" r="1.6" fill="#c4b5fd" />
        </svg>
      </div>
      <span className="font-display text-base font-extrabold tracking-tight whitespace-nowrap text-white sm:text-lg">
        PLAYX <span className="text-violet-400">GAME</span>
      </span>
    </div>
  );
}

export function PlayxHeader({
  profile,
  onlinePlayers,
  unreadNotificationsCount,
  onOpenNotifications,
  onOpenSettings,
  onOpenProfile,
  onGoHome,
}: PlayxHeaderProps) {
  return (
    <header
      className="sticky top-0 z-30 border-b backdrop-blur-md"
      style={{
        backgroundColor: 'rgba(9, 9, 13, 0.9)',
        borderColor: 'var(--app-border)',
        paddingTop: 'var(--safe-top)',
      }}
    >
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:h-16 sm:px-6">
        <button
          type="button"
          onClick={() => {
            triggerHaptic('selection');
            onGoHome();
          }}
          className="flex items-center text-left transition-opacity hover:opacity-90"
        >
          <PlayxBrandLogo />
        </button>

        {/* Счётчик онлайн + Уведомления + Настройки + Профиль */}
        <div className="flex items-center gap-1.5 sm:gap-2.5">
          <div
            className="flex items-center gap-1.5 rounded-xl border border-white/8 bg-[#14161f] px-2.5 py-2 text-xs font-medium text-slate-300"
            aria-label={`Игроков онлайн: ${onlinePlayers}`}
          >
            <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
            <span className="font-mono-tabular whitespace-nowrap">
              {onlinePlayers} <span className="hidden sm:inline">онлайн</span>
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              onOpenNotifications();
            }}
            aria-label="Уведомления"
            className="relative flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/10 bg-[#14161f] text-slate-300 transition-colors hover:border-violet-500/40 hover:text-white active:scale-95"
          >
            <Bell className="h-4 w-4" />
            {unreadNotificationsCount > 0 && (
              <span className="font-mono-tabular absolute top-1.5 right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-extrabold text-white ring-2 ring-[#14161f]">
                {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              onOpenSettings();
            }}
            aria-label="Настройки"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/10 bg-[#14161f] text-slate-300 transition-colors hover:border-violet-500/40 hover:text-white active:scale-95"
          >
            <Settings className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              onOpenProfile();
            }}
            aria-label="Открыть профиль"
            className="flex min-h-[44px] items-center gap-2 rounded-xl border border-white/10 bg-[#14161f] px-2 py-1.5 transition-colors hover:border-violet-500/50 active:scale-[0.98]"
          >
            <PlayerAvatar
              displayName={profile?.displayName ?? 'PLAYX'}
              avatarUrl={profile?.avatarUrl}
              size="xs"
            />
            <div className="hidden text-left sm:block">
              <p className="max-w-[100px] truncate text-xs font-semibold text-white">
                {profile?.displayName ?? 'Подключение...'}
              </p>
              <p className="font-mono-tabular text-[11px] text-violet-300">
                {profile?.rating ?? 1200} ELO
              </p>
            </div>
          </button>
        </div>
      </div>
    </header>
  );
}
