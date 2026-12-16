import { useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Shield,
} from 'lucide-react';
import type {
  SubscriptionChannelPublic,
  SubscriptionStatus,
} from '../shared/types';
import { PlayxBrandLogo } from './PlayxHeader';
import { openTelegramChannelLink, triggerHaptic } from '../services/telegram';

interface SubscriptionGateScreenProps {
  status: SubscriptionStatus;
  checking: boolean;
  onVerify: () => Promise<SubscriptionStatus | null>;
  onOpenAdmin: () => void;
}

function ChannelLogo({ channel }: { channel: SubscriptionChannelPublic }) {
  const [failed, setFailed] = useState(false);

  if (channel.logoUrl && !failed) {
    return (
      <img
        src={channel.logoUrl}
        alt={channel.title}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="h-12 w-12 shrink-0 rounded-2xl object-cover ring-1 ring-emerald-400/35"
      />
    );
  }

  const initials = channel.title
    .split(' ')
    .filter(Boolean)
    .map((w) => w.charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'TG';

  return (
    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500/30 to-emerald-900/50 font-display text-sm font-extrabold text-emerald-200 ring-1 ring-emerald-400/35">
      {initials}
    </div>
  );
}

function GoldenBellEmblem() {
  return (
    <div className="relative mx-auto flex h-28 w-28 items-center justify-center sm:h-32 sm:w-32">
      <div
        aria-hidden="true"
        className="animate-gold-halo absolute inset-0 rounded-full bg-gradient-to-br from-amber-400/35 via-yellow-500/20 to-emerald-500/10 blur-xl"
      />
      <div className="relative flex h-24 w-24 items-center justify-center rounded-full border border-amber-300/35 bg-gradient-to-b from-amber-400/20 via-amber-500/10 to-black/50 shadow-2xl shadow-amber-950/50 backdrop-blur-md sm:h-28 sm:w-28">
        <svg
          viewBox="0 0 64 64"
          className="animate-bell-swing h-14 w-14 drop-shadow-[0_6px_14px_rgba(245,158,11,0.45)] sm:h-16 sm:w-16"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="goldBellBody" x1="16" y1="10" x2="48" y2="52" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FEF08A" />
              <stop offset="45%" stopColor="#F59E0B" />
              <stop offset="100%" stopColor="#B45309" />
            </linearGradient>
            <linearGradient id="goldClapper" x1="28" y1="48" x2="36" y2="56" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FDE047" />
              <stop offset="100%" stopColor="#D97706" />
            </linearGradient>
          </defs>
          {/* Bell Top Loop */}
          <circle cx="32" cy="11" r="3.5" fill="url(#goldBellBody)" />
          {/* Bell Dome & Skirt */}
          <path
            d="M32 14C22.6 14 16 21.1 16 30.8V39.2L11.8 44.6C11 45.6 11.7 47 13 47H51C52.3 47 53 45.6 52.2 44.6L48 39.2V30.8C48 21.1 41.4 14 32 14Z"
            fill="url(#goldBellBody)"
          />
          {/* Specular Highlight */}
          <path
            d="M23 22C21.2 24.4 20.5 27.6 20.5 31.5V37.5"
            stroke="#FEF9C3"
            strokeOpacity="0.65"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          {/* Bell Clapper */}
          <path
            d="M27 49.5C27.5 52.4 29.6 54.5 32 54.5C34.4 54.5 36.5 52.4 37 49.5H27Z"
            fill="url(#goldClapper)"
          />
        </svg>
      </div>
    </div>
  );
}

export function SubscriptionGateScreen({
  status,
  checking,
  onVerify,
  onOpenAdmin,
}: SubscriptionGateScreenProps) {
  const [hasPressedVerify, setHasPressedVerify] = useState(false);

  const handleChannelClick = (
    e: React.MouseEvent<HTMLAnchorElement>,
    url: string,
  ) => {
    triggerHaptic('selection');
    if (openTelegramChannelLink(url)) {
      e.preventDefault();
    }
  };

  const handleVerifyClick = async () => {
    triggerHaptic('move');
    setHasPressedVerify(true);
    const res = await onVerify();
    if (res?.isSubscribed) {
      triggerHaptic('victory');
    } else {
      triggerHaptic('defeat');
    }
  };

  const showError =
    Boolean(status.errorMessage) &&
    (hasPressedVerify || !status.botConfigured || !status.telegramUserVerified);

  return (
    <div
      className="relative flex min-h-[100dvh] w-full flex-col justify-between overflow-y-auto px-4 py-5 text-white sm:px-6 sm:py-7"
      style={{
        background:
          'radial-gradient(circle at 50% 14%, rgba(16, 125, 76, 0.36) 0%, rgba(6, 36, 23, 0.94) 44%, #030705 100%)',
        paddingTop: 'max(1.25rem, var(--safe-top))',
        paddingBottom: 'max(1.5rem, var(--safe-bottom))',
      }}
    >
      {/* Top Row: Brand + Admin Access */}
      <header className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3">
        <PlayxBrandLogo />
        <button
          type="button"
          onClick={() => {
            triggerHaptic('selection');
            onOpenAdmin();
          }}
          aria-label="Настройки администратора"
          className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-400/20 bg-black/35 px-3 text-xs font-semibold text-emerald-100/85 backdrop-blur-md transition-colors hover:border-emerald-400/45 hover:text-white active:scale-95"
        >
          <Shield className="h-4 w-4 text-emerald-400" />
          <span>Админ</span>
        </button>
      </header>

      {/* Main Centered Gate Content */}
      <main className="mx-auto my-6 flex w-full max-w-xl flex-col items-center">
        <GoldenBellEmblem />

        <h1 className="font-display mt-5 text-center text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
          Подпишитесь на канал
        </h1>
        <p className="mt-2 max-w-sm text-center text-sm leading-relaxed text-emerald-100/75">
          {status.channels.length === 1
            ? 'Чтобы играть, подпишитесь на канал ниже'
            : 'Чтобы играть, подпишитесь на каналы ниже'}
        </p>

        {/* Required Channels List */}
        <div className="mt-6 w-full space-y-3">
          {status.channels.length === 0 ? (
            <div className="rounded-2xl border border-emerald-400/20 bg-black/40 p-5 text-center text-xs text-emerald-100/80">
              Обязательные каналы пока не добавлены администратором.
            </div>
          ) : (
            status.channels.map((channel) => {
              const isConfirmed = channel.subscribed === true;
              const isMissing =
                hasPressedVerify && channel.subscribed === false;
              const handleText = channel.url.startsWith('https://t.me/')
                ? `@${channel.url.slice('https://t.me/'.length).split('/')[0]}`
                : channel.url;

              return (
                <div
                  key={channel.id}
                  className={`flex items-center justify-between gap-3 rounded-2xl border p-3.5 backdrop-blur-md transition-colors sm:p-4 ${
                    isConfirmed
                      ? 'border-emerald-400/50 bg-emerald-950/55'
                      : isMissing
                        ? 'border-rose-400/45 bg-black/55'
                        : 'border-emerald-400/20 bg-black/45'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <ChannelLogo channel={channel} />
                    <div className="min-w-0">
                      <p className="truncate font-display text-sm font-bold text-white sm:text-base">
                        {channel.title}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-emerald-200/65">
                        {isConfirmed ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-300">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Подписка подтверждена
                          </span>
                        ) : (
                          <span className="truncate">{handleText}</span>
                        )}
                      </p>
                    </div>
                  </div>

                  <a
                    href={channel.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => handleChannelClick(e, channel.url)}
                    className={`flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-bold whitespace-nowrap transition-all active:scale-95 sm:text-sm ${
                      isConfirmed
                        ? 'border border-emerald-400/40 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                        : 'bg-gradient-to-r from-emerald-500 to-green-500 text-stone-950 shadow-lg shadow-emerald-900/60 hover:from-emerald-400 hover:to-green-400'
                    }`}
                  >
                    <span>{isConfirmed ? 'Открыть' : 'Подписаться'}</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              );
            })
          )}
        </div>

        {/* Missing Subscription / Verification Error Banner */}
        {showError && status.errorMessage && (
          <div
            role="alert"
            className="mt-4 flex w-full items-start gap-2.5 rounded-2xl border border-rose-400/40 bg-rose-950/60 px-4 py-3 text-xs leading-relaxed font-semibold text-rose-200 backdrop-blur-sm"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{status.errorMessage}</span>
          </div>
        )}

        {/* Primary Verify Button */}
        <button
          type="button"
          disabled={checking}
          onClick={handleVerifyClick}
          className="mt-6 flex min-h-[54px] w-full items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-emerald-500 via-green-500 to-emerald-400 px-6 text-base font-extrabold text-stone-950 shadow-[0_10px_34px_rgba(16,185,129,0.42)] transition-all hover:brightness-105 active:scale-[0.98] disabled:opacity-70"
        >
          {checking ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>Проверка подписки...</span>
            </>
          ) : (
            <>
              <Check className="h-5 w-5 stroke-[2.8]" />
              <span>Проверить подписку</span>
            </>
          )}
        </button>

        <p className="mt-3 text-center text-[11px] text-emerald-100/55">
          Требуется каналов: {status.requiredCount} · Проверка выполняется сервером Telegram
        </p>
      </main>

      <div className="h-2" aria-hidden="true" />
    </div>
  );
}
