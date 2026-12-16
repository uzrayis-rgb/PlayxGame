import {
  Globe,
  Settings,
  Shield,
  Smartphone,
  UserCog,
  Volume2,
  X,
} from 'lucide-react';
import { triggerHaptic } from '../services/telegram';

interface SettingsModalProps {
  open: boolean;
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  wsConnected: boolean;
  onClose: () => void;
  onToggleSound: () => void;
  onToggleHaptics: () => void;
  onOpenEditProfile: () => void;
  onOpenAdmin: () => void;
}

export function SettingsModal({
  open,
  soundEnabled,
  hapticsEnabled,
  wsConnected,
  onClose,
  onToggleSound,
  onToggleHaptics,
  onOpenEditProfile,
  onOpenAdmin,
}: SettingsModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div
        className="animate-modal-enter w-full max-w-md overflow-hidden rounded-t-3xl border border-white/15 bg-[#12131a] shadow-2xl sm:rounded-2xl"
        style={{ paddingBottom: 'var(--safe-bottom)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Settings className="h-5 w-5 text-violet-400" />
            <h2
              id="settings-modal-title"
              className="font-display text-lg font-bold text-white"
            >
              Настройки
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть настройки"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-5">
          {/* Sound Toggle */}
          <div className="flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#181a24] px-4 py-3.5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300">
                <Volume2 className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-bold text-white">Звуковые эффекты</p>
                <p className="text-xs text-slate-400">
                  Звуки ходов, взятий и победы
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={soundEnabled}
              onClick={onToggleSound}
              className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                soundEnabled ? 'bg-violet-600' : 'bg-slate-700'
              }`}
            >
              <span
                className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  soundEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Telegram Haptics Toggle */}
          <div className="flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#181a24] px-4 py-3.5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
                <Smartphone className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-bold text-white">
                  Виброотклик Telegram
                </p>
                <p className="text-xs text-slate-400">
                  Тактильный отклик при нажатиях и взятиях
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={hapticsEnabled}
              onClick={onToggleHaptics}
              className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                hapticsEnabled ? 'bg-violet-600' : 'bg-slate-700'
              }`}
            >
              <span
                className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  hapticsEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Language & Connection Info */}
          <div className="flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#181a24] px-4 py-3.5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-700/40 text-slate-300">
                <Globe className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-bold text-white">Язык и сервер</p>
                <p className="text-xs text-slate-400">
                  Русский · {wsConnected ? 'Соединение активно' : 'Переподключение...'}
                </p>
              </div>
            </div>
          </div>

          {/* Profile Settings Shortcut */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              onClose();
              onOpenEditProfile();
            }}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-violet-500/40 bg-violet-600/20 px-4 text-sm font-bold text-violet-200 transition-colors hover:bg-violet-600/30 active:scale-[0.98]"
          >
            <UserCog className="h-4 w-4" />
            <span>Редактировать профиль</span>
          </button>

          {/* Admin Settings Shortcut */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              onClose();
              onOpenAdmin();
            }}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/12 px-4 text-xs font-bold text-emerald-200 transition-colors hover:bg-emerald-500/22 active:scale-[0.98]"
          >
            <Shield className="h-4 w-4" />
            <span>Панель администратора (каналы и призы)</span>
          </button>
        </div>
      </div>
    </div>
  );
}
