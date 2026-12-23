/** Loaded only when sounds are on: works out which sound an action gets, and plays it. */
import { QueryObserver } from "@tanstack/react-query";
import { api } from "../api.ts";
import { queryClient, queryOptions } from "../queries.ts";
import type { Dashboard } from "../types.ts";
import { rememberSync, seenSync, type Cue } from "./cue.ts";
import { goalReached, momentsOf, pickMoment, watchRun } from "./cues.ts";
import { playSound } from "./player.ts";
import { readSoundPrefs, type Moment } from "./prefs.ts";

/** One sound for one action: the most important moment it was that is ticked. */
export async function playCue(cue: Cue): Promise<void> {
  const applies = momentsOf(cue);
  const before = await cue.goalsBefore;
  if (before && readSoundPrefs().moments.goal) {
    const after = await api<Dashboard>("/api/stats").catch(() => null);
    if (after && goalReached(before, after)) applies.add("goal");
  }
  const { on, moments, volume } = readSoundPrefs();
  const moment = on ? pickMoment(applies, moments) : null;
  if (moment) await playSound(moment, volume);
}

/** A sound on request (the play buttons in Settings), ticked or not. */
export const preview = (moment: Moment) => playSound(moment, readSoundPrefs().volume);

const WATCH_EVERY_MS = 5 * 60_000;

/** Watch the server's automatic Steam sync while the app is open and in view. Returns the way to stop. */
export function watchSyncStatus(): () => void {
  const observer = new QueryObserver(queryClient, { ...queryOptions.syncStatus(), refetchInterval: WATCH_EVERY_MS, refetchOnWindowFocus: true });
  let firstLook = true;
  const look = () => {
    const { data } = observer.getCurrentResult();
    if (!data || document.visibilityState !== "visible") return;
    const run = data.lastRun;
    const next = watchRun(seenSync(), run, firstLook);
    firstLook = false;
    rememberSync(next.seen);
    if (next.play && run) void playCue({ synced: run });
  };
  const stop = observer.subscribe(look);
  look();
  return stop;
}
