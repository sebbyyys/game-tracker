import { estimateClear, paceText, shortHours, type ClearEstimate } from "@gt/core";
import type { Dashboard } from "./types.ts";

/** "about 6 years" → "About 6 years". */
export const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "by March 2027" or "in about 6 years". */
export const clearPhrase = (c: ClearEstimate) => `${c.dated ? "by" : "in"} ${c.label}`;

/** The dashboard's "Time to clear": the same answer as the Backlog page's forecast, with what it is based on. */
export function dashboardClear(stats: Dashboard): { label: string | null; pace: string; basis: string } {
  const { pace, tiles: t } = stats;
  if (!pace) return { label: null, pace: "", basis: "" };
  const label = estimateClear(t.ownedBacklog.mainMin, t.nowPlaying.hoursLeftMin, pace.minPerWeek, stats.today)?.label ?? null;
  if (pace.minPerWeek <= 0) return { label, pace: `no play in ${pace.weeks} weeks`, basis: `no play logged in the last ${pace.weeks} weeks` };
  return { label, pace: `at ${shortHours(pace.minPerWeek)} a week`, basis: paceText(pace) };
}
