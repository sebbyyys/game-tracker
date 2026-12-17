import { addDays, daysBetween, formatDuration } from "@gt/core";

/** The Play rhythm panel's numbers, from play sessions only (each logged "+ time" and each Steam-sync gain). Pure, so it is tested on its own. */
export interface RhythmSession {
  playedOn: string;
  minutes: number;
}

export const RHYTHM_WEEKS = 12;
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/** 0 no play, then 1 short, 2 a good session, 3 a long day. */
export type RhythmLevel = 0 | 1 | 2 | 3;
export const levelOf = (minutes: number): RhythmLevel => (minutes <= 0 ? 0 : minutes < 45 ? 1 : minutes < 120 ? 2 : 3);

export interface RhythmDay {
  date: string;
  minutes: number;
  level: RhythmLevel;
  /** 0 Monday … 6 Sunday. */
  row: number;
  /** 0 is the oldest week. */
  col: number;
  /** After today: shown as an empty slot. */
  future: boolean;
}

export interface Rhythm {
  from: string;
  to: string;
  days: RhythmDay[];
  /** One entry per column, set where a new month starts. */
  months: (string | null)[];
  totalMin: number;
  sessionCount: number;
  streak: { days: number; endsOn: string | null };
  favourite: { weekday: string; avgMin: number } | null;
  /** Median session length, in minutes. */
  typicalMin: number | null;
}

/** 0 Monday … 6 Sunday for an ISO date. */
export const weekdayIndex = (iso: string): number => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** First day of the 12-week grid: the Monday 11 weeks before this week's Monday. */
export function rhythmStart(today: string, weeks = RHYTHM_WEEKS): string {
  return addDays(today, -weekdayIndex(today) - (weeks - 1) * 7);
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}

export function buildRhythm(sessions: readonly RhythmSession[], today: string, weeks = RHYTHM_WEEKS): Rhythm {
  const from = rhythmStart(today, weeks);
  const to = addDays(from, weeks * 7 - 1);
  const byDay = new Map<string, number>();
  for (const s of sessions) {
    if (s.playedOn < from || s.playedOn > today || !(s.minutes > 0)) continue;
    byDay.set(s.playedOn, (byDay.get(s.playedOn) ?? 0) + s.minutes);
  }
  // A day can hold several rows (Steam and logged time, several games): the day's total is what counts once.
  const lengths = [...byDay.values()];
  const days: RhythmDay[] = [];
  for (let i = 0; i < weeks * 7; i++) {
    const date = addDays(from, i);
    const minutes = byDay.get(date) ?? 0;
    days.push({ date, minutes, level: levelOf(minutes), row: i % 7, col: Math.floor(i / 7), future: date > today });
  }
  const months = Array.from({ length: weeks }, (_, c) => {
    const m = Number(addDays(from, c * 7).slice(5, 7));
    const prev = c === 0 ? 0 : Number(addDays(from, (c - 1) * 7).slice(5, 7));
    const next = Number(addDays(from, (c + 1) * 7).slice(5, 7));
    // The first column keeps its label unless the next column starts a new month (the two would collide).
    return c === 0 ? (next === m ? MONTHS[m - 1]! : null) : m !== prev ? MONTHS[m - 1]! : null;
  });
  // Longest run of consecutive days with play, inside the window.
  let best = { days: 0, endsOn: null as string | null };
  let run = 0;
  for (const d of days) {
    if (d.future) break;
    run = d.minutes > 0 ? run + 1 : 0;
    if (run > best.days) best = { days: run, endsOn: d.date };
  }
  // Favourite weekday: the one with the most play per week, over the weeks that have already happened.
  const total = new Array<number>(7).fill(0);
  const seen = new Array<number>(7).fill(0);
  for (const d of days) {
    if (d.future) continue;
    total[d.row]! += d.minutes;
    seen[d.row]!++;
  }
  let fav: Rhythm["favourite"] = null;
  let top = 0;
  for (let r = 0; r < 7; r++) {
    const avg = seen[r]! ? total[r]! / seen[r]! : 0;
    if (avg > top) {
      top = avg;
      fav = { weekday: WEEKDAYS[r]!, avgMin: Math.round(avg) };
    }
  }
  return { from, to, days, months, totalMin: [...byDay.values()].reduce((a, b) => a + b, 0), sessionCount: lengths.length, streak: best, favourite: fav, typicalMin: median(lengths) };
}

const DAY_FMT = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
/** "Sat 12 Dec, 2h 40m", or "Sat 12 Dec, no play". */
export const dayTitle = (d: Pick<RhythmDay, "date" | "minutes">): string => `${DAY_FMT(d.date)}, ${d.minutes > 0 ? formatDuration(d.minutes) : "no play"}`;

/** Play time in the 7 days ending today, for one game (or all), and on how many days. */
export function lastWeek(sessions: readonly (RhythmSession & { gameId?: number })[], today: string, gameId?: number): { minutes: number; count: number } {
  const from = addDays(today, -6);
  let minutes = 0;
  const days = new Set<string>();
  for (const s of sessions) {
    if (gameId != null && s.gameId !== gameId) continue;
    if (s.playedOn < from || s.playedOn > today || !(s.minutes > 0)) continue;
    minutes += s.minutes;
    days.add(s.playedOn);
  }
  return { minutes, count: days.size };
}

/** "Today", "Yesterday", "5 days ago", "3 weeks ago", for a date on or before today. */
export function agoWords(iso: string, today: string): string {
  const d = daysBetween(iso, today);
  if (d <= 0) return "Today";
  if (d === 1) return "Yesterday";
  if (d < 14) return `${d} days ago`;
  if (d < 60) return `${Math.floor(d / 7)} weeks ago`;
  return `${Math.floor(d / 30)} months ago`;
}
