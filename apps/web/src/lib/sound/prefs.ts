import { useSyncExternalStore } from "react";

/** The app's sounds: off until turned on in Settings, and kept in this browser only. */
export type Moment = "finish" | "ach" | "rare" | "goal" | "start" | "log";
export const MOMENTS: readonly Moment[] = ["finish", "ach", "rare", "goal", "start", "log"];

export interface SoundPrefs {
  on: boolean;
  /** 0 to 100. */
  volume: number;
  /** Which moments make a sound. */
  moments: Record<Moment, boolean>;
}

export const SOUND_KEY = "gt.sounds";
export const DEFAULT_SOUND: SoundPrefs = { on: false, volume: 60, moments: { finish: true, ach: true, rare: true, goal: true, start: true, log: true } };

/** Whatever is stored, a whole and sensible set of preferences. */
export function parseSoundPrefs(raw: string | null): SoundPrefs {
  let o: { on?: unknown; volume?: unknown; moments?: Record<string, unknown> | null } = {};
  try {
    const v: unknown = JSON.parse(raw ?? "null");
    if (v && typeof v === "object") o = v;
  } catch {
    /* not ours: the defaults */
  }
  return {
    on: o.on === true,
    volume: typeof o.volume === "number" && Number.isFinite(o.volume) ? Math.min(100, Math.max(0, Math.round(o.volume))) : DEFAULT_SOUND.volume,
    moments: Object.fromEntries(MOMENTS.map((m) => [m, o.moments?.[m] !== false])) as Record<Moment, boolean>,
  };
}

let snap: { raw: string | null; prefs: SoundPrefs } = { raw: null, prefs: DEFAULT_SOUND };
/** The preferences as they are now (the same object until they change). */
export function readSoundPrefs(): SoundPrefs {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(SOUND_KEY);
  } catch {
    return snap.prefs; // storage blocked: what was chosen since the page loaded
  }
  if (raw !== snap.raw) snap = { raw, prefs: parseSoundPrefs(raw) };
  return snap.prefs;
}

const listeners = new Set<() => void>();
export function setSoundPrefs(patch: Partial<SoundPrefs>): void {
  const prefs = { ...readSoundPrefs(), ...patch };
  const raw = JSON.stringify(prefs);
  try {
    localStorage.setItem(SOUND_KEY, raw);
    snap = { raw, prefs };
  } catch {
    snap = { raw: null, prefs };
  }
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useSoundPrefs = (): SoundPrefs => useSyncExternalStore(subscribe, readSoundPrefs);
