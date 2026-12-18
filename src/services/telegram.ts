import { useEffect, useRef } from 'react';
import {
  backButton,
  hapticFeedback,
  init,
  initData,
  isTMA,
  miniApp,
  mockTelegramEnv,
  openTelegramLink,
  themeParams,
  useSignal,
  viewport,
} from '@telegram-apps/sdk-react';

export type HapticCue =
  | 'selection'
  | 'move'
  | 'capture'
  | 'king'
  | 'victory'
  | 'defeat'
  | 'draw'
  | 'tap';

let sdkInitialized = false;
let runningInsideTelegram = false;
let lastHapticAt = 0;
let hapticsEnabledFlag = true;

export function setHapticsEnabled(enabled: boolean): void {
  hapticsEnabledFlag = enabled;
}

export function getOrCreateGuestClientId(): string {
  try {
    const key = 'playx_guest_client_id';
    const existing =
      window.localStorage.getItem(key) || window.sessionStorage.getItem(key);
    if (existing && /^[a-zA-Z0-9_-]{6,48}$/.test(existing)) {
      window.localStorage.setItem(key, existing);
      return existing;
    }
    const created = `guest_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(key, created);
    return created;
  } catch {
    return `guest_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function initTelegramIntegration(): boolean {
  if (sdkInitialized) return runningInsideTelegram;
  sdkInitialized = true;

  try {
    const nativeTgWebApp =
      typeof window !== 'undefined'
        ? (
            window as unknown as {
              Telegram?: {
                WebApp?: {
                  initData?: string;
                  ready?: () => void;
                  expand?: () => void;
                };
              };
            }
          ).Telegram?.WebApp
        : undefined;

    runningInsideTelegram = isTMA() || Boolean(nativeTgWebApp?.initData);

    try {
      nativeTgWebApp?.ready?.();
      nativeTgWebApp?.expand?.();
    } catch {
      // Ignore native bridge call errors
    }

    if (!runningInsideTelegram) {
      const darkThemeParams = {
        bg_color: '#09090d',
        secondary_bg_color: '#12131a',
        text_color: '#f4f4f8',
        hint_color: '#9398a8',
        link_color: '#8b5cf6',
        button_color: '#7c3aed',
        button_text_color: '#ffffff',
        header_bg_color: '#09090d',
        section_bg_color: '#12131a',
      };

      const guestId = getOrCreateGuestClientId();
      const suffix = guestId.slice(-4).toUpperCase();
      const tgUser = JSON.stringify({
        id: 10000 + (parseInt(suffix, 36) % 89999),
        first_name: 'Игрок',
        last_name: suffix,
        username: `playx_${suffix.toLowerCase()}`,
        language_code: 'ru',
      });

      const tgWebAppData = new URLSearchParams([
        ['user', tgUser],
        ['auth_date', String(Math.floor(Date.now() / 1000))],
        ['hash', 'mock_hash_local_preview'],
      ]).toString();

      mockTelegramEnv({
        launchParams: {
          tgWebAppPlatform: 'web',
          tgWebAppVersion: '8.0',
          tgWebAppThemeParams: darkThemeParams as Record<string, `#${string}`>,
          tgWebAppData,
        },
        onEvent(event) {
          if (event[0] === 'web_app_request_theme') return;
          if (event[0] === 'web_app_request_viewport') return;
        },
      });
    }

    init();

    try {
      initData.restore();
    } catch {
      // Ignore when unavailable
    }

    try {
      if (miniApp.isSupported()) {
        if (!miniApp.isMounted()) {
          miniApp.mountSync();
        }
        miniApp.ready();
      }
    } catch {
      // Ignore
    }

    try {
      if (themeParams.mountSync.isAvailable() && !themeParams.isMounted()) {
        themeParams.mountSync();
      }
    } catch {
      // Ignore
    }

    try {
      if (viewport.mount.isAvailable() && !viewport.isMounted()) {
        viewport
          .mount()
          .then(() => {
            try {
              if (viewport.expand.isAvailable()) {
                viewport.expand();
              }
            } catch {
              // Ignore expand errors
            }
          })
          .catch(() => {});
      } else if (viewport.expand.isAvailable()) {
        viewport.expand();
      }
    } catch {
      // Ignore
    }

    try {
      if (
        backButton.isSupported() &&
        backButton.mount.isAvailable() &&
        !backButton.isMounted()
      ) {
        backButton.mount();
      }
    } catch {
      // Ignore
    }
  } catch {
    runningInsideTelegram = false;
  }

  return runningInsideTelegram;
}

export function getTelegramAuthPayload(): {
  initDataRaw?: string;
  guestClientId: string;
  guestProfile: {
    firstName: string;
    lastName: string;
    username: string;
  };
} {
  const guestClientId = getOrCreateGuestClientId();
  const suffix = guestClientId.slice(-4).toUpperCase();

  let raw: string | undefined;
  try {
    const tgWin = (
      window as unknown as {
        Telegram?: { WebApp?: { initData?: string } };
      }
    ).Telegram;
    if (tgWin?.WebApp?.initData) {
      raw = tgWin.WebApp.initData;
    } else {
      const sdkRaw = initData.raw();
      if (typeof sdkRaw === 'string' && sdkRaw.length > 0) {
        raw = sdkRaw;
      }
    }
  } catch {
    // Fallback to guest profile
  }

  return {
    initDataRaw: raw,
    guestClientId,
    guestProfile: {
      firstName: 'Игрок',
      lastName: suffix,
      username: `playx_${suffix.toLowerCase()}`,
    },
  };
}

export function useTelegramEnvironment() {
  const safeInsets = useSignal(viewport.safeAreaInsets);
  const contentSafeInsets = useSignal(viewport.contentSafeAreaInsets);
  const lastInsetsRef = useRef({ top: -1, bottom: -1, left: -1, right: -1 });

  useEffect(() => {
    document.documentElement.classList.add('dark');
  }, []);

  useEffect(() => {
    const top = Math.max(safeInsets?.top ?? 0, contentSafeInsets?.top ?? 0);
    const bottom = Math.max(safeInsets?.bottom ?? 0, contentSafeInsets?.bottom ?? 0);
    const left = Math.max(safeInsets?.left ?? 0, contentSafeInsets?.left ?? 0);
    const right = Math.max(safeInsets?.right ?? 0, contentSafeInsets?.right ?? 0);

    const prev = lastInsetsRef.current;
    const root = document.documentElement;
    if (top > 0 && top !== prev.top) {
      prev.top = top;
      root.style.setProperty('--safe-top', `${top}px`);
    }
    if (bottom > 0 && bottom !== prev.bottom) {
      prev.bottom = bottom;
      root.style.setProperty('--safe-bottom', `${bottom}px`);
    }
    if (left > 0 && left !== prev.left) {
      prev.left = left;
      root.style.setProperty('--safe-left', `${left}px`);
    }
    if (right > 0 && right !== prev.right) {
      prev.right = right;
      root.style.setProperty('--safe-right', `${right}px`);
    }
  }, [safeInsets, contentSafeInsets]);

  return { isTelegram: runningInsideTelegram };
}

export function triggerHaptic(cue: HapticCue): void {
  try {
    if (!hapticsEnabledFlag) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }
    const now = Date.now();
    if (now - lastHapticAt < 40) return;
    lastHapticAt = now;

    if (!hapticFeedback.isSupported()) return;

    switch (cue) {
      case 'selection':
      case 'tap':
        if (hapticFeedback.selectionChanged.isAvailable()) {
          hapticFeedback.selectionChanged();
        }
        break;
      case 'move':
        if (hapticFeedback.impactOccurred.isAvailable()) {
          hapticFeedback.impactOccurred('light');
        }
        break;
      case 'capture':
        if (hapticFeedback.impactOccurred.isAvailable()) {
          hapticFeedback.impactOccurred('medium');
        }
        break;
      case 'king':
        if (hapticFeedback.impactOccurred.isAvailable()) {
          hapticFeedback.impactOccurred('heavy');
        }
        break;
      case 'victory':
        if (hapticFeedback.notificationOccurred.isAvailable()) {
          hapticFeedback.notificationOccurred('success');
        }
        break;
      case 'defeat':
        if (hapticFeedback.notificationOccurred.isAvailable()) {
          hapticFeedback.notificationOccurred('error');
        }
        break;
      case 'draw':
        if (hapticFeedback.notificationOccurred.isAvailable()) {
          hapticFeedback.notificationOccurred('warning');
        }
        break;
    }
  } catch {
    // Ignore outside Telegram or on unsupported WebViews
  }
}

export function useTelegramBackButton(visible: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!runningInsideTelegram) return;
    let off: (() => void) | undefined;
    try {
      if (!backButton.isSupported()) return;
      if (visible) {
        if (backButton.show.isAvailable()) backButton.show();
        if (backButton.onClick.isAvailable()) {
          off = backButton.onClick(() => {
            onBackRef.current();
          });
        }
      } else {
        if (backButton.hide.isAvailable()) backButton.hide();
      }
    } catch {
      // Safe fallback
    }
    return () => {
      try {
        off?.();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [visible]);
}

export function getLaunchStartRoomCode(): string | null {
  try {
    const sdkStartParam = initData.startParam();
    if (sdkStartParam && /^[A-Za-z0-9]{4,8}$/.test(sdkStartParam.trim())) {
      return sdkStartParam.trim().toUpperCase();
    }
  } catch {
    // Ignore
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const param =
      params.get('startapp') ||
      params.get('tgWebAppStartParam') ||
      params.get('room');
    if (param && /^[A-Za-z0-9]{4,8}$/.test(param.trim())) {
      return param.trim().toUpperCase();
    }
  } catch {
    // Ignore
  }

  return null;
}

export function getLaunchGameInviteToken(): string | null {
  const extractValid = (raw: string | null | undefined): string | null => {
    if (!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    const match = /^(game_[a-zA-Z0-9_-]{6,58})$/i.exec(trimmed);
    return match ? match[1] : null;
  };

  try {
    const sdkParam = extractValid(initData.startParam());
    if (sdkParam) return sdkParam;
  } catch {
    // Ignore SDK signal read error
  }

  try {
    const tgWin = window as unknown as {
      Telegram?: { WebApp?: { initDataUnsafe?: { start_param?: string } } };
    };
    const unsafeParam = extractValid(
      tgWin.Telegram?.WebApp?.initDataUnsafe?.start_param,
    );
    if (unsafeParam) return unsafeParam;
  } catch {
    // Ignore native WebApp read error
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const candidate =
      params.get('startapp') ||
      params.get('tgWebAppStartParam') ||
      params.get('start') ||
      params.get('table') ||
      params.get('invite');
    const urlParam = extractValid(candidate);
    if (urlParam) return urlParam;
  } catch {
    // Ignore URL parse error
  }

  return null;
}

export function resolveAbsoluteTableInviteUrl(
  inviteUrl?: string | null,
  inviteToken?: string | null,
): string {
  const cleanUrl = (inviteUrl ?? '').trim();
  if (/^https?:\/\//i.test(cleanUrl)) {
    return cleanUrl;
  }
  const cleanToken = (inviteToken ?? '').trim();
  if (typeof window === 'undefined') {
    return cleanUrl || (cleanToken ? `/?startapp=${encodeURIComponent(cleanToken)}` : '');
  }
  if (cleanUrl.startsWith('/')) {
    return `${window.location.origin}${cleanUrl}`;
  }
  if (cleanToken) {
    return `${window.location.origin}/?startapp=${encodeURIComponent(cleanToken)}`;
  }
  return window.location.href;
}

export function buildRoomInviteUrl(roomCode: string): string {
  const cleanCode = roomCode.trim().toUpperCase();
  if (typeof window === 'undefined') return `?startapp=${cleanCode}`;
  return `${window.location.origin}?startapp=${encodeURIComponent(cleanCode)}`;
}

export function shareTelegramTableInvite(
  inviteUrl: string,
  roomCode: string,
  inviteToken?: string | null,
): boolean {
  const targetUrl = resolveAbsoluteTableInviteUrl(inviteUrl, inviteToken);
  const cleanCode = roomCode.trim().toUpperCase();
  const text = `Приглашаю тебя за мой игровой стол в шашки на PLAYX GAME! Нажми на ссылку, чтобы сразу подключиться к партии (код стола: ${cleanCode}):`;
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(targetUrl)}&text=${encodeURIComponent(text)}`;

  try {
    if (runningInsideTelegram && openTelegramLink.isAvailable()) {
      openTelegramLink(shareUrl);
      return true;
    }
  } catch {
    // Try native Telegram WebApp bridge below
  }

  try {
    const tgWin = window as unknown as {
      Telegram?: { WebApp?: { openTelegramLink?: (url: string) => void } };
    };
    if (runningInsideTelegram && tgWin.Telegram?.WebApp?.openTelegramLink) {
      tgWin.Telegram.WebApp.openTelegramLink(shareUrl);
      return true;
    }
  } catch {
    // Fallback to browser share / clipboard
  }

  return false;
}

export function shareTelegramRoomInvite(roomCode: string): boolean {
  return shareTelegramTableInvite(buildRoomInviteUrl(roomCode), roomCode);
}

export function getLaunchUnoInviteToken(): string | null {
  const extractValid = (raw: string | null | undefined): string | null => {
    if (!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    const match = /^(uno_[a-zA-Z0-9_-]{6,58})$/i.exec(trimmed);
    return match ? match[1] : null;
  };

  try {
    const sdkParam = extractValid(initData.startParam());
    if (sdkParam) return sdkParam;
  } catch {
    // Ignore SDK signal read error
  }

  try {
    const tgWin = window as unknown as {
      Telegram?: { WebApp?: { initDataUnsafe?: { start_param?: string } } };
    };
    const unsafeParam = extractValid(
      tgWin.Telegram?.WebApp?.initDataUnsafe?.start_param,
    );
    if (unsafeParam) return unsafeParam;
  } catch {
    // Ignore native WebApp read error
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const candidate =
      params.get('startapp') ||
      params.get('tgWebAppStartParam') ||
      params.get('start') ||
      params.get('invite');
    const urlParam = extractValid(candidate);
    if (urlParam) return urlParam;
  } catch {
    // Ignore URL parse error
  }

  return null;
}

export function shareTelegramUnoInvite(
  inviteUrl: string,
  roomCode: string,
  targetPlayerCount: number,
  inviteToken?: string | null,
): boolean {
  const targetUrl = resolveAbsoluteTableInviteUrl(inviteUrl, inviteToken);
  const cleanCode = roomCode.trim().toUpperCase();
  const text = `Приглашаю тебя в UNO (${targetPlayerCount} игрока) на PLAYX GAME! Перейди по ссылке, чтобы зайти в комнату (код: ${cleanCode}):`;
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(targetUrl)}&text=${encodeURIComponent(text)}`;

  try {
    if (runningInsideTelegram && openTelegramLink.isAvailable()) {
      openTelegramLink(shareUrl);
      return true;
    }
  } catch {
    // Try native Telegram WebApp bridge below
  }

  try {
    const tgWin = window as unknown as {
      Telegram?: { WebApp?: { openTelegramLink?: (url: string) => void } };
    };
    if (runningInsideTelegram && tgWin.Telegram?.WebApp?.openTelegramLink) {
      tgWin.Telegram.WebApp.openTelegramLink(shareUrl);
      return true;
    }
  } catch {
    // Fallback to Web Share / clipboard in caller
  }

  return false;
}

export function openTelegramChannelLink(channelUrl: string): boolean {
  try {
    if (runningInsideTelegram && openTelegramLink.isAvailable()) {
      openTelegramLink(channelUrl);
      return true;
    }
  } catch {
    // Fallback to native <a> anchor navigation
  }
  return false;
}

export function openTelegramUrl(url: string): void {
  const cleanUrl = url.trim();
  if (!cleanUrl) return;
  if (openTelegramChannelLink(cleanUrl)) return;

  try {
    const tgWin = window as unknown as {
      Telegram?: { WebApp?: { openTelegramLink?: (target: string) => void } };
    };
    if (runningInsideTelegram && tgWin.Telegram?.WebApp?.openTelegramLink) {
      tgWin.Telegram.WebApp.openTelegramLink(cleanUrl);
      return;
    }
  } catch {
    // Fallback to anchor element below
  }

  try {
    const anchor = document.createElement('a');
    anchor.href = cleanUrl;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } catch {
    window.location.href = cleanUrl;
  }
}

export function getLaunchReferralCode(): string | null {
  const extractValid = (raw: string | null | undefined): string | null => {
    if (!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    const match = /^ref_([a-zA-Z0-9_-]{2,64})$/i.exec(trimmed);
    return match ? `ref_${match[1]}` : null;
  };

  try {
    const sdkParam = extractValid(initData.startParam());
    if (sdkParam) return sdkParam;
  } catch {
    // Ignore SDK signal read error
  }

  try {
    const tgWin = window as unknown as {
      Telegram?: { WebApp?: { initDataUnsafe?: { start_param?: string } } };
    };
    const unsafeParam = extractValid(tgWin.Telegram?.WebApp?.initDataUnsafe?.start_param);
    if (unsafeParam) return unsafeParam;
  } catch {
    // Ignore native WebApp read error
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const candidate =
      params.get('startapp') ||
      params.get('tgWebAppStartParam') ||
      params.get('start') ||
      params.get('ref');
    const urlParam = extractValid(candidate);
    if (urlParam) return urlParam;
  } catch {
    // Ignore URL parse error
  }

  return null;
}

export function shareTelegramReferralLink(referralLink: string): boolean {
  const cleanUrl = referralLink.trim();
  if (!cleanUrl) return false;

  const text =
    'Присоединяйся ко мне в PLAYX GAME! Играй в шашки, зарабатывай очки и соревнуйся в рейтинге:';
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(cleanUrl)}&text=${encodeURIComponent(text)}`;

  try {
    if (runningInsideTelegram && openTelegramLink.isAvailable()) {
      openTelegramLink(shareUrl);
      return true;
    }
  } catch {
    // Try native Telegram WebApp bridge below
  }

  try {
    const tgWin = window as unknown as {
      Telegram?: { WebApp?: { openTelegramLink?: (url: string) => void } };
    };
    if (runningInsideTelegram && tgWin.Telegram?.WebApp?.openTelegramLink) {
      tgWin.Telegram.WebApp.openTelegramLink(shareUrl);
      return true;
    }
  } catch {
    // Fallback to browser share / clipboard
  }

  return false;
}



