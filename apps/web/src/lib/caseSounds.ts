/** Small synthesised sounds for "Open a case" (Web Audio, no files, no requests). Quiet and short; silent when Web Audio is missing. */

const KEY = "gt.caseSound";
const MASTER = 0.2;
/** Fastest tick rate: at most one tick per this many ms, so the start of the spin ticks instead of buzzing. */
export const MIN_TICK_GAP_MS = 45;

/** Whether a tick may sound now, given when the last one did. */
export function tickAllowed(now: number, lastAt: number, gap = MIN_TICK_GAP_MS): boolean {
  return lastAt < 0 || now - lastAt >= gap;
}

/** Pitch for a tick in Hz: a base note nudged by a random amount of up to `spread` (a fraction, so 0.06 is plus or minus 6%). */
export function tickPitch(rnd: number, base = 1150, spread = 0.06): number {
  return base * (1 + (rnd * 2 - 1) * spread);
}

export function soundEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

type Listener = () => void;
const listeners = new Set<Listener>();
export function setSoundEnabled(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* storage unavailable: the choice lasts until reload */
  }
  if (!on) stopSounds();
  for (const l of listeners) l();
}
export function subscribeSound(l: Listener): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

let ctx: AudioContext | null = null;
let bus: GainNode | null = null;

/** Create or resume the one shared context. Call from the click that starts the open. */
export function unlockAudio(): void {
  if (!soundEnabled()) return;
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      ctx = new Ctor();
    }
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
  } catch {
    ctx = null;
  }
}

function out(): { c: AudioContext; to: GainNode } | null {
  if (!ctx || !soundEnabled()) return null;
  try {
    if (!bus) {
      bus = ctx.createGain();
      bus.gain.value = MASTER;
      bus.connect(ctx.destination);
    }
    return { c: ctx, to: bus };
  } catch {
    return null;
  }
}

/** One enveloped oscillator note. */
function note(type: OscillatorType, from: number, to: number, at: number, dur: number, peak: number, dest: GainNode, c: AudioContext): void {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(from, at);
  if (to !== from) o.frequency.exponentialRampToValueAtTime(to, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + Math.min(0.012, dur / 3));
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(dest);
  o.start(at);
  o.stop(at + dur + 0.02);
}

/** The case unlocking: a short rising sweep with a soft click. */
export function playOpen(): void {
  const s = out();
  if (!s) return;
  const t = s.c.currentTime;
  note("triangle", 180, 720, t, 0.32, 0.5, s.to, s.c);
  note("sine", 900, 1400, t + 0.05, 0.22, 0.18, s.to, s.c);
}

/** A soft tick as a card passes the marker. */
export function playTick(): void {
  const s = out();
  if (!s) return;
  const t = s.c.currentTime;
  note("sine", tickPitch(Math.random()), tickPitch(Math.random()) * 0.8, t, 0.045, 0.45, s.to, s.c);
}

/** The reveal: three rising bell-like notes. */
export function playReveal(): void {
  const s = out();
  if (!s) return;
  const t = s.c.currentTime;
  [523.25, 659.25, 783.99].forEach((f, i) => {
    note("sine", f, f, t + i * 0.09, 0.7, 0.4, s.to, s.c);
    note("sine", f * 2, f * 2, t + i * 0.09, 0.45, 0.1, s.to, s.c);
  });
}

/** Silence everything now (dialog closed, muted, or a new spin). The context is kept for reuse. */
export function stopSounds(): void {
  if (bus) {
    try {
      bus.disconnect();
    } catch {
      /* already gone */
    }
    bus = null;
  }
}
