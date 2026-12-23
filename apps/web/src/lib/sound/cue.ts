/**
 * The small front door to the sounds, the only part loaded with the app. Which sound wins, and the sounds themselves, are
 * in engine.ts, fetched only when sounds are on.
 */
import { wakeAudio, restAudio } from "../audio.ts";
import { api } from "../api.ts";
import { keys, queryClient } from "../queries.ts";
import type { Dashboard } from "../types.ts";
import { readSoundPrefs, type Moment } from "./prefs.ts";

/** What an action was. One sound at most comes of it. */
export interface Cue {
  moments?: readonly Moment[];
  /** The rarity of each achievement the user just marked as unlocked. */
  unlocked?: readonly (number | null)[];
  /** What a Steam sync brought in. */
  synced?: { unlocked: number; unlockedRare?: number };
  /** The stats from before a finish or a log, from `goalsBefore`. */
  goalsBefore?: Promise<Dashboard | null> | null;
}

export const loadSounds = () => import("./engine.ts");

/** Play what an action deserves. Call when its toast shows. Does nothing, and loads nothing, when sounds are off. */
export function playCue(cue: Cue): void {
  if (!readSoundPrefs().on) return;
  void loadSounds()
    .then((s) => s.playCue(cue))
    .catch(() => {});
}

/** The longest a write waits for the stats from before it. Later than this and the goal sound is left out. */
const WAIT_MS = 600;

/**
 * The stats from before a write, for "Reach a goal": the cached ones when fresh, else asked for. Wait for it before writing,
 * so it is really from before. Null, and nothing asked, unless that sound is on.
 */
export function goalsBefore(): Promise<Dashboard | null> | null {
  const p = readSoundPrefs();
  if (!p.on || !p.moments.goal) return null;
  const cached = queryClient.getQueryState<Dashboard>(keys.stats());
  if (cached?.data && !cached.isInvalidated && Date.now() - cached.dataUpdatedAt < 15_000) return Promise.resolve(cached.data);
  return Promise.race([api<Dashboard>("/api/stats").catch(() => null), new Promise<null>((done) => setTimeout(done, WAIT_MS, null))]);
}

const SEEN_KEY = "gt.sounds.seenSync";
/** The time of the last automatic sync this device has met: null before it has looked, "" when there was none. */
export function seenSync(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}
/** Remember a sync run as met, so it makes no sound later (the watcher, and the user's own "Sync all"). */
export function rememberSync(seen: string): void {
  try {
    localStorage.setItem(SEEN_KEY, seen);
  } catch {
    /* storage blocked: stays quiet, as every look is then the first */
  }
}

/** While sounds are on, each click or key press keeps audio allowed. Returns the way to stop. */
export function listenForGestures(): () => void {
  // "click" too: on a touch screen the browser doesn't count pointerdown as permission to make a sound.
  const events = ["pointerdown", "keydown", "click"] as const;
  const onGesture = () => {
    if (!readSoundPrefs().on) return;
    if (wakeAudio()) restAudio();
  };
  for (const e of events) window.addEventListener(e, onGesture, true);
  return () => events.forEach((e) => window.removeEventListener(e, onGesture, true));
}
