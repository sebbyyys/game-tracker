import type { ArtPrefs } from "../art.ts";
import { addDays, daysBetween, isIsoDate } from "../dates.ts";
import type { HourMinutes } from "./play-days.ts";

// The play calendar: play_sessions rows grouped by local day, then by game. Pure; dates are local yyyy-mm-dd strings.

/** The longest range the calendar answers for, in days (inclusive). */
export const CALENDAR_MAX_DAYS = 400;

/** Where a play_sessions row came from: logged by hand, the Steam sync, or a third-party time source. */
export const PLAY_SOURCES = ["manual", "steam", "prism", "playnite", "heroic", "lutris", "mcserver", "timer", "generic"] as const;
export type PlaySource = (typeof PLAY_SOURCES)[number];
/** Words for the tag next to a day's time. */
export const SOURCE_LABEL: Record<PlaySource, string> = { manual: "Logged", steam: "Steam", prism: "Prism", playnite: "Playnite", heroic: "Heroic", lutris: "Lutris", mcserver: "Minecraft server", timer: "Timer", generic: "Tracked" };
/** Rows a sync or tracker wrote (not typed in by you) can't be edited. */
export const isAutoSource = (s: string): boolean => s !== "manual";

/** One play_sessions row joined with its game. */
export interface PlayCalendarRow {
  id: number;
  playthroughId: number;
  gameId: number;
  title: string;
  platform: string | null;
  status: "backlog" | "playing" | "completed";
  artVersion: number;
  artKinds: string[];
  artPrefs?: ArtPrefs | null;
  playedOn: string;
  minutes: number;
  source: PlaySource;
  note: string | null;
  hours?: HourMinutes | null;
}

export interface PlayDayEntry {
  id: number;
  playthroughId: number;
  minutes: number;
  source: PlaySource;
  note: string | null;
  /** Minutes per local hour, when the time of day is known. */
  hours?: HourMinutes;
}

export interface PlayDayGame {
  gameId: number;
  title: string;
  platform: string | null;
  status: "backlog" | "playing" | "completed";
  artVersion: number;
  artKinds: string[];
  artPrefs?: ArtPrefs | null;
  minutes: number;
  steamMin: number;
  manualMin: number;
  /** Time from third-party trackers (Prism, Heroic, Lutris, a server, the timer). */
  otherMin: number;
  /** The playthrough that has the most recent entry that day (where "Log time" goes). */
  playthroughId: number;
  entries: PlayDayEntry[];
}

export interface PlayDay {
  date: string;
  minutes: number;
  games: PlayDayGame[];
}

export interface SessionCalendar {
  from: string;
  to: string;
  /** Only days with play, oldest first. */
  days: PlayDay[];
  totalMin: number;
  daysPlayed: number;
}

/** A message safe to show when the range is not usable, else null. */
export function checkCalendarRange(from: string, to: string, maxDays = CALENDAR_MAX_DAYS): string | null {
  if (!isIsoDate(from) || !isIsoDate(to)) return "Use the date format yyyy-mm-dd for from and to.";
  if (to < from) return "The end date is before the start date.";
  if (daysBetween(from, to) + 1 > maxDays) return `Ask for at most ${maxDays} days at a time.`;
  return null;
}

/**
 * Groups rows into days and, within a day, one entry per game (however many rows it has). Rows outside [from, to] are ignored.
 * Games in a day are sorted by minutes (most first), then title; days oldest first. Minutes always add up to the rows' total.
 */
export function buildCalendar(rows: readonly PlayCalendarRow[], from: string, to: string): SessionCalendar {
  const byDay = new Map<string, Map<number, PlayDayGame & { lastId: number }>>();
  for (const r of rows) {
    if (r.playedOn < from || r.playedOn > to || !(r.minutes > 0)) continue;
    let day = byDay.get(r.playedOn);
    if (!day) byDay.set(r.playedOn, (day = new Map()));
    let g = day.get(r.gameId);
    if (!g) {
      g = { gameId: r.gameId, title: r.title, platform: r.platform, status: r.status, artVersion: r.artVersion, artKinds: r.artKinds, artPrefs: r.artPrefs ?? null, minutes: 0, steamMin: 0, manualMin: 0, otherMin: 0, playthroughId: r.playthroughId, entries: [], lastId: -1 };
      day.set(r.gameId, g);
    }
    g.minutes += r.minutes;
    if (r.source === "steam") g.steamMin += r.minutes;
    else if (r.source === "manual") g.manualMin += r.minutes;
    else g.otherMin += r.minutes;
    g.entries.push({ id: r.id, playthroughId: r.playthroughId, minutes: r.minutes, source: r.source, note: r.note, ...(r.hours ? { hours: r.hours } : {}) });
    if (r.id > g.lastId) {
      g.lastId = r.id;
      g.playthroughId = r.playthroughId;
    }
  }
  const days: PlayDay[] = [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, m]) => {
      const games = [...m.values()]
        .map(({ lastId: _l, ...g }) => ({ ...g, entries: g.entries.sort((a, b) => a.id - b.id) }))
        .sort((a, b) => b.minutes - a.minutes || a.title.localeCompare(b.title));
      return { date, minutes: games.reduce((s, g) => s + g.minutes, 0), games };
    });
  return { from, to, days, totalMin: days.reduce((s, d) => s + d.minutes, 0), daysPlayed: days.length };
}

export interface PlayStats {
  /** Minutes in the month of `today`. */
  thisMonthMin: number;
  allTimeMin: number;
  daysPlayed: number;
  /** The longest run of consecutive days with play. */
  longestStreak: { days: number; from: string; to: string } | null;
  bestDay: { date: string; minutes: number } | null;
}

/** Totals over `days` (as built by buildCalendar, any range): this month, all time, days played, longest streak, best day. */
export function playStats(days: readonly Pick<PlayDay, "date" | "minutes">[], today: string): PlayStats {
  const sorted = [...days].filter((d) => d.minutes > 0).sort((a, b) => (a.date < b.date ? -1 : 1));
  let streak: PlayStats["longestStreak"] = null;
  let runFrom = "";
  let run = 0;
  let best: PlayStats["bestDay"] = null;
  sorted.forEach((d, i) => {
    run = i > 0 && daysBetween(sorted[i - 1]!.date, d.date) === 1 ? run + 1 : 1;
    if (run === 1) runFrom = d.date;
    if (!streak || run > streak.days) streak = { days: run, from: runFrom, to: d.date };
    if (!best || d.minutes > best.minutes) best = { date: d.date, minutes: d.minutes };
  });
  const month = today.slice(0, 7);
  return {
    thisMonthMin: sorted.filter((d) => d.date.startsWith(month)).reduce((s, d) => s + d.minutes, 0),
    allTimeMin: sorted.reduce((s, d) => s + d.minutes, 0),
    daysPlayed: sorted.length,
    longestStreak: streak,
    bestDay: best,
  };
}

/**
 * A stable colour slot (0 to slots-1) for each game: gameId mod slots, so a game keeps its colour from week to week.
 * When two games of the same set land on one slot, the one with the higher id moves to the next free slot (deterministic, ids ascending).
 * With more games than slots the extra ones share slots.
 */
export function seriesSlots(gameIds: Iterable<number>, slots = 8): Map<number, number> {
  const ids = [...new Set(gameIds)].sort((a, b) => a - b);
  const taken = new Set<number>();
  const out = new Map<number, number>();
  for (const id of ids) {
    let s = ((id % slots) + slots) % slots;
    if (taken.size < slots) while (taken.has(s)) s = (s + 1) % slots;
    taken.add(s);
    out.set(id, s);
  }
  return out;
}

export type HeatLevel = 0 | 1 | 2 | 3 | 4;

/**
 * Colour step 0 to 4 for `value` against `max` (the largest value at that granularity, over the visible year):
 * 0 is nothing, then four equal quarters of `max`. Anything above `max` is step 4.
 */
export function levelFor(value: number, max: number): HeatLevel {
  if (!(value > 0) || !(max > 0)) return 0;
  return Math.min(4, Math.max(1, Math.ceil((value / max) * 4))) as HeatLevel;
}

/** The upper edge in minutes of steps 1 to 4 for a given max (for the legend). */
export const levelBounds = (max: number): [number, number, number, number] => [max / 4, max / 2, (max * 3) / 4, max];

/** The Monday on or before `iso`. */
export function mondayOfIso(iso: string): string {
  const idx = (((daysBetween("1970-01-05", iso) % 7) + 7) % 7);
  return addDays(iso, -idx);
}

/** Minutes per week, keyed by the week's Monday. */
export function weekTotals(days: readonly Pick<PlayDay, "date" | "minutes">[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const d of days) m.set(mondayOfIso(d.date), (m.get(mondayOfIso(d.date)) ?? 0) + d.minutes);
  return m;
}

/** Minutes per month, keyed "yyyy-mm". */
export function monthTotals(days: readonly Pick<PlayDay, "date" | "minutes">[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const d of days) m.set(d.date.slice(0, 7), (m.get(d.date.slice(0, 7)) ?? 0) + d.minutes);
  return m;
}

/** The largest value of a map (0 when empty). */
export const maxOf = (m: Iterable<number>): number => Math.max(0, ...m);

export interface WeekDigest {
  from: string;
  to: string;
  minutes: number;
  daysPlayed: number;
  /** Logged, synced or tracked entries in the week (one per game per source per day). */
  sessions: number;
  /** Games played, most time first. */
  games: { gameId: number; title: string; minutes: number }[];
}

/** One Monday-to-Sunday week of play, from the calendar's days: hours, days played, sessions and the games with their minutes. */
export function weekDigest(days: readonly PlayDay[], monday: string): WeekDigest {
  const to = addDays(monday, 6);
  const mine = days.filter((d) => d.date >= monday && d.date <= to && d.minutes > 0);
  const byGame = new Map<number, { gameId: number; title: string; minutes: number }>();
  let sessions = 0;
  for (const d of mine)
    for (const g of d.games) {
      sessions += g.entries.length;
      const cur = byGame.get(g.gameId) ?? { gameId: g.gameId, title: g.title, minutes: 0 };
      cur.minutes += g.minutes;
      byGame.set(g.gameId, cur);
    }
  return {
    from: monday,
    to,
    minutes: mine.reduce((m, d) => m + d.minutes, 0),
    daysPlayed: mine.length,
    sessions,
    games: [...byGame.values()].sort((a, b) => b.minutes - a.minutes || a.title.localeCompare(b.title)),
  };
}
