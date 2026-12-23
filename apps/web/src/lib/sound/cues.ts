/** Which moment wins, when a goal is newly reached, and what the sync watcher does. Pure. */
import { bandOf } from "../../components/achievements/achOne.ts";
import type { Dashboard } from "../types.ts";
import type { Cue } from "./cue.ts";
import type { Moment } from "./prefs.ts";

/** Most important first: an action makes at most one sound, the first of these that applies and is ticked. */
export const PRIORITY: readonly Moment[] = ["goal", "finish", "rare", "ach", "start", "log"];

export function pickMoment(applies: ReadonlySet<Moment>, ticked: Record<Moment, boolean>): Moment | null {
  return PRIORITY.find((m) => applies.has(m) && ticked[m]) ?? null;
}

/** Everything an action was, apart from goals (those need the stats from before and after). */
export function momentsOf(cue: Pick<Cue, "moments" | "unlocked" | "synced">): Set<Moment> {
  const out = new Set<Moment>(cue.moments);
  // "Rare" is the app's own mark: under 5% of players.
  if (cue.unlocked?.length) out.add("ach");
  if (cue.unlocked?.some((pct) => bandOf(pct) === "ultra")) out.add("rare");
  if (cue.synced && cue.synced.unlocked > 0) {
    out.add("ach");
    if ((cue.synced.unlockedRare ?? 0) > 0) out.add("rare");
  }
  return out;
}

type Goals = Pick<Dashboard, "statsYear" | "goal" | "extraGoals">;

/**
 * Whether a goal went from not reached to reached: the yearly one, or a week or month one. A goal that was changed,
 * added or moved on to another year or period in between doesn't count.
 */
export function goalReached(before: Goals, after: Goals): boolean {
  const crossed = (was: { done: number; goal: number }, is: { done: number; goal: number }) => is.goal > 0 && was.goal === is.goal && was.done < was.goal && is.done >= is.goal;
  if (before.statsYear === after.statsYear && crossed(before.goal, after.goal)) return true;
  return (after.extraGoals ?? []).some((is) => (before.extraGoals ?? []).some((was) => was.kind === is.kind && was.from === is.from && crossed(was, is)));
}

/**
 * The automatic Steam sync, as this device sees it. `seen` is the time of the last run it has met: null before it has
 * looked at all, "" when it looked and there was none. The first time, and the first look after the page loads, only
 * remember; after that a newer run that unlocked something plays.
 */
export function watchRun(seen: string | null, run: { at: string; unlocked: number; firstRead?: boolean } | null, firstLook: boolean): { seen: string; play: boolean } {
  if (!run || (seen !== null && run.at <= seen)) return { seen: seen ?? "", play: false };
  // A first read (a game just added or imported) brings in old history, not something just earned.
  return { seen: run.at, play: seen !== null && !firstLook && run.unlocked > 0 && !run.firstRead };
}
