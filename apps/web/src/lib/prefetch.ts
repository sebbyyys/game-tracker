import type { QueryClient } from "@tanstack/react-query";
import { queryOptions as q } from "./queries.ts";

/**
 * Route data that starts loading together with the route's code (route `loader`s, and on hover with `defaultPreload: "intent"`).
 * Nothing here waits: the page renders at once and its hooks pick the requests up (same keys, so no second fetch).
 * Fresh data (inside `staleTime`) is not fetched again.
 */
const go = (qc: QueryClient, ...opts: Parameters<QueryClient["prefetchQuery"]>[0][]) => {
  for (const o of opts) void qc.prefetchQuery(o);
};

/** The Dashboard's weekly panel asks for sessions since the Monday 11 weeks before today. Mirrors SessionsPanel's `from`. */
export function sessionsFrom(today: string): string {
  const DAY = 86_400_000;
  const t = Date.parse(`${today}T00:00:00Z`);
  const monday = t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
  return new Date(monday - 11 * 7 * DAY).toISOString().slice(0, 10);
}
const localToday = () => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** Stats, now playing and the weekly sessions in one wave (they used to wait for stats, then for the page to mount). */
export function prefetchDashboard(qc: QueryClient) {
  go(qc, q.stats(), q.playing(), q.sessions({ from: sessionsFrom(localToday()) }), q.insights());
}
export const prefetchPlaying = (qc: QueryClient) => go(qc, q.playing());
export const prefetchBacklog = (qc: QueryClient) => go(qc, q.backlog(), q.settings());
export const prefetchCompleted = (qc: QueryClient) => go(qc, q.completed(), q.settings());
export const prefetchAchievements = (qc: QueryClient) => go(qc, q.achievements(), q.achievementSummary(), q.games());
export const prefetchLists = (qc: QueryClient) => go(qc, q.lists(), q.bestOf("", ""));
export const prefetchLookup = (qc: QueryClient) => go(qc, q.lookup());
export const prefetchSettings = (qc: QueryClient) => go(qc, q.settings());
export const prefetchWrapped = (qc: QueryClient) => go(qc, q.wrappedYears());
/** The sidebar numbers, on every page. */
export const prefetchShell = (qc: QueryClient) => go(qc, q.counts());
