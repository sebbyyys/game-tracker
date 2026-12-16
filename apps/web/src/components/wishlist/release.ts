/** Release status and decades for wishlist games. Pure, so they are unit tested. */

export type ReleaseStatus = "out" | "soon";
export type GroupBy = "status" | "decade" | "none";

export interface ReleaseFacts {
  year: number | null;
  releaseDate?: string | null;
  price: { currentMinor: number | null };
}

/** Today as yyyy-mm-dd in local time. */
export const todayIso = (now: Date = new Date()): string => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

/**
 * Is the game out? In order:
 * 1. An exact release date decides: today or earlier is out, later is coming soon.
 * 2. A release year in the past is out; one in the future is coming soon.
 * 3. This year with no exact date, or no year at all: a store price (not one you typed in) means it is on sale, so it is out.
 *    Without a store price it is coming soon: nothing says it has been released.
 */
export function releaseStatus(g: ReleaseFacts, today: string = todayIso()): ReleaseStatus {
  if (g.releaseDate) return g.releaseDate <= today ? "out" : "soon";
  const thisYear = Number(today.slice(0, 4));
  if (g.year != null && g.year < thisYear) return "out";
  if (g.year != null && g.year > thisYear) return "soon";
  return g.price.currentMinor != null ? "out" : "soon";
}

/** "2010s", or "Unknown" when there is no year. */
export function decadeOf(g: Pick<ReleaseFacts, "year" | "releaseDate">): string {
  const y = g.year ?? (g.releaseDate ? Number(g.releaseDate.slice(0, 4)) : null);
  return y == null || !Number.isFinite(y) ? "Unknown" : `${Math.floor(y / 10) * 10}s`;
}

/** Newest decade first, Unknown last. */
export const sortDecades = (keys: Iterable<string>): string[] =>
  [...new Set(keys)].sort((a, b) => (a === "Unknown" ? 1 : b === "Unknown" ? -1 : Number.parseInt(b) - Number.parseInt(a)));

export const STATUS_ORDER = ["Out now", "Coming soon"] as const;
export const statusLabel = (s: ReleaseStatus): (typeof STATUS_ORDER)[number] => (s === "out" ? "Out now" : "Coming soon");

/** A game that isn't out and has no price at all: its price cells say "Not out yet". */
export const isNotOutYet = (g: ReleaseFacts & { price: { currentMinor: number | null; effectiveMinor: number | null } }, today?: string): boolean =>
  g.price.effectiveMinor == null && releaseStatus(g, today) === "soon";

/** True when the best price equals the lowest price ever seen (and isn't one you typed in). */
export const atLowestEver = (p: { currentMinor: number | null; lowestMinor: number | null; overrideMinor: number | null }): boolean =>
  p.overrideMinor == null && p.currentMinor != null && p.lowestMinor != null && p.currentMinor <= p.lowestMinor;

export const GROUP_LABEL: Record<GroupBy, string> = { status: "Release status", decade: "Decade", none: "None" };
