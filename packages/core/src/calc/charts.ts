import { addDays, daysBetween } from "../dates.ts";
import type { TrackerData } from "../types.ts";

// Extra dashboard chart series. Pure functions of data + a logged-session list + today; the UI only draws them.
// Durations are minutes. Weeks start on Monday.

/** A logged play session, reduced to what the charts need. */
export interface SessionPoint {
  playedOn: string;
  minutes: number;
}

export const WEEKLY_HOURS_WEEKS = 26;
export const CALENDAR_WEEKS = 52;
export const CHART_MONTHS = 12;

/** The Monday on or before `iso`. */
export function mondayOf(iso: string): string {
  const dow = (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(iso, -dow);
}

/** First date to load sessions from so every chart here has its data. */
export function chartsSessionsFrom(today: string): string {
  return addDays(mondayOf(today), -(CALENDAR_WEEKS - 1) * 7);
}

export interface WeekHours {
  /** Monday of the week. */
  weekStart: string;
  minutes: number;
  /** Days with play that week (Steam and logged rows of one day count once). */
  sessions: number;
}

/** Minutes played per week, oldest first; the last entry is the current week. */
export function hoursPerWeek(sessions: SessionPoint[], today: string, weeks = WEEKLY_HOURS_WEEKS): WeekHours[] {
  const first = addDays(mondayOf(today), -(weeks - 1) * 7);
  const out: WeekHours[] = Array.from({ length: weeks }, (_, i) => ({ weekStart: addDays(first, i * 7), minutes: 0, sessions: 0 }));
  const seen = new Set<string>();
  for (const s of sessions) {
    if (s.playedOn > today) continue;
    const w = Math.floor(daysBetween(first, s.playedOn) / 7);
    const row = out[w];
    if (w < 0 || !row) continue;
    row.minutes += s.minutes;
    if (s.minutes > 0 && !seen.has(s.playedOn)) {
      seen.add(s.playedOn);
      row.sessions += 1;
    }
  }
  return out;
}

export interface CalendarDay {
  date: string;
  minutes: number;
}

export interface PlayCalendar {
  /** Monday that starts the first column. */
  from: string;
  /** Days from `from` up to and including today (the last week may be partial). */
  days: CalendarDay[];
  totalMinutes: number;
  activeDays: number;
}

/** Minutes per day for the last 52 weeks, a column per Monday-start week. */
export function playCalendar(sessions: SessionPoint[], today: string, weeks = CALENDAR_WEEKS): PlayCalendar {
  const from = addDays(mondayOf(today), -(weeks - 1) * 7);
  const n = daysBetween(from, today) + 1;
  const days: CalendarDay[] = Array.from({ length: n }, (_, i) => ({ date: addDays(from, i), minutes: 0 }));
  let totalMinutes = 0;
  for (const s of sessions) {
    const i = daysBetween(from, s.playedOn);
    const d = days[i];
    if (i < 0 || !d) continue;
    d.minutes += s.minutes;
    totalMinutes += s.minutes;
  }
  return { from, days, totalMinutes, activeDays: days.filter((d) => d.minutes > 0).length };
}

/** "YYYY-MM" of `iso` shifted by `n` months. */
function shiftMonth(iso: string, n: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1 + n;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return `${yy}-${String(mm + 1).padStart(2, "0")}`;
}

/** Last day of a "YYYY-MM" month. */
function monthEnd(ym: string): string {
  return addDays(`${shiftMonth(`${ym}-01`, 1)}-01`, -1);
}

/** The 12 months ending with today's, oldest first. */
function lastMonths(today: string, count = CHART_MONTHS): string[] {
  return Array.from({ length: count }, (_, i) => shiftMonth(today, i - (count - 1)));
}

export interface StartedFinishedMonth {
  /** "YYYY-MM". */
  month: string;
  started: number;
  finished: number;
}

/** Playthroughs started and games finished per month, for the last 12 months. */
export function startedVsFinished(data: TrackerData, today: string): StartedFinishedMonth[] {
  const months = lastMonths(today);
  const rows = new Map(months.map((m) => [m, { month: m, started: 0, finished: 0 }]));
  for (const p of data.playthroughs) if (p.startedOn) {
    const r = rows.get(p.startedOn.slice(0, 7));
    if (r) r.started += 1;
  }
  for (const c of data.completions) {
    const r = rows.get(c.completedOn.slice(0, 7));
    if (r) r.finished += 1;
  }
  return months.map((m) => rows.get(m)!);
}

export interface ScoreSpreadRow {
  score: number;
  count: number;
}

/** Completions per score 1 to 10 (unscored completions are left out). */
export function scoreSpread(data: TrackerData): { rows: ScoreSpreadRow[]; rated: number } {
  const rows = Array.from({ length: 10 }, (_, i) => ({ score: i + 1, count: 0 }));
  let rated = 0;
  for (const c of data.completions) {
    const r = c.score != null ? rows[Math.round(c.score) - 1] : undefined;
    if (!r) continue;
    r.count += 1;
    rated += 1;
  }
  return { rows, rated };
}

export interface BacklogPoint {
  month: string;
  /** The date the size is measured on: the month's last day (today for the current month). */
  on: string;
  size: number;
}

export interface BacklogOverTime {
  points: BacklogPoint[];
  /** True when some games have no added date, so earlier months are an estimate. */
  estimate: boolean;
  /** Games with no added date. */
  missingAddedOn: number;
}

/**
 * Backlog size at the end of each of the last 12 months: games added by then, minus those already started or finished.
 * Games with no added date (or an import-day date shared by most games) count as present from the start, which is why the result is flagged as an estimate.
 * Wishlist games count too (they are backlog games), so the last point matches the Backlog tile.
 */
export function backlogOverTime(data: TrackerData, today: string): BacklogOverTime {
  const left = new Map<number, string>();
  const note = (id: number, d: string | null) => {
    if (d && (!left.has(id) || d < left.get(id)!)) left.set(id, d);
  };
  for (const c of data.completions) note(c.gameId, c.completedOn);
  for (const p of data.playthroughs) note(p.gameId, p.startedOn);
  // A date shared by most games is an import day, not a purchase day: it says nothing about when they joined the backlog.
  const perDate = new Map<string, number>();
  let dated = 0;
  for (const g of data.games) if (g.addedOn) {
    dated += 1;
    perDate.set(g.addedOn, (perDate.get(g.addedOn) ?? 0) + 1);
  }
  const bulk = new Set([...perDate].filter(([, n]) => n >= 10 && n >= dated * 0.3).map(([d]) => d));
  const addedOf = (g: { addedOn: string | null }) => (g.addedOn && !bulk.has(g.addedOn) ? g.addedOn : null);
  let missingAddedOn = 0;
  for (const g of data.games) if (!addedOf(g)) missingAddedOn += 1;
  const points = lastMonths(today).map((month): BacklogPoint => {
    const end = monthEnd(month);
    const on = end > today ? today : end;
    let size = 0;
    for (const g of data.games) {
      const added = addedOf(g);
      if (added && added > on) continue;
      const out = left.get(g.id);
      if (out && out <= on) continue;
      // A game that is already playing or finished but has no date for it was never in the backlog we can see.
      if (!out && g.status !== "backlog") continue;
      size += 1;
    }
    return { month, on, size };
  });
  return { points, estimate: missingAddedOn > 0, missingAddedOn };
}

export interface PlatformPlayedRow {
  platform: string;
  games: number;
}

/** Games you have played (finished or playing now) by platform, most first. */
export function platformsPlayed(data: TrackerData): { rows: PlatformPlayedRow[]; noPlatformCount: number; total: number } {
  const played = new Set<number>(data.completions.map((c) => c.gameId));
  for (const g of data.games) if (g.status === "playing") played.add(g.id);
  const byId = new Map(data.games.map((g) => [g.id, g]));
  const counts = new Map<string, number>();
  let noPlatformCount = 0;
  let total = 0;
  for (const id of played) {
    const g = byId.get(id);
    if (!g) continue;
    total += 1;
    const p = g.platform?.trim();
    if (!p) noPlatformCount += 1;
    else counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  const rows = [...counts].map(([platform, games]) => ({ platform, games })).sort((a, b) => b.games - a.games || a.platform.localeCompare(b.platform));
  return { rows, noPlatformCount, total };
}

export type TimelineState = "finished" | "playing" | "onHold";

export interface TimelineEntry {
  gameId: number;
  title: string;
  /** First day of the bar. For a finish with no start date this is the finish day. */
  start: string;
  /** Last day of the bar: the finish day, or today while still playing. */
  end: string;
  state: TimelineState;
  /** False when only the finish date is known (shown as a one-day marker). */
  startKnown: boolean;
}

export interface PlayTimeline {
  /** Years that have at least one bar, newest first (always includes today's year). */
  years: number[];
  /** Every bar, sorted by start. Use `timelineWindow` to pick a year. */
  entries: TimelineEntry[];
}

/** One bar per finished playthrough and per game being played, with its dates. */
export function playTimeline(data: TrackerData, today: string): PlayTimeline {
  const title = new Map(data.games.map((g) => [g.id, g.title]));
  const entries: TimelineEntry[] = [];
  for (const c of data.completions) {
    const startKnown = !!c.startedOn && c.startedOn <= c.completedOn;
    entries.push({ gameId: c.gameId, title: title.get(c.gameId) ?? "Unknown game", start: startKnown ? c.startedOn! : c.completedOn, end: c.completedOn, state: "finished", startKnown });
  }
  for (const p of data.playthroughs) {
    if (!p.active || !p.startedOn) continue;
    entries.push({ gameId: p.gameId, title: title.get(p.gameId) ?? "Unknown game", start: p.startedOn, end: p.startedOn > today ? p.startedOn : today, state: p.onHold ? "onHold" : "playing", startKnown: true });
  }
  entries.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.title.localeCompare(b.title));
  const ys = new Set<number>([Number(today.slice(0, 4))]);
  for (const e of entries) {
    ys.add(Number(e.start.slice(0, 4)));
    ys.add(Number(e.end.slice(0, 4)));
  }
  return { years: [...ys].sort((a, b) => b - a), entries };
}

export interface TimelineWindow {
  /** First and last day shown on the axis. */
  from: string;
  to: string;
  /** `start`/`end` are the real dates; `barStart`/`barEnd` are those clipped to the window. */
  rows: (TimelineEntry & { barStart: string; barEnd: string; clippedStart: boolean; clippedEnd: boolean })[];
  /** Bars beyond `cap`, left out. */
  more: number;
}

export const TIMELINE_CAP = 60;

/** Bars that overlap a calendar year (`2026`) or the last 12 months (`"last12"`), clipped to it, capped at `cap`. */
export function timelineWindow(entries: TimelineEntry[], which: number | "last12", today: string, cap = TIMELINE_CAP): TimelineWindow {
  const from = which === "last12" ? addDays(today, -364) : `${which}-01-01`;
  const to = which === "last12" ? today : `${which}-12-31`;
  const all = entries
    .filter((e) => e.end >= from && e.start <= to)
    .map((e) => ({ ...e, clippedStart: e.start < from, clippedEnd: e.end > to, barStart: e.start < from ? from : e.start, barEnd: e.end > to ? to : e.end }));
  return { from, to, rows: all.slice(0, cap), more: Math.max(0, all.length - cap) };
}

export interface TimeToFinish {
  buckets: { label: string; count: number }[];
  /** Finished games with no start date: not in any bucket. */
  noStart: number;
}

export const FINISH_BUCKETS = ["Same day", "2\u20137 days", "1\u20134 weeks", "1\u20133 months", "3+ months"] as const;

/** How long finished games took from start to finish, in buckets. */
export function timeToFinish(data: TrackerData): TimeToFinish {
  const counts = FINISH_BUCKETS.map(() => 0);
  let noStart = 0;
  for (const c of data.completions) {
    if (!c.startedOn || c.startedOn > c.completedOn) {
      noStart += 1;
      continue;
    }
    const d = daysBetween(c.startedOn, c.completedOn) + 1;
    const i = d <= 1 ? 0 : d <= 7 ? 1 : d <= 28 ? 2 : d <= 91 ? 3 : 4;
    counts[i]! += 1;
  }
  return { buckets: FINISH_BUCKETS.map((label, i) => ({ label, count: counts[i]! })), noStart };
}

export interface DashboardCharts {
  today: string;
  hoursPerWeek: WeekHours[];
  playCalendar: PlayCalendar;
  startedVsFinished: StartedFinishedMonth[];
  scoreSpread: { rows: ScoreSpreadRow[]; rated: number };
  backlogOverTime: BacklogOverTime;
  platformsPlayed: { rows: PlatformPlayedRow[]; noPlatformCount: number; total: number };
  timeline: PlayTimeline;
  timeToFinish: TimeToFinish;
}

/** Every optional dashboard chart in one object. `sessions` should cover `chartsSessionsFrom(today)` onward. */
export function computeCharts(data: TrackerData, sessions: SessionPoint[], today: string): DashboardCharts {
  return {
    today,
    hoursPerWeek: hoursPerWeek(sessions, today),
    playCalendar: playCalendar(sessions, today),
    startedVsFinished: startedVsFinished(data, today),
    scoreSpread: scoreSpread(data),
    backlogOverTime: backlogOverTime(data, today),
    platformsPlayed: platformsPlayed(data),
    timeline: playTimeline(data, today),
    timeToFinish: timeToFinish(data),
  };
}
