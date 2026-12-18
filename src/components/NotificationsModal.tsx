import {
  Bell,
  Check,
  CheckCheck,
  Swords,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { AppNotification } from '../shared/types';
import { triggerHaptic } from '../services/telegram';

interface NotificationsModalProps {
  open: boolean;
  notifications: AppNotification[];
  loading: boolean;
  onClose: () => void;
  onMarkAllRead: () => void;
  onRespondFriendRequest: (requestId: string, accept: boolean) => Promise<void>;
  onAcceptGameInvite: (
    roomCode: string,
    notificationId: string,
    unoInviteToken?: string,
  ) => void;
}

export function NotificationsModal({
  open,
  notifications,
  loading,
  onClose,
  onMarkAllRead,
  onRespondFriendRequest,
  onAcceptGameInvite,
}: NotificationsModalProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const hasUnread = notifications.some((n) => !n.read);

  const handleRespond = async (
    notificationId: string,
    requestId: string,
    accept: boolean,
  ) => {
    triggerHaptic('move');
    setBusyId(notificationId);
    setErrorMsg(null);
    try {
      await onRespondFriendRequest(requestId, accept);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Не удалось обработать заявку',
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="notifications-modal-title"
    >
      <div
        className="animate-modal-enter flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-white/15 bg-[#12131a] shadow-2xl sm:rounded-2xl"
        style={{ paddingBottom: 'var(--safe-bottom)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Bell className="h-5 w-5 text-violet-400" />
            <h2
              id="notifications-modal-title"
              className="font-display text-lg font-bold text-white"
            >
              Уведомления
            </h2>
          </div>

          <div className="flex items-center gap-2">
            {hasUnread && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  onMarkAllRead();
                }}
                className="flex min-h-[36px] items-center gap-1.5 rounded-lg bg-white/5 px-2.5 text-xs font-semibold text-violet-300 transition-colors hover:bg-white/10"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span>Прочитать все</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть уведомления"
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {errorMsg && (
            <div className="mb-3 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2.5 text-xs font-semibold text-rose-300">
              {errorMsg}
            </div>
          )}

          {loading && notifications.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">
              Загрузка уведомлений...
            </p>
          ) : notifications.length === 0 ? (
            <div className="rounded-2xl border border-white/8 bg-[#181a24] p-8 text-center">
              <Bell className="mx-auto h-8 w-8 text-slate-500" />
              <p className="mt-3 text-sm font-semibold text-slate-300">
                Новых уведомлений нет
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Здесь будут появляться заявки в друзья, вызовы на партию и игровые события.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {notifications.map((n) => {
                const Icon =
                  n.type === 'game_invite'
                    ? Swords
                    : n.type === 'friend_accepted'
                      ? UserCheck
                      : n.type === 'friend_request'
                        ? UserPlus
                        : Bell;

                return (
                  <div
                    key={n.id}
                    className={`rounded-2xl border p-3.5 transition-colors ${
                      n.read
                        ? 'border-white/8 bg-[#171923]'
                        : 'border-violet-500/35 bg-violet-500/10'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                          n.type === 'game_invite'
                            ? 'bg-amber-500/20 text-amber-300'
                            : n.type === 'friend_accepted'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-violet-500/20 text-violet-300'
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate text-sm font-bold text-white">
                            {n.title}
                          </p>
                          <span className="font-mono-tabular shrink-0 text-[11px] text-slate-500">
                            {new Date(n.createdAt).toLocaleTimeString('ru-RU', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
                          {n.message}
                        </p>

                        {n.type === 'friend_request' &&
                          n.data?.requestId &&
                          !n.read && (
                            <div className="mt-3 flex gap-2">
                              <button
                                type="button"
                                disabled={busyId === n.id}
                                onClick={() =>
                                  handleRespond(
                                    n.id,
                                    n.data!.requestId!,
                                    true,
                                  )
                                }
                                className="flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                              >
                                <Check className="h-3.5 w-3.5" />
                                <span>Принять</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyId === n.id}
                                onClick={() =>
                                  handleRespond(
                                    n.id,
                                    n.data!.requestId!,
                                    false,
                                  )
                                }
                                className="flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#222533] px-3 text-xs font-semibold text-slate-200 hover:bg-rose-600/30 disabled:opacity-50"
                              >
                                <X className="h-3.5 w-3.5" />
                                <span>Отклонить</span>
                              </button>
                            </div>
                          )}

                        {n.type === 'game_invite' &&
                          (n.data?.roomCode || n.data?.unoInviteToken) && (
                            <div className="mt-3">
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic('move');
                                  onAcceptGameInvite(
                                    n.data?.roomCode ?? '',
                                    n.id,
                                    n.data?.unoInviteToken,
                                  );
                                }}
                                className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white hover:bg-violet-500"
                              >
                                <Swords className="h-3.5 w-3.5" />
                                <span>
                                  {n.data?.unoInviteToken
                                    ? `Принять вызов в UNO (${n.data.roomCode ?? 'Комната'})`
                                    : `Принять вызов (${n.data?.roomCode})`}
                                </span>
                              </button>
                            </div>
                          )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
