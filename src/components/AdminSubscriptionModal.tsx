import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  ImagePlus,
  KeyRound,
  Loader2,
  Plus,
  Shield,
  ShieldAlert,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import type {
  AdminChannelCheckResult,
  AdminChannelConfig,
  AdminSubscriptionConfig,
  ReferralPrizesConfig,
} from '../shared/types';
import { triggerHaptic } from '../services/telegram';

interface AdminSubscriptionModalProps {
  open: boolean;
  sessionToken: string | null;
  onClose: () => void;
  onConfigChanged: () => Promise<unknown>;
}

interface AdminStatusResponse {
  isTelegramAdmin: boolean;
  passcodeConfigured: boolean;
  needsFirstRunSetup: boolean;
  adminAuthenticated: boolean;
}

export function AdminSubscriptionModal({
  open,
  sessionToken,
  onClose,
  onConfigChanged,
}: AdminSubscriptionModalProps) {
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [statusInfo, setStatusInfo] = useState<AdminStatusResponse | null>(
    null,
  );
  const [loadingStatus, setLoadingStatus] = useState(false);

  const [passcodeInput, setPasscodeInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [config, setConfig] = useState<AdminSubscriptionConfig | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  // Primary mandatory channel quick-replace form
  const [primaryChannelInput, setPrimaryChannelInput] = useState('');
  const [primaryTitle, setPrimaryTitle] = useState('');
  const [primaryUrl, setPrimaryUrl] = useState('');
  const [primaryLogoUrl, setPrimaryLogoUrl] = useState<string | null>(null);
  const [uploadingPrimaryLogo, setUploadingPrimaryLogo] = useState(false);

  // Add channel form
  const [newTitle, setNewTitle] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newChatId, setNewChatId] = useState('');
  const [newLogoUrl, setNewLogoUrl] = useState<string | null>(null);
  const [uploadingNewLogo, setUploadingNewLogo] = useState(false);

  // Edit channel state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editChatId, setEditChatId] = useState('');
  const [editLogoUrl, setEditLogoUrl] = useState<string | null>(null);
  const [uploadingEditLogo, setUploadingEditLogo] = useState(false);

  // Bot diagnostics
  const [botReport, setBotReport] = useState<{
    botUsername: string | null;
    results: AdminChannelCheckResult[];
  } | null>(null);
  const [checkingBot, setCheckingBot] = useState(false);

  // Manual referral competition prizes
  const [firstPrizeInput, setFirstPrizeInput] = useState('');
  const [secondPrizeInput, setSecondPrizeInput] = useState('');
  const [thirdPrizeInput, setThirdPrizeInput] = useState('');
  const [savingPrizes, setSavingPrizes] = useState(false);

  const buildAdminHeaders = useCallback(
    (overrideToken?: string | null) => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (sessionToken) {
        headers.Authorization = `Bearer ${sessionToken}`;
      }
      const activeAdminToken = overrideToken ?? adminToken;
      if (activeAdminToken) {
        headers['x-admin-token'] = activeAdminToken;
      }
      return headers;
    },
    [adminToken, sessionToken],
  );

  const fetchConfig = useCallback(
    async (overrideToken?: string | null) => {
      setLoadingConfig(true);
      setActionError(null);
      try {
        const headers = buildAdminHeaders(overrideToken);
        const [subRes, prizesRes] = await Promise.all([
          fetch('/api/admin/subscription', { headers }),
          fetch('/api/admin/referral-prizes', { headers }),
        ]);

        const data = await subRes.json().catch(() => ({}));
        if (!subRes.ok) {
          throw new Error(data.error || 'Не удалось загрузить конфигурацию');
        }
        const loaded = data.config as AdminSubscriptionConfig;
        setConfig(loaded);
        const firstChannel = loaded.channels[0];
        if (firstChannel) {
          setPrimaryChannelInput(firstChannel.chatId || firstChannel.url);
          setPrimaryTitle(firstChannel.title);
          setPrimaryUrl(firstChannel.url);
          setPrimaryLogoUrl(firstChannel.logoUrl);
        } else {
          setPrimaryChannelInput('');
          setPrimaryTitle('');
          setPrimaryUrl('');
          setPrimaryLogoUrl(null);
        }

        if (prizesRes.ok) {
          const prizesData = await prizesRes.json().catch(() => ({}));
          const prizes = prizesData.prizes as ReferralPrizesConfig | undefined;
          setFirstPrizeInput(prizes?.firstPrize ?? '');
          setSecondPrizeInput(prizes?.secondPrize ?? '');
          setThirdPrizeInput(prizes?.thirdPrize ?? '');
        }
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : 'Ошибка загрузки настроек',
        );
      } finally {
        setLoadingConfig(false);
      }
    },
    [buildAdminHeaders],
  );

  useEffect(() => {
    if (!open || !sessionToken) return;
    let active = true;

    async function loadAdminStatus() {
      setLoadingStatus(true);
      setAuthError(null);
      try {
        const res = await fetch('/api/admin/status', {
          headers: buildAdminHeaders(),
        });
        if (!res.ok) throw new Error('Не удалось проверить статус администратора');
        const info = (await res.json()) as AdminStatusResponse;
        if (!active) return;
        setStatusInfo(info);
        if (info.adminAuthenticated) {
          await fetchConfig();
        }
      } catch (err) {
        if (!active) return;
        setAuthError(
          err instanceof Error ? err.message : 'Ошибка доступа к панели',
        );
      } finally {
        if (active) setLoadingStatus(false);
      }
    }

    loadAdminStatus();
    return () => {
      active = false;
    };
  }, [open, sessionToken, buildAdminHeaders, fetchConfig]);

  if (!open) return null;

  const isAuthenticated = Boolean(statusInfo?.adminAuthenticated || adminToken);

  const handleClaimOrLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToken) return;
    triggerHaptic('move');
    setAuthBusy(true);
    setAuthError(null);
    const endpoint = statusInfo?.needsFirstRunSetup
      ? '/api/admin/claim'
      : '/api/admin/login';

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.adminToken) {
        throw new Error(data.error || 'Неверный пароль администратора');
      }
      setAdminToken(data.adminToken);
      setPasscodeInput('');
      setStatusInfo((prev) =>
        prev ? { ...prev, adminAuthenticated: true, needsFirstRunSetup: false } : prev,
      );
      await fetchConfig(data.adminToken);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Ошибка входа администратора',
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const uploadLogoFile = async (
    file: File,
    onDone: (logoUrl: string) => void,
    setUploading: (v: boolean) => void,
  ) => {
    setUploading(true);
    setActionError(null);
    try {
      if (file.size > 1.5 * 1024 * 1024) {
        throw new Error('Размер логотипа не должен превышать 1.5 МБ');
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
        reader.readAsDataURL(file);
      });

      const res = await fetch('/api/admin/channels/logo', {
        method: 'POST',
        headers: buildAdminHeaders(),
        body: JSON.stringify({ filename: file.name, dataBase64: dataUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.logoUrl) {
        throw new Error(data.error || 'Не удалось загрузить логотип');
      }
      onDone(data.logoUrl);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Ошибка загрузки логотипа',
      );
    } finally {
      setUploading(false);
    }
  };

  const handleUpdateSettings = async (updates: {
    enabled?: boolean;
    requiredCount?: number;
  }) => {
    triggerHaptic('selection');
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetch('/api/admin/subscription/settings', {
        method: 'PATCH',
        headers: buildAdminHeaders(),
        body: JSON.stringify(updates),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось сохранить настройки');
      }
      setConfig(data.config);
      setActionSuccess('Настройки подписки обновлены');
      await onConfigChanged();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Ошибка сохранения настроек',
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleReplacePrimaryChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    triggerHaptic('move');
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetch('/api/admin/subscription/channel', {
        method: 'PUT',
        headers: buildAdminHeaders(),
        body: JSON.stringify({
          channelInput: primaryChannelInput,
          title: primaryTitle.trim() || undefined,
          url: primaryUrl.trim() || undefined,
          logoUrl: primaryLogoUrl,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось сохранить обязательный канал');
      }
      const updated = data.config as AdminSubscriptionConfig;
      setConfig(updated);
      const first = updated.channels[0];
      if (first) {
        setPrimaryChannelInput(first.chatId || first.url);
        setPrimaryTitle(first.title);
        setPrimaryUrl(first.url);
        setPrimaryLogoUrl(first.logoUrl);
      }
      setEditingId(null);
      setActionSuccess(
        'Обязательный канал обновлён, предыдущий канал заменён и сохранён в базе данных.',
      );
      await onConfigChanged();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Ошибка сохранения канала',
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleAddChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    triggerHaptic('move');
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetch('/api/admin/channels', {
        method: 'POST',
        headers: buildAdminHeaders(),
        body: JSON.stringify({
          title: newTitle,
          url: newUrl,
          chatId: newChatId || undefined,
          logoUrl: newLogoUrl,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось добавить канал');
      }
      setConfig(data.config);
      setNewTitle('');
      setNewUrl('');
      setNewChatId('');
      setNewLogoUrl(null);
      setActionSuccess('Канал добавлен');
      await onConfigChanged();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Ошибка добавления канала',
      );
    } finally {
      setBusyAction(false);
    }
  };

  const startEditChannel = (ch: AdminChannelConfig) => {
    setEditingId(ch.id);
    setEditTitle(ch.title);
    setEditUrl(ch.url);
    setEditChatId(ch.chatId);
    setEditLogoUrl(ch.logoUrl);
    setActionError(null);
  };

  const handleSaveChannelEdit = async (channelId: string) => {
    triggerHaptic('move');
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetch(
        `/api/admin/channels/${encodeURIComponent(channelId)}`,
        {
          method: 'PATCH',
          headers: buildAdminHeaders(),
          body: JSON.stringify({
            title: editTitle,
            url: editUrl,
            chatId: editChatId,
            logoUrl: editLogoUrl,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось обновить канал');
      }
      setConfig(data.config);
      setEditingId(null);
      setActionSuccess('Канал обновлён');
      await onConfigChanged();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Ошибка сохранения канала',
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteChannel = async (channelId: string) => {
    triggerHaptic('selection');
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetch(
        `/api/admin/channels/${encodeURIComponent(channelId)}`,
        {
          method: 'DELETE',
          headers: buildAdminHeaders(),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось удалить канал');
      }
      setConfig(data.config);
      if (editingId === channelId) setEditingId(null);
      setActionSuccess('Канал удалён');
      await onConfigChanged();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Ошибка удаления канала',
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleCheckBotPermissions = async () => {
    triggerHaptic('selection');
    setCheckingBot(true);
    setActionError(null);
    try {
      const res = await fetch('/api/admin/channels/check-bot', {
        method: 'POST',
        headers: buildAdminHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Ошибка проверки бота');
      }
      setBotReport(data);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Ошибка проверки прав бота',
      );
    } finally {
      setCheckingBot(false);
    }
  };

  const handleSavePrizes = async (e: React.FormEvent) => {
    e.preventDefault();
    triggerHaptic('move');
    setSavingPrizes(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetch('/api/admin/referral-prizes', {
        method: 'PUT',
        headers: buildAdminHeaders(),
        body: JSON.stringify({
          firstPrize: firstPrizeInput,
          secondPrize: secondPrizeInput,
          thirdPrize: thirdPrizeInput,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось сохранить призы конкурса');
      }
      const saved = data.prizes as ReferralPrizesConfig;
      setFirstPrizeInput(saved.firstPrize);
      setSecondPrizeInput(saved.secondPrize);
      setThirdPrizeInput(saved.thirdPrize);
      setActionSuccess(
        'Призы реферального конкурса сохранены в базе данных и обновлены для всех игроков.',
      );
      await onConfigChanged();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Ошибка сохранения призов конкурса',
      );
    } finally {
      setSavingPrizes(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-sub-modal-title"
    >
      <div
        className="animate-modal-enter flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-white/15 bg-[#12131a] text-white shadow-2xl sm:rounded-2xl"
        style={{ paddingBottom: 'var(--safe-bottom)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Shield className="h-5 w-5 text-emerald-400" />
            <div>
              <h2
                id="admin-sub-modal-title"
                className="font-display text-lg font-bold text-white"
              >
                Панель администратора
              </h2>
              <p className="text-[11px] text-slate-400">
                Управление обязательными каналами и призами конкурса
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть панель администратора"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {loadingStatus ? (
            <div className="flex flex-col items-center justify-center py-12">
              <Loader2 className="h-7 w-7 animate-spin text-emerald-400" />
              <p className="mt-3 text-xs text-slate-400">Проверка прав доступа...</p>
            </div>
          ) : !isAuthenticated ? (
            <form
              onSubmit={handleClaimOrLogin}
              className="mx-auto max-w-sm space-y-4 py-4"
            >
              <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-[#181a24] p-4">
                <KeyRound className="h-6 w-6 shrink-0 text-emerald-400" />
                <div>
                  <p className="text-sm font-bold text-white">
                    {statusInfo?.needsFirstRunSetup
                      ? 'Первичная настройка пароля'
                      : 'Вход администратора'}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {statusInfo?.needsFirstRunSetup
                      ? 'Задайте пароль администратора для управления обязательными каналами (минимум 6 символов).'
                      : 'Введите пароль администратора (или задайте ADMIN_PASSCODE / ADMIN_TELEGRAM_IDS на сервере).'}
                  </p>
                </div>
              </div>

              <div>
                <label
                  htmlFor="admin-passcode-input"
                  className="mb-1.5 block text-xs font-semibold text-slate-300"
                >
                  {statusInfo?.needsFirstRunSetup
                    ? 'Новый пароль администратора'
                    : 'Пароль администратора'}
                </label>
                <input
                  id="admin-passcode-input"
                  type="password"
                  required
                  minLength={statusInfo?.needsFirstRunSetup ? 6 : 1}
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="••••••••"
                  className="min-h-[46px] w-full rounded-xl border border-white/10 bg-[#0b0c11] px-3.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>

              {authError && (
                <p className="text-xs font-semibold text-rose-400" role="alert">
                  {authError}
                </p>
              )}

              <button
                type="submit"
                disabled={authBusy}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-sm font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {authBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : statusInfo?.needsFirstRunSetup ? (
                  'Сохранить пароль и открыть'
                ) : (
                  'Войти'
                )}
              </button>
            </form>
          ) : loadingConfig && !config ? (
            <div className="flex flex-col items-center justify-center py-12">
              <Loader2 className="h-7 w-7 animate-spin text-emerald-400" />
              <p className="mt-3 text-xs text-slate-400">
                Загрузка конфигурации каналов...
              </p>
            </div>
          ) : config ? (
            <div className="space-y-5">
              {actionError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-xs font-semibold text-rose-300"
                >
                  {actionError}
                </div>
              )}
              {actionSuccess && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-xs font-semibold text-emerald-300">
                  {actionSuccess}
                </div>
              )}

              {/* Global Subscription Toggle & Required Count */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#181a24] p-4">
                  <div>
                    <p className="text-sm font-bold text-white">
                      Обязательная подписка
                    </p>
                    <p className="text-xs text-slate-400">
                      {config.enabled
                        ? 'Экран подписки активен'
                        : 'Отключена для всех игроков'}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    disabled={busyAction}
                    aria-checked={config.enabled}
                    onClick={() =>
                      handleUpdateSettings({ enabled: !config.enabled })
                    }
                    className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                      config.enabled ? 'bg-emerald-500' : 'bg-slate-700'
                    }`}
                  >
                    <span
                      className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                        config.enabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#181a24] p-4">
                  <div>
                    <p className="text-sm font-bold text-white">
                      Требуется каналов
                    </p>
                    <p className="text-xs text-slate-400">
                      Из {config.channels.length} добавленных
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyAction || config.requiredCount <= 0}
                      onClick={() =>
                        handleUpdateSettings({
                          requiredCount: Math.max(0, config.requiredCount - 1),
                        })
                      }
                      className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#232635] text-sm font-bold text-white hover:bg-white/10 disabled:opacity-40"
                    >
                      −
                    </button>
                    <span className="font-mono-tabular w-8 text-center text-base font-extrabold text-emerald-300">
                      {config.requiredCount}
                    </span>
                    <button
                      type="button"
                      disabled={busyAction || config.requiredCount >= 20}
                      onClick={() =>
                        handleUpdateSettings({
                          requiredCount: config.requiredCount + 1,
                        })
                      }
                      className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#232635] text-sm font-bold text-white hover:bg-white/10 disabled:opacity-40"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              {/* Bot Status & Check */}
              <div className="flex flex-col justify-between gap-3 rounded-2xl border border-white/10 bg-[#181a24] p-4 sm:flex-row sm:items-center">
                <div className="flex items-center gap-3">
                  {config.botConfigured ? (
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
                  ) : (
                    <ShieldAlert className="h-5 w-5 shrink-0 text-amber-400" />
                  )}
                  <div>
                    <p className="text-xs font-bold text-white">
                      {config.botConfigured
                        ? 'TELEGRAM_BOT_TOKEN подключён на сервере'
                        : 'TELEGRAM_BOT_TOKEN не настроен в переменных окружения'}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Для проверки через getChatMember бот должен быть администратором каждого канала.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={checkingBot}
                  onClick={handleCheckBotPermissions}
                  className="flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 text-xs font-bold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                >
                  {checkingBot ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    'Проверить бота'
                  )}
                </button>
              </div>

              {botReport && (
                <div className="space-y-1.5 rounded-xl border border-white/10 bg-[#0d0f15] p-3 text-xs">
                  <p className="font-bold text-slate-200">
                    Диагностика бота{' '}
                    {botReport.botUsername ? `@${botReport.botUsername}` : ''}
                  </p>
                  {botReport.results.map((r) => (
                    <div
                      key={r.channelId}
                      className="flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span className="truncate text-slate-300">
                        {r.title} ({r.chatId})
                      </span>
                      <span
                        className={
                          r.ok
                            ? 'font-semibold text-emerald-400'
                            : 'font-semibold text-rose-400'
                        }
                      >
                        {r.ok ? `Админ (${r.botStatus})` : r.error}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Referral Competition Prizes Management */}
              <form
                onSubmit={handleSavePrizes}
                className="space-y-3 rounded-2xl border border-amber-500/35 bg-[#17161e] p-4"
              >
                <div className="flex items-start gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-300">
                    <Trophy className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-display text-sm font-bold text-amber-300">
                      Призы реферального конкурса
                    </h3>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Укажите вручную описание приза для каждого призового места. Текст увидят все игроки в разделе конкурса приглашений.
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label
                      htmlFor="admin-first-prize-input"
                      className="mb-1 block text-[11px] font-semibold text-amber-200"
                    >
                      🥇 1-е место — приз
                    </label>
                    <input
                      id="admin-first-prize-input"
                      type="text"
                      maxLength={240}
                      value={firstPrizeInput}
                      onChange={(e) => setFirstPrizeInput(e.target.value)}
                      placeholder="Введите описание приза за 1-е место"
                      className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#0b0c11] px-3 text-xs text-white focus:border-amber-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="admin-second-prize-input"
                      className="mb-1 block text-[11px] font-semibold text-slate-200"
                    >
                      🥈 2-е место — приз
                    </label>
                    <input
                      id="admin-second-prize-input"
                      type="text"
                      maxLength={240}
                      value={secondPrizeInput}
                      onChange={(e) => setSecondPrizeInput(e.target.value)}
                      placeholder="Введите описание приза за 2-е место"
                      className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#0b0c11] px-3 text-xs text-white focus:border-amber-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="admin-third-prize-input"
                      className="mb-1 block text-[11px] font-semibold text-orange-200"
                    >
                      🥉 3-е место — приз
                    </label>
                    <input
                      id="admin-third-prize-input"
                      type="text"
                      maxLength={240}
                      value={thirdPrizeInput}
                      onChange={(e) => setThirdPrizeInput(e.target.value)}
                      placeholder="Введите описание приза за 3-е место"
                      className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#0b0c11] px-3 text-xs text-white focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingPrizes || busyAction}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 text-xs font-extrabold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50"
                >
                  {savingPrizes ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <span>Сохранить призы</span>
                  )}
                </button>
              </form>

              {/* Primary Mandatory Channel Replace & Save */}
              <form
                onSubmit={handleReplacePrimaryChannel}
                className="space-y-3 rounded-2xl border border-emerald-500/35 bg-[#151a1b] p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-bold text-emerald-300">
                      Обязательный Telegram-канал
                    </h3>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Укажите @username или ID канала (-100...) — сохранение заменит старый канал и зафиксирует новый в базе данных.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="admin-primary-channel-input"
                      className="mb-1 block text-[11px] font-semibold text-slate-300"
                    >
                      Username или ID канала
                    </label>
                    <input
                      id="admin-primary-channel-input"
                      type="text"
                      required
                      value={primaryChannelInput}
                      onChange={(e) => setPrimaryChannelInput(e.target.value)}
                      placeholder="@channel_username или -100..."
                      className="font-mono-tabular min-h-[42px] w-full rounded-xl border border-white/10 bg-[#0b0c11] px-3 text-xs text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="admin-primary-title-input"
                      className="mb-1 block text-[11px] font-semibold text-slate-300"
                    >
                      Название канала (необязательно)
                    </label>
                    <input
                      id="admin-primary-title-input"
                      type="text"
                      maxLength={64}
                      value={primaryTitle}
                      onChange={(e) => setPrimaryTitle(e.target.value)}
                      placeholder="Подтянется автоматически или своё"
                      className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#0b0c11] px-3 text-xs text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    type="text"
                    value={primaryUrl}
                    onChange={(e) => setPrimaryUrl(e.target.value)}
                    placeholder="Ссылка (необязательно для @username; нужна для -100... без @)"
                    className="min-h-[42px] min-w-[200px] flex-1 rounded-xl border border-white/10 bg-[#0b0c11] px-3 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                  <label className="flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl border border-white/10 bg-[#222534] px-3 text-xs font-semibold text-slate-200 hover:bg-white/10">
                    <ImagePlus className="h-3.5 w-3.5 text-emerald-400" />
                    <span>
                      {uploadingPrimaryLogo
                        ? 'Загрузка...'
                        : primaryLogoUrl
                          ? 'Лого ✓'
                          : 'Логотип'}
                    </span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          uploadLogoFile(
                            f,
                            setPrimaryLogoUrl,
                            setUploadingPrimaryLogo,
                          );
                        }
                      }}
                    />
                  </label>
                  {primaryLogoUrl && (
                    <button
                      type="button"
                      onClick={() => setPrimaryLogoUrl(null)}
                      className="min-h-[42px] rounded-xl bg-rose-500/15 px-3 text-xs font-semibold text-rose-300"
                    >
                      Убрать
                    </button>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={busyAction || uploadingPrimaryLogo}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {busyAction ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  <span>Сохранить канал</span>
                </button>
              </form>

              {/* Existing Channels List */}
              <div className="space-y-2.5">
                <h3 className="font-display text-sm font-bold text-white">
                  Текущие каналы ({config.channels.length})
                </h3>

                {config.channels.map((ch) => {
                  const isEditing = editingId === ch.id;
                  return (
                    <div
                      key={ch.id}
                      className="rounded-2xl border border-white/10 bg-[#181a24] p-3.5"
                    >
                      {isEditing ? (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            <input
                              type="text"
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              placeholder="Название канала"
                              className="min-h-[42px] rounded-xl border border-white/10 bg-[#0b0c11] px-3 text-xs text-white focus:border-emerald-500 focus:outline-none"
                            />
                            <input
                              type="text"
                              value={editUrl}
                              onChange={(e) => setEditUrl(e.target.value)}
                              placeholder="https://t.me/channel"
                              className="min-h-[42px] rounded-xl border border-white/10 bg-[#0b0c11] px-3 text-xs text-white focus:border-emerald-500 focus:outline-none"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-2.5">
                            <input
                              type="text"
                              value={editChatId}
                              onChange={(e) => setEditChatId(e.target.value)}
                              placeholder="@channel или -100..."
                              className="font-mono-tabular min-h-[42px] min-w-[160px] flex-1 rounded-xl border border-white/10 bg-[#0b0c11] px-3 text-xs text-white focus:border-emerald-500 focus:outline-none"
                            />
                            <label className="flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl border border-white/10 bg-[#222534] px-3 text-xs font-semibold text-slate-200 hover:bg-white/10">
                              <ImagePlus className="h-3.5 w-3.5 text-emerald-400" />
                              <span>
                                {uploadingEditLogo ? 'Загрузка...' : 'Логотип'}
                              </span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) {
                                    uploadLogoFile(
                                      f,
                                      setEditLogoUrl,
                                      setUploadingEditLogo,
                                    );
                                  }
                                }}
                              />
                            </label>
                            {editLogoUrl && (
                              <button
                                type="button"
                                onClick={() => setEditLogoUrl(null)}
                                className="min-h-[42px] rounded-xl bg-rose-500/15 px-3 text-xs font-semibold text-rose-300"
                              >
                                Убрать лого
                              </button>
                            )}
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={busyAction || uploadingEditLogo}
                              onClick={() => handleSaveChannelEdit(ch.id)}
                              className="min-h-[40px] flex-1 rounded-xl bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                            >
                              Сохранить
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="min-h-[40px] rounded-xl bg-[#242736] px-4 text-xs font-semibold text-slate-300"
                            >
                              Отмена
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                          <div className="flex min-w-0 items-center gap-3">
                            {ch.logoUrl ? (
                              <img
                                src={ch.logoUrl}
                                alt={ch.title}
                                referrerPolicy="no-referrer"
                                className="h-11 w-11 shrink-0 rounded-xl object-cover ring-1 ring-white/15"
                              />
                            ) : (
                              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 font-display text-xs font-bold text-emerald-300">
                                TG
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-white">
                                {ch.title}
                              </p>
                              <p className="font-mono-tabular truncate text-[11px] text-slate-400">
                                {ch.url} · ID: {ch.chatId}
                              </p>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => startEditChannel(ch)}
                              className="flex min-h-[38px] items-center gap-1 rounded-xl border border-white/10 bg-[#222534] px-3 text-xs font-semibold text-slate-200 hover:border-emerald-400/40"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              <span>Изменить</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => handleDeleteChannel(ch.id)}
                              aria-label={`Удалить ${ch.title}`}
                              className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-white/10 bg-[#222534] text-slate-400 hover:border-rose-500/40 hover:text-rose-400 disabled:opacity-45"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Add New Channel Form */}
              <form
                onSubmit={handleAddChannel}
                className="space-y-3 rounded-2xl border border-dashed border-emerald-500/35 bg-[#141720] p-4"
              >
                <p className="font-display text-sm font-bold text-emerald-300">
                  Добавить новый канал
                </p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={64}
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="Название канала"
                    className="min-h-[42px] rounded-xl border border-white/10 bg-[#0b0c11] px-3 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                  <input
                    type="text"
                    required
                    value={newUrl}
                    onChange={(e) => setNewUrl(e.target.value)}
                    placeholder="Ссылка (https://t.me/channel)"
                    className="min-h-[42px] rounded-xl border border-white/10 bg-[#0b0c11] px-3 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    type="text"
                    value={newChatId}
                    onChange={(e) => setNewChatId(e.target.value)}
                    placeholder="Chat ID (@username или -100... для приватных)"
                    className="font-mono-tabular min-h-[42px] min-w-[180px] flex-1 rounded-xl border border-white/10 bg-[#0b0c11] px-3 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                  <label className="flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl border border-white/10 bg-[#222534] px-3 text-xs font-semibold text-slate-200 hover:bg-white/10">
                    <ImagePlus className="h-3.5 w-3.5 text-emerald-400" />
                    <span>
                      {uploadingNewLogo
                        ? 'Загрузка...'
                        : newLogoUrl
                          ? 'Лого загружен ✓'
                          : 'Загрузить логотип'}
                    </span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          uploadLogoFile(f, setNewLogoUrl, setUploadingNewLogo);
                        }
                      }}
                    />
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={busyAction || uploadingNewLogo}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  <span>Добавить канал</span>
                </button>
              </form>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
