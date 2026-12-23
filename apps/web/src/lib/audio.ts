/**
 * One AudioContext for every sound the app makes: the app's sounds (lib/sound) and "Open a case" (lib/caseSounds.ts).
 * Created on first use, never at page load. Silent where Web Audio is missing or blocked.
 */
let ctx: AudioContext | null = null;
let busyUntil = 0;
let rest: ReturnType<typeof setTimeout> | undefined;
/** How long after the last sound the context goes to sleep. */
const REST_AFTER_MS = 4000;

/** The context if something has made one. */
export const audioContext = (): AudioContext | null => ctx;

/** Create or resume the context. Browsers only allow this from a click or a key press, the first time. */
export function wakeAudio(): AudioContext | null {
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    }
    // Also when it says "running": it may be on its way to sleep, and resume() queued behind that wakes it again.
    void ctx.resume().catch(() => undefined);
    return ctx;
  } catch {
    ctx = null;
    return null;
  }
}

/** Something sounds for this long from now, so the context mustn't sleep before it ends. */
export function audioBusy(ms: number): void {
  busyUntil = Math.max(busyUntil, Date.now() + ms);
}

/** Suspend the context a few seconds after the last sound, so it doesn't keep the device awake. */
export function restAudio(): void {
  clearTimeout(rest);
  rest = setTimeout(() => {
    if (Date.now() < busyUntil + REST_AFTER_MS) return restAudio();
    try {
      void ctx?.suspend().catch(() => undefined);
    } catch {
      /* nothing to suspend */
    }
  }, Math.max(0, busyUntil - Date.now()) + REST_AFTER_MS);
}
