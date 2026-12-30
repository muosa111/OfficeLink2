let sharedCtx: AudioContext | null = null;
let ringTimer: number | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedCtx) {
    sharedCtx = new AudioCtx();
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => undefined);
  }
  return sharedCtx;
}

function playTone(ctx: AudioContext, freq: number, start: number, duration: number, volume = 0.22) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

export function playPhoneRingOnce() {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  // Classic office telephone double-ring (dual frequency 440 + 480 Hz)
  playTone(ctx, 440, now, 0.36, 0.16);
  playTone(ctx, 480, now, 0.36, 0.16);
  playTone(ctx, 440, now + 0.48, 0.36, 0.16);
  playTone(ctx, 480, now + 0.48, 0.36, 0.16);
}

export function startRepeatingPhoneRing() {
  stopPhoneRing();
  playPhoneRingOnce();
  ringTimer = window.setInterval(() => {
    playPhoneRingOnce();
  }, 2600);
}

export function stopPhoneRing() {
  if (ringTimer !== null) {
    window.clearInterval(ringTimer);
    ringTimer = null;
  }
}

export function playNoteChime() {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, 587.33, now, 0.18, 0.15); // D5
  playTone(ctx, 880, now + 0.16, 0.28, 0.15); // A5
}

export function unlockAudio() {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => undefined);
  }
}
