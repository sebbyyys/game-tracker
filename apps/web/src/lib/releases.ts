/** Pure helpers for the Calendar's Releases view. Dates are plain yyyy-mm-dd strings in the server's time zone, so there is no clock maths here. */
import { daysBetween } from "@gt/core";
import type { UpcomingRelease } from "./notifications.ts";

/** Where a tracked game that isn't completed sits, in the same words on the Coming soon card and the Releases view. */
export const releaseWhere = (r: Pick<UpcomingRelease, "owned" | "status">) => (r.status === "playing" ? "Now playing" : r.owned ? "In your backlog" : "On your wishlist");

/** Out today or within the next 7 days. */
export function isSoon(date: string, today: string): boolean {
  const n = daysBetween(today, date);
  return n >= 0 && n <= 7;
}

/** "yesterday" or "12 days ago", for a date before `today`. */
export function daysAgo(date: string, today: string): string {
  const n = daysBetween(date, today);
  return n === 1 ? "yesterday" : `${n} days ago`;
}

/**
 * Splits the upcoming list into months (yyyy-mm, always including this month, even when empty) and into years for
 * games with no exact date, both earliest first. Games keep the order the server sent them in.
 */
export function groupReleases(items: UpcomingRelease[], today: string) {
  const months = new Map<string, UpcomingRelease[]>([[today.slice(0, 7), []]]);
  const years = new Map<number, UpcomingRelease[]>();
  const add = <K,>(map: Map<K, UpcomingRelease[]>, key: K, r: UpcomingRelease) => void map.set(key, [...(map.get(key) ?? []), r]);
  for (const r of items) {
    if (r.releaseDate) add(months, r.releaseDate.slice(0, 7), r);
    else if (r.releaseYear != null) add(years, r.releaseYear, r);
  }
  return {
    months: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, games]) => ({ month, games })),
    years: [...years].sort(([a], [b]) => a - b).map(([year, games]) => ({ year, games })),
  };
}
