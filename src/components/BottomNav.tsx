import { Gamepad2, Home, Trophy, User, Users } from 'lucide-react';
import { triggerHaptic } from '../services/telegram';

export type MainTabId = 'home' | 'games' | 'ranking' | 'friends' | 'profile';

interface BottomNavProps {
  activeTab: MainTabId;
  pendingRequestsCount: number;
  onSelectTab: (tab: MainTabId) => void;
}

const NAV_ITEMS: Array<{
  id: MainTabId;
  label: string;
  Icon: typeof Home;
}> = [
  { id: 'home', label: 'Главная', Icon: Home },
  { id: 'games', label: 'Игры', Icon: Gamepad2 },
  { id: 'ranking', label: 'Рейтинг', Icon: Trophy },
  { id: 'friends', label: 'Друзья', Icon: Users },
  { id: 'profile', label: 'Профиль', Icon: User },
];

export function BottomNav({
  activeTab,
  pendingRequestsCount,
  onSelectTab,
}: BottomNavProps) {
  return (
    <nav
      aria-label="Основная навигация"
      className="fixed right-0 bottom-0 left-0 z-30 border-t border-white/10 bg-[#0b0c12]/95 backdrop-blur-lg"
      style={{ paddingBottom: 'var(--safe-bottom)' }}
    >
      <div className="mx-auto grid h-16 max-w-2xl grid-cols-5 px-1 sm:px-4">
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          const showBadge = id === 'friends' && pendingRequestsCount > 0;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onSelectTab(id);
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl transition-colors active:scale-95 ${
                isActive
                  ? 'text-violet-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 h-0.5 w-8 rounded-full bg-violet-400"
                />
              )}
              <div className="relative">
                <Icon
                  className={`h-5 w-5 transition-transform ${
                    isActive ? 'scale-105 text-violet-400' : ''
                  }`}
                />
                {showBadge && (
                  <span className="font-mono-tabular absolute -top-1.5 -right-2 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-extrabold text-white ring-2 ring-[#0b0c12]">
                    {pendingRequestsCount > 9 ? '9+' : pendingRequestsCount}
                  </span>
                )}
              </div>
              <span
                className={`text-[11px] leading-none font-semibold ${
                  isActive ? 'text-white' : ''
                }`}
              >
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
