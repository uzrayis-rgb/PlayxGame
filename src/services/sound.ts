type SoundEffect = 'select' | 'move' | 'capture' | 'king' | 'win' | 'lose' | 'draw';

let audioCtx: AudioContext | null = null;
let soundEnabled = true;

export function setAudioEnabled(enabled: boolean): void {
  soundEnabled = enabled;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined' || !soundEnabled) return null;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    return null;
  }
  try {
    if (!audioCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
      return null;
    }
    return audioCtx.state === 'running' ? audioCtx : null;
  } catch {
    return null;
  }
}

function playTone(
  freq: number,
  durationSec: number,
  type: OscillatorType,
  gainPeak: number,
  delaySec = 0,
  endFreq?: number,
): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, endFreq),
        now + durationSec,
      );
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + durationSec + 0.01);
  } catch {
    // Never allow Web Audio errors to interrupt gameplay on mobile WebViews
  }
}

export function playGameSound(effect: SoundEffect): void {
  if (!soundEnabled) return;

  try {
    switch (effect) {
      case 'select':
        playTone(420, 0.045, 'sine', 0.04, 0, 520);
        break;
      case 'move':
        playTone(220, 0.065, 'triangle', 0.09, 0, 140);
        break;
      case 'capture':
        playTone(300, 0.08, 'triangle', 0.12, 0, 120);
        playTone(460, 0.06, 'sine', 0.06, 0.04, 240);
        break;
      case 'king':
        playTone(523.25, 0.1, 'sine', 0.08, 0);
        playTone(659.25, 0.1, 'sine', 0.08, 0.07);
        playTone(783.99, 0.18, 'sine', 0.1, 0.14);
        break;
      case 'win':
        playTone(523.25, 0.12, 'sine', 0.08, 0);
        playTone(659.25, 0.12, 'sine', 0.08, 0.09);
        playTone(783.99, 0.14, 'sine', 0.09, 0.18);
        playTone(1046.5, 0.28, 'sine', 0.1, 0.27);
        break;
      case 'lose':
        playTone(330, 0.14, 'triangle', 0.07, 0);
        playTone(261.6, 0.22, 'triangle', 0.07, 0.12, 210);
        break;
      case 'draw':
        playTone(440, 0.12, 'sine', 0.06, 0);
        playTone(440, 0.16, 'sine', 0.06, 0.13);
        break;
    }
  } catch {
    // Safe no-op
  }
}
