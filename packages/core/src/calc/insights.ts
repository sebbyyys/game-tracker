import { addDays, daysBetween } from "../dates.ts";
import type { Game, TrackerData } from "../types.ts";
import { isBacklog, isWishlist } from "./backlog.ts";

// Two looks at your own history: what happened around this day in the past, and how long the backlog has waited.
// Pure functions of data + today; games that aren't in `data.games` (deleted ones) are left out.

/** `n` calendar months before `iso`, clamped to the end of a shorter month (31 May - 3 months = 28 Feb). */
export function monthsBefore(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const at = y * 12 + (m - 1) - n;
  const year = Math.floor(at / 12);
  const month = at - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** Whole calendar months from `from` up to `to` (0 when `from` is later). */
export function monthsBetween(from: string, to: string): number {
  const n = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
  return Math.max(0, n > 0 && monthsBefore(to, n) < from ? n - 1 : n);
}

/* ── Looking back ── */

/** Days either side of a mark that still count. */
export const LOOK_BACK_WINDOW = 3;
export const LOOK_BACK_ROWS = 3;

/** Strongest first. */
const KINDS = ["finished", "started", "played"] as const;
export type LookBackKind = (typeof KINDS)[number];

export interface LookBackRow {
  gameId: number;
  title: string;
  kind: LookBackKind;
  /** The real day it happened. */
  date: string;
  /** The mark it is shown under: 1, 3 or 6 months, or whole years (12, 24, ...). */
  monthsAgo: number;
  /** False when the day is near the mark rather than on it. */
  exact: boolean;
  /** The finish's score (1 to 10); null for other kinds. */
  score: number | null;
}

interface Happened {
  gameId: number;
  title: string;
  kind: LookBackKind;
  date: string;
  score: number | null;
  minutes: number;
}

/**
 * What was finished, started or played around this day 1, 3 and 6 months ago and every whole year ago. At most one row
 * per mark and per game, three in all; years come before months, the longest ago first.
 */
export function lookBack(
  data: Pick<TrackerData, "games" | "playthroughs" | "completions">,
  sessions: readonly { gameId: number; playedOn: string; minutes: number }[],
  today: string,
): LookBackRow[] {
  const titles = new Map(data.games.map((g) => [g.id, g.title]));
  const events: Happened[] = [];
  const add = (gameId: number, kind: LookBackKind, date: string | null, score: number | null = null, minutes = 0) => {
    const title = titles.get(gameId);
    if (title !== undefined && date && date <= today) events.push({ gameId, title, kind, date, score, minutes });
  };
  for (const c of data.completions) {
    add(c.gameId, "finished", c.completedOn, c.score);
    add(c.gameId, "started", c.startedOn);
  }
  for (const p of data.playthroughs) add(p.gameId, "started", p.startedOn);
  for (const s of sessions) if (s.minutes > 0) add(s.gameId, "played", s.playedOn, null, s.minutes);
  if (!events.length) return [];

  const earliest = events.reduce((a, e) => (e.date < a ? e.date : a), today);
  const marks = [1, 3, 6];
  for (let n = 12; monthsBefore(today, n) >= addDays(earliest, -LOOK_BACK_WINDOW); n += 12) marks.push(n);

  const rows: LookBackRow[] = [];
  const used = new Set<number>();
  for (const monthsAgo of marks.sort((a, b) => b - a)) {
    if (rows.length === LOOK_BACK_ROWS) break;
    const mark = monthsBefore(today, monthsAgo);
    const off = (e: Happened) => Math.abs(daysBetween(mark, e.date));
    const near = events.filter((e) => !used.has(e.gameId) && off(e) <= LOOK_BACK_WINDOW);
    const played = new Map<number, number>();
    for (const e of near) if (e.kind === "played") played.set(e.gameId, (played.get(e.gameId) ?? 0) + e.minutes);
    const [best] = near.sort(
      (a, b) =>
        KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
        (a.kind === "played" ? played.get(b.gameId)! - played.get(a.gameId)! || a.gameId - b.gameId : 0) ||
        off(a) - off(b) ||
        (b.score ?? 0) - (a.score ?? 0) ||
        b.date.localeCompare(a.date) ||
        a.gameId - b.gameId,
    );
    if (!best) continue;
    used.add(best.gameId);
    rows.push({ gameId: best.gameId, title: best.title, kind: best.kind, date: best.date, monthsAgo, exact: best.date === mark, score: best.score });
  }
  return rows;
}

/* ── Backlog age ── */

export const AGE_BUCKETS = [
  { label: "Under 3 months", fromMonths: 0 },
  { label: "3\u20136 months", fromMonths: 3 },
  { label: "6\u201312 months", fromMonths: 6 },
  { label: "1\u20132 years", fromMonths: 12 },
  { label: "2\u20135 years", fromMonths: 24 },
  { label: "Over 5 years", fromMonths: 60 },
] as const;
/** A day counts as an import day when this many backlog games, and this share of the dated ones, were added with it. */
export const IMPORT_DAY_MIN = 20;
export const IMPORT_DAY_SHARE = 0.25;
/** Fewer known games than this and there is no median. */
export const MEDIAN_MIN = 4;
export const OLDEST_LIMIT = 5;

export interface WaitingGame {
  gameId: number;
  title: string;
  since: string;
  days: number;
  months: number;
}

export interface BacklogAge {
  /** Every backlog game you own; the wishlist is not waiting to be played. */
  total: number;
  /** Games whose wait is known; only these are in the numbers. */
  known: number;
  /** Left out because their only date is the day everything was imported. */
  unknownImport: number;
  /** Left out because they have no date at all. */
  unknownNoDate: number;
  /** Half of the known games have waited at least this long; null with fewer than four of them. */
  median: { days: number; months: number } | null;
  buckets: { label: string; count: number }[];
  /** The longest waiting, at most five. */
  oldest: WaitingGame[];
}

/** A game plus the day (server's time zone) its row was made in the app. */
export type AgedGame = Game & { createdOn?: string | null };

/** How long the backlog has waited: since the later of the day a game was added and its last finish. */
export function backlogAge(data: { games: readonly AgedGame[]; completions: TrackerData["completions"] }, today: string): BacklogAge {
  const games = data.games.filter((g) => isBacklog(g) && !isWishlist(g));
  const lastDone = new Map<number, string>();
  for (const c of data.completions) if (c.completedOn > (lastDone.get(c.gameId) ?? "")) lastDone.set(c.gameId, c.completedOn);

  const dated = games.filter((g) => g.addedOn);
  const madeThatDay = new Map<string, number>();
  for (const g of dated) if (g.createdOn === g.addedOn) madeThatDay.set(g.addedOn!, (madeThatDay.get(g.addedOn!) ?? 0) + 1);
  const imported = (g: AgedGame) => {
    if (!g.addedOn || g.createdOn !== g.addedOn) return false;
    const n = madeThatDay.get(g.addedOn)!;
    return n >= IMPORT_DAY_MIN && n >= dated.length * IMPORT_DAY_SHARE;
  };

  let unknownImport = 0;
  let unknownNoDate = 0;
  const waiting: WaitingGame[] = [];
  for (const g of games) {
    const done = lastDone.get(g.id);
    const fromImport = imported(g);
    const added = fromImport ? null : g.addedOn;
    // A finish after the import day is a real date; one before it leaves the import day as the later, unreliable one.
    const since = added ? (done && done > added ? done : added) : done && done > (g.addedOn ?? "") ? done : null;
    if (!since) {
      if (fromImport) unknownImport++;
      else unknownNoDate++;
      continue;
    }
    waiting.push({ gameId: g.id, title: g.title, since, days: Math.max(0, daysBetween(since, today)), months: monthsBetween(since, today) });
  }
  waiting.sort((a, b) => a.since.localeCompare(b.since) || a.title.localeCompare(b.title));

  let median: BacklogAge["median"] = null;
  if (waiting.length >= MEDIAN_MIN) {
    const mid = waiting.length >> 1;
    const days = waiting.length % 2 ? waiting[mid]!.days : Math.floor((waiting[mid - 1]!.days + waiting[mid]!.days) / 2);
    median = { days, months: monthsBetween(addDays(today, -days), today) };
  }
  const buckets = AGE_BUCKETS.map((b, i) => ({
    label: b.label as string,
    count: waiting.filter((w) => w.months >= b.fromMonths && w.months < (AGE_BUCKETS[i + 1]?.fromMonths ?? Infinity)).length,
  }));
  return { total: games.length, known: waiting.length, unknownImport, unknownNoDate, median, buckets, oldest: waiting.slice(0, OLDEST_LIMIT) };
}
