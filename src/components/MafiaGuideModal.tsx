import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Shield,
  Terminal,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import type { MafiaLanguage, MafiaOverviewData } from '../shared/types';
import { openTelegramUrl, triggerHaptic } from '../services/telegram';
import mafiaCoverImg from '../assets/images/mafia_telegram_cover_1797499961454.jpg';

interface MafiaGuideModalProps {
  open: boolean;
  sessionToken: string | null;
  onClose: () => void;
}

const MODAL_COPY: Record<
  MafiaLanguage,
  {
    title: string;
    subtitle: string;
    addBotBtn: string;
    openBotBtn: string;
    copyCmdBtn: string;
    copied: string;
    howTitle: string;
    howSteps: string[];
    commandsTitle: string;
    commands: Array<{ cmd: string; desc: string }>;
    rolesTitle: string;
    roles: Array<{ badge: string; name: string; desc: string }>;
    statsTitle: string;
    activeGamesLabel: string;
    finishedGamesLabel: string;
    myStatsLabel: string;
    noStats: string;
    topTitle: string;
    close: string;
  }
> = {
  ru: {
    title: 'Классическая Мафия',
    subtitle: 'Telegram-бот ведущий для групповых чатов · 6–20 игроков',
    addBotBtn: 'Добавить бота в группу',
    openBotBtn: 'Открыть бота в ЛС',
    copyCmdBtn: 'Скопировать /mafia',
    copied: 'Команда /mafia скопирована!',
    howTitle: 'Как запустить партию в группе',
    howSteps: [
      'Добавьте бота PLAYX GAME в вашу группу Telegram и разрешите ему отправку сообщений.',
      'Каждый участник должен один раз запустить бота в личных сообщениях, чтобы получать свою секретную роль.',
      'Отправьте команду /mafia в группе, нажмите «Присоединиться» и дождитесь 6–20 игроков.',
      'Ведущий нажимает «Начать игру» — бот автоматически управляет ночью, проверками, лечением, днём и голосованием!',
    ],
    commandsTitle: 'Команды в Telegram-группе',
    commands: [
      { cmd: '/mafia', desc: 'Открыть регистрацию игроков в группе' },
      { cmd: '/mafiastatus', desc: 'Текущая фаза, таймер и список живых игроков' },
      { cmd: '/mafiahelp', desc: 'Правила и подсказки по ролям' },
      { cmd: '/stopmafia', desc: 'Остановить текущую партию (ведущий или админ)' },
    ],
    rolesTitle: 'Роли (адаптивно от 6 до 20 игроков)',
    roles: [
      {
        badge: '👑',
        name: 'Дон',
        desc: 'Глава Мафии; участвует в общем выборе жертвы ночью и решает при ничьей.',
      },
      {
        badge: '🔫',
        name: 'Мафия',
        desc: 'Команда Мафии; каждую ночь коллективно выбирает цель в личных сообщениях.',
      },
      {
        badge: '🕵️',
        name: 'Комиссар',
        desc: 'Каждую ночь проверяет одного игрока и тайно узнаёт, относится ли он к Мафии.',
      },
      {
        badge: '🩺',
        name: 'Врач',
        desc: 'Каждую ночь защищает одного игрока (включая себя) от покушения Мафии.',
      },
      {
        badge: '👤',
        name: 'Мирный житель',
        desc: 'Обсуждает события днём и голосует против подозреваемых на городском совете.',
      },
    ],
    statsTitle: 'Статистика Telegram-Мафии',
    activeGamesLabel: 'Активных столов в группах',
    finishedGamesLabel: 'Завершено партий',
    myStatsLabel: 'Ваши результаты',
    noStats: 'Сыграйте первую партию в любой группе Telegram, чтобы увидеть личную статистику.',
    topTitle: 'Лучшие игроки в Мафию',
    close: 'Закрыть',
  },
  uz: {
    title: 'Klassik Mafiya',
    subtitle: 'Telegram guruhlari uchun bot-boshlovchi · 6–20 o‘yinchi',
    addBotBtn: 'Botni guruhga qo‘shish',
    openBotBtn: 'Botni shaxsiy chatda ochish',
    copyCmdBtn: '/mafia ni nusxalash',
    copied: '/mafia buyrug‘i nusxalandi!',
    howTitle: 'Guruhda o‘yinni qanday boshlash mumkin',
    howSteps: [
      'PLAYX GAME botini Telegram guruhingizga qo‘shing va xabar yuborishga ruxsat bering.',
      'Har bir o‘yinchi maxfiy rolini olish uchun bot bilan shaxsiy chatda bir marta Start bosishi kerak.',
      'Guruhda /mafia buyrug‘ini yuboring, «Qo‘shilish» tugmasini bosing (6–20 o‘yinchi).',
      'Boshlovchi «O‘yinni boshlash» tugmasini bosadi — bot tun, kunduz va ovoz berishni to‘liq avtomatik boshqaradi!',
    ],
    commandsTitle: 'Telegram guruhidagi buyruqlar',
    commands: [
      { cmd: '/mafia', desc: 'Guruhda o‘yinchilarni yig‘ishni boshlash' },
      { cmd: '/mafiastatus', desc: 'Joriy bosqich, taymer va tirik o‘yinchilar' },
      { cmd: '/mafiahelp', desc: 'Qoidalar va rollar haqida ma’lumot' },
      { cmd: '/stopmafia', desc: 'Joriy o‘yinni to‘xtatish (boshlovchi yoki admin)' },
    ],
    rolesTitle: 'Klassik rollar (6–20 o‘yinchiga moslashadi)',
    roles: [
      {
        badge: '👑',
        name: 'Don',
        desc: 'Mafiya boshlig‘i; tungi tanlovda qatnashadi va ovozlar tenglashsa hal qiladi.',
      },
      {
        badge: '🔫',
        name: 'Mafiya',
        desc: 'Har tun shaxsiy xabarda jamoa bilan nishonni tanlaydi.',
      },
      {
        badge: '🕵️',
        name: 'Komissar',
        desc: 'Har tun bir o‘yinchini tekshirib, Mafiya ekanligini aniqlaydi.',
      },
      {
        badge: '🩺',
        name: 'Shifokor',
        desc: 'Har tun bir o‘yinchini (o‘zini ham) Mafiya hujumidan himoya qiladi.',
      },
      {
        badge: '👤',
        name: 'Tinch aholi',
        desc: 'Kunduzgi muhokama va ovoz berish orqali Mafiyani fosh etadi.',
      },
    ],
    statsTitle: 'Telegram Mafiya statistikasi',
    activeGamesLabel: 'Guruhlardagi faol o‘yinlar',
    finishedGamesLabel: 'Yakunlangan o‘yinlar',
    myStatsLabel: 'Sizning natijalaringiz',
    noStats: 'Shaxsiy statistikani ko‘rish uchun Telegram guruhida birinchi o‘yinni o‘ynang.',
    topTitle: 'Mafiya yetakchilari',
    close: 'Yopish',
  },
};

export function MafiaGuideModal({
  open,
  sessionToken,
  onClose,
}: MafiaGuideModalProps) {
  const [lang, setLang] = useState<MafiaLanguage>('ru');
  const [overview, setOverview] = useState<MafiaOverviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  useEffect(() => {
    if (!open || !sessionToken) return;
    let active = true;
    setLoading(true);
    fetch('/api/mafia/overview', {
      headers: { Authorization: `Bearer ${sessionToken}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.mafiaOverview) return;
        setOverview(data.mafiaOverview as MafiaOverviewData);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, sessionToken]);

  if (!open) return null;

  const t = MODAL_COPY[lang];
  const openBotPmUrl = overview?.botUsername
    ? `https://t.me/${encodeURIComponent(overview.botUsername)}?start=mafia`
    : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="mafia-modal-title"
    >
      <div
        className="animate-modal-enter flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-violet-500/30 bg-[#0d0c14] text-white shadow-2xl sm:rounded-2xl"
        style={{ paddingBottom: 'var(--safe-bottom)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cover & Header */}
        <div className="relative aspect-[16/8] w-full shrink-0 overflow-hidden border-b border-white/10">
          <img
            src={mafiaCoverImg}
            alt="PLAYX GAME Мафия"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0d0c14] via-[#0d0c14]/55 to-black/30" />

          <div className="absolute top-3 right-3 flex items-center gap-2">
            <div className="flex items-center rounded-lg border border-white/15 bg-black/70 p-0.5 backdrop-blur-md">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  setLang('ru');
                }}
                className={`rounded-md px-2.5 py-1 text-xs font-bold whitespace-nowrap transition-colors ${
                  lang === 'ru'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                RU
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  setLang('uz');
                }}
                className={`rounded-md px-2.5 py-1 text-xs font-bold whitespace-nowrap transition-colors ${
                  lang === 'uz'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                O‘Z
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t.close}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl bg-black/70 text-white backdrop-blur-md hover:bg-black/90"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="absolute bottom-3 left-5 right-5">
            <p className="text-xs font-semibold text-violet-300">
              PLAYX GAME · Telegram Bot Arena
            </p>
            <h2
              id="mafia-modal-title"
              className="font-display text-2xl font-extrabold text-white"
            >
              {t.title}
            </h2>
            <p className="mt-0.5 text-xs text-slate-300">{t.subtitle}</p>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Primary Action Buttons */}
          <div className="flex flex-col gap-2.5 sm:flex-row">
            {overview?.addToGroupUrl && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('move');
                  openTelegramUrl(overview.addToGroupUrl!);
                }}
                className="flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-4 text-xs font-extrabold whitespace-nowrap text-white shadow-lg shadow-violet-950/60 hover:from-violet-500 hover:to-indigo-500"
              >
                <Users className="h-4 w-4 shrink-0" />
                <span>{t.addBotBtn}</span>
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
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-violet-500/35 bg-[#171524] px-4 text-xs font-bold whitespace-nowrap text-violet-200 hover:bg-violet-600/20"
              >
                <Shield className="h-4 w-4 shrink-0" />
                <span>{t.openBotBtn}</span>
              </button>
            )}

            <button
              type="button"
              onClick={async () => {
                triggerHaptic('selection');
                try {
                  await navigator.clipboard.writeText('/mafia');
                  setCopiedCmd(true);
                  window.setTimeout(() => setCopiedCmd(false), 2000);
                } catch {
                  // Ignore clipboard restrictions
                }
              }}
              className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#15141f] px-4 text-xs font-bold whitespace-nowrap text-slate-200 hover:bg-white/10"
            >
              {copiedCmd ? (
                <>
                  <Check className="h-4 w-4 text-emerald-400" />
                  <span className="text-emerald-300">{t.copied}</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  <span>{t.copyCmdBtn}</span>
                </>
              )}
            </button>
          </div>

          {/* Live Overview Stats */}
          <div className="rounded-2xl border border-white/10 bg-[#13121c] p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Trophy className="h-4 w-4 text-amber-400" />
                <h3 className="font-display text-sm font-bold text-white">
                  {t.statsTitle}
                </h3>
              </div>
              {loading && (
                <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
              )}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-white/8 bg-[#191726] p-3">
                <p className="text-[11px] text-slate-400">{t.activeGamesLabel}</p>
                <p className="font-mono-tabular mt-1 text-xl font-extrabold text-violet-300">
                  {overview?.activeGroupGamesCount ?? 0}
                </p>
              </div>
              <div className="rounded-xl border border-white/8 bg-[#191726] p-3">
                <p className="text-[11px] text-slate-400">
                  {t.finishedGamesLabel}
                </p>
                <p className="font-mono-tabular mt-1 text-xl font-extrabold text-white">
                  {overview?.totalFinishedGamesCount ?? 0}
                </p>
              </div>
            </div>

            {overview?.myStats ? (
              <div className="mt-3 rounded-xl border border-violet-500/25 bg-[#181626] p-3 text-xs">
                <p className="font-bold text-violet-200">{t.myStatsLabel}</p>
                <p className="font-mono-tabular mt-1 text-slate-300">
                  {overview.myStats.wins} / {overview.myStats.gamesPlayed}{' '}
                  {lang === 'uz' ? 'g‘alaba' : 'побед'} ·{' '}
                  {overview.myStats.survivedGames}{' '}
                  {lang === 'uz' ? 'omon qolgan' : 'выживаний'}
                </p>
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-400">{t.noStats}</p>
            )}
          </div>

          {/* Step-by-step instructions */}
          <div className="rounded-2xl border border-white/10 bg-[#13121c] p-4">
            <h3 className="font-display text-sm font-bold text-white">
              {t.howTitle}
            </h3>
            <ol className="mt-2.5 space-y-2 text-xs leading-relaxed text-slate-300">
              {t.howSteps.map((step, i) => (
                <li key={i} className="flex gap-2.5">
                  <span className="font-mono-tabular flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-violet-600/25 text-[11px] font-bold text-violet-300">
                    {i + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>

          {/* Commands */}
          <div className="rounded-2xl border border-white/10 bg-[#13121c] p-4">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-violet-400" />
              <h3 className="font-display text-sm font-bold text-white">
                {t.commandsTitle}
              </h3>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {t.commands.map((c) => (
                <div
                  key={c.cmd}
                  className="rounded-xl border border-white/8 bg-[#191726] px-3 py-2.5"
                >
                  <code className="font-mono-tabular text-xs font-bold text-violet-300">
                    {c.cmd}
                  </code>
                  <p className="mt-0.5 text-[11px] text-slate-400">{c.desc}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Roles */}
          <div className="rounded-2xl border border-white/10 bg-[#13121c] p-4">
            <h3 className="font-display text-sm font-bold text-white">
              {t.rolesTitle}
            </h3>
            <div className="mt-3 space-y-2">
              {t.roles.map((r) => (
                <div
                  key={r.name}
                  className="flex items-start gap-3 rounded-xl border border-white/8 bg-[#191726] px-3 py-2.5"
                >
                  <span className="text-base leading-none">{r.badge}</span>
                  <div>
                    <p className="text-xs font-bold text-white">{r.name}</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                      {r.desc}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {overview && overview.topPlayers.length > 0 && (
            <div className="rounded-2xl border border-white/10 bg-[#13121c] p-4">
              <h3 className="font-display text-sm font-bold text-white">
                {t.topTitle}
              </h3>
              <div className="mt-2.5 divide-y divide-white/8 overflow-hidden rounded-xl border border-white/8 bg-[#181624]">
                {overview.topPlayers.slice(0, 5).map((p, idx) => (
                  <div
                    key={p.telegramId}
                    className="flex items-center justify-between px-3 py-2 text-xs"
                  >
                    <span className="truncate font-semibold text-white">
                      {idx + 1}. {p.displayName}
                    </span>
                    <span className="font-mono-tabular shrink-0 text-violet-300">
                      {p.wins} / {p.gamesPlayed}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
