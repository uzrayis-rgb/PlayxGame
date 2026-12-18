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
import type { HiddenWordOverviewData } from '../shared/types';
import { openTelegramUrl, triggerHaptic } from '../services/telegram';
import hiddenWordCoverImg from '../assets/images/hidden_word_cover_1797501992488.jpg';

interface HiddenWordGuideModalProps {
  open: boolean;
  sessionToken: string | null;
  onClose: () => void;
}

const UZ_STEPS = [
  'PLAYX GAME botini Telegram guruhingizga qo‘shing. Bot guruhdagi javoblarni o‘qiy olishi uchun uni guruh admini qiling yoki @BotFather da Group Privacy ni o‘chiring.',
  'Har bir ishtirokchi guruhda o‘yinga qo‘shilishdan oldin botning shaxsiy chatini ochib /start tugmasini bosishi shart.',
  'Guruhda /soz buyrug‘ini yuboring, kamida 3 ta o‘yinchi «➕ O‘yinga qo‘shilish» tugmasini bossin.',
  'Guruh administratori «▶️ O‘yinni boshlash» tugmasini bosadi — navbati kelgan ishtirokchi «So‘zni ko‘rish» tugmasini bosib o‘z so‘zini ko‘radi va keyin «Keyingi ishtirokchi» tugmasi orqali navbatni uzatadi!',
];

const UZ_COMMANDS = [
  { cmd: '/soz', desc: 'Guruhda yangi Yashirin So‘z o‘yinini ochish' },
  { cmd: '/sozholat', desc: 'Joriy raund, qolgan vaqt va hisob jadvali' },
  { cmd: '/sozyordam', desc: 'O‘yin qoidalari va ko‘rsatmalar (o‘zbek tilida)' },
  { cmd: '/soztoxtat', desc: 'Faol o‘yinni to‘xtatish (faqat adminlar)' },
];

const UZ_CATEGORIES = [
  '🐾 Hayvonlar',
  '🍎 Mevalar',
  '🍽 Taomlar',
  '🚗 Transport',
  '👨‍⚕️ Kasblar',
  '🛋 Uy buyumlari',
  '🌿 Tabiat',
  '🏛 Joylar',
  '⚽ Sport',
  '🎒 Kundalik buyumlar',
];

export function HiddenWordGuideModal({
  open,
  sessionToken,
  onClose,
}: HiddenWordGuideModalProps) {
  const [overview, setOverview] = useState<HiddenWordOverviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    if (!open || !sessionToken) return;
    let active = true;
    setLoading(true);
    fetch('/api/soz/overview', {
      headers: { Authorization: `Bearer ${sessionToken}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.sozOverview) return;
        setOverview(data.sozOverview as HiddenWordOverviewData);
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

  const openBotPmUrl = overview?.botUsername
    ? `https://t.me/${encodeURIComponent(overview.botUsername)}?start=soz`
    : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="soz-modal-title"
    >
      <div
        className="animate-modal-enter flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-violet-500/35 bg-[#0d0c14] text-white shadow-2xl sm:rounded-2xl"
        style={{ paddingBottom: 'var(--safe-bottom)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cover & Header */}
        <div className="relative aspect-[16/8] w-full shrink-0 overflow-hidden border-b border-white/10 bg-[#171327]">
          {!imgFailed ? (
            <img
              src={hiddenWordCoverImg}
              alt="PLAYX GAME Yashirin So‘z"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-950 via-[#141122] to-black">
              <span className="font-display text-2xl font-extrabold text-violet-200">
                YASHIRIN SO‘Z
              </span>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0d0c14] via-[#0d0c14]/60 to-black/30" />

          <button
            type="button"
            onClick={onClose}
            aria-label="Yopish"
            className="absolute top-3 right-3 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-black/70 text-white backdrop-blur-md hover:bg-black/90"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="absolute bottom-3 left-5 right-5">
            <p className="text-xs font-semibold text-violet-300">
              PLAYX GAME · Telegram guruh o‘yini
            </p>
            <h2
              id="soz-modal-title"
              className="font-display text-2xl font-extrabold text-white"
            >
              Yashirin So‘z
            </h2>
            <p className="mt-0.5 text-xs text-slate-300">
              Guruh chatlarida o‘zbekcha maxfiy so‘zlarni topish · Kamida 3 o‘yinchi
            </p>
          </div>
        </div>

        {/* Scrollable Uzbek Content */}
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
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-violet-500/35 bg-[#171524] px-4 text-xs font-bold whitespace-nowrap text-violet-200 hover:bg-violet-600/20"
              >
                <Shield className="h-4 w-4 shrink-0" />
                <span>Botda /start bosish</span>
              </button>
            )}

            <button
              type="button"
              onClick={async () => {
                triggerHaptic('selection');
                try {
                  await navigator.clipboard.writeText('/soz');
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
                  <span className="text-emerald-300">/soz nusxalandi!</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  <span>/soz ni nusxalash</span>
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
                  Yashirin So‘z statistikasi
                </h3>
              </div>
              {loading && (
                <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
              )}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-white/8 bg-[#191726] p-3">
                <p className="text-[11px] text-slate-400">
                  Guruhlardagi faol o‘yinlar
                </p>
                <p className="font-mono-tabular mt-1 text-xl font-extrabold text-violet-300">
                  {overview?.activeGroupGamesCount ?? 0}
                </p>
              </div>
              <div className="rounded-xl border border-white/8 bg-[#191726] p-3">
                <p className="text-[11px] text-slate-400">
                  Yakunlangan o‘yinlar
                </p>
                <p className="font-mono-tabular mt-1 text-xl font-extrabold text-white">
                  {overview?.totalFinishedGamesCount ?? 0}
                </p>
              </div>
            </div>

            {overview?.myStats ? (
              <div className="mt-3 rounded-xl border border-violet-500/25 bg-[#181626] p-3 text-xs">
                <p className="font-bold text-violet-200">Sizning natijalaringiz</p>
                <p className="font-mono-tabular mt-1 text-slate-300">
                  {overview.myStats.totalPoints} ochko · {overview.myStats.roundsWon} ta topilgan so‘z · {overview.myStats.gamesWon} ta g‘alaba
                </p>
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-400">
                Shaxsiy statistikani ko‘rish uchun Telegram guruhida birinchi o‘yinni o‘ynang.
              </p>
            )}
          </div>

          {/* Step-by-step instructions */}
          <div className="rounded-2xl border border-white/10 bg-[#13121c] p-4">
            <h3 className="font-display text-sm font-bold text-white">
              O‘yinni qanday boshlash mumkin
            </h3>
            <ol className="mt-2.5 space-y-2 text-xs leading-relaxed text-slate-300">
              {UZ_STEPS.map((step, i) => (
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
                Telegram guruh buyruqlari
              </h3>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {UZ_COMMANDS.map((c) => (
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

          {/* Word Categories */}
          <div className="rounded-2xl border border-white/10 bg-[#13121c] p-4">
            <h3 className="font-display text-sm font-bold text-white">
              O‘zbekcha so‘zlar bazasi (10 ta toifa · 290+ so‘z)
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              {UZ_CATEGORIES.join(' · ')}
            </p>
          </div>

          {overview && overview.topPlayers.length > 0 && (
            <div className="rounded-2xl border border-white/10 bg-[#13121c] p-4">
              <h3 className="font-display text-sm font-bold text-white">
                Eng yaxshi o‘yinchilar reytingi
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
                      {p.totalPoints} ochko · {p.roundsWon} so‘z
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
