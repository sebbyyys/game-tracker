import { addDays, daysBetween } from "../dates.ts";
import { formatDuration } from "../durations.ts";
import { weekStartOf } from "./week.ts";

// Backlog forecast: when you'd clear it at your real pace, and what fits before the month ends. Pure; `today` is passed in.

/** Full Monday-to-Sunday weeks the pace is averaged over. */
export const PACE_WEEKS = 8;
/** With less play logged than this, the hours-per-week setting is used instead. */
export const MIN_PACE_WEEKS = 2;
export const FITS_LIMIT = 4;
/** A clear date further off than this is given in years, not as a month. */
const MONTH_HORIZON_DAYS = 730;

export interface WeeklyPace {
  /** Minutes of play a week. 0 when nothing was played in the weeks averaged. */
  minPerWeek: number;
  /** "recent": your last full weeks of play. "setting": the hours-per-week setting, when there's under two weeks of play. */
  source: "recent" | "setting";
  /** Weeks averaged; 0 for "setting". */
  weeks: number;
}

/**
 * Average minutes a week over the last 8 full weeks (the week `today` is in doesn't count). Weeks without play count,
 * but weeks before the first logged day don't; with under 2 full weeks since then the setting is used.
 */
export function recentPace(sessions: readonly { playedOn: string; minutes: number }[], today: string, hoursPerWeek: number): WeeklyPace {
  const thisWeek = weekStartOf(today);
  const from = addDays(thisWeek, -7 * PACE_WEEKS);
  let first: string | null = null;
  let total = 0;
  for (const s of sessions) {
    if (!(s.minutes > 0) || s.playedOn >= thisWeek) continue;
    if (first === null || s.playedOn < first) first = s.playedOn;
    if (s.playedOn >= from) total += s.minutes;
  }
  const weeks = first === null ? 0 : Math.min(PACE_WEEKS, daysBetween(weekStartOf(first), thisWeek) / 7);
  if (weeks < MIN_PACE_WEEKS) return { minPerWeek: Math.round(hoursPerWeek * 60), source: "setting", weeks: 0 };
  return { minPerWeek: Math.round(total / weeks), source: "recent", weeks };
}

/** "10h", "5h 20m": a duration without a bare "00m". */
export const shortHours = (min: number): string => formatDuration(min).replace(/ 00m$/, "");

/** "at 5h 20m a week, your last 8 weeks" or "at 10h a week, your setting". */
export function paceText(pace: WeeklyPace): string {
  return `at ${shortHours(pace.minPerWeek)} a week, ${pace.source === "setting" ? "your setting" : `your last ${pace.weeks} weeks`}`;
}

export interface ClearEstimate {
  /** The backlog's time plus what's left on the games being played, which comes first. */
  totalMin: number;
  /** "March 2027" within two years, otherwise "about 6 years". */
  label: string;
  /** True when the label is a month, false when it is a number of years. */
  dated: boolean;
}

/** When the backlog would be done. null when it has no time to clear (empty, or no lengths) or there's no pace. */
export function estimateClear(backlogMin: number, playingLeftMin: number, minPerWeek: number, today: string): ClearEstimate | null {
  if (!(backlogMin > 0) || !(minPerWeek > 0)) return null;
  const totalMin = backlogMin + playingLeftMin;
  const days = Math.ceil((totalMin * 7) / minPerWeek);
  if (days > MONTH_HORIZON_DAYS) return { totalMin, label: `about ${Math.round(days / 365.25)} years`, dated: false };
  const label = new Date(`${addDays(today, days)}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return { totalMin, label, dated: true };
}

export interface MonthFits<T> {
  /** Last day of the month `today` is in. */
  monthEnd: string;
  /** Play expected from today (included) to the month's end at this pace. */
  availableMin: number;
  /** What's left of that after finishing the games being played; never below 0. */
  spareMin: number;
  /** Games that would each fit in the spare time, in the order given. */
  fits: T[];
  /** When none fits: the shortest game that has a length. */
  shortest: T | null;
}

/** Which games could still be finished this month. Pass `games` best first; games without a length never fit. */
export function monthFits<T>(games: readonly T[], lengthMin: (g: T) => number | null, playingLeftMin: number, minPerWeek: number, today: string, limit = FITS_LIMIT): MonthFits<T> {
  const monthEnd = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const availableMin = Math.round((minPerWeek * (daysBetween(today, monthEnd) + 1)) / 7);
  const spareMin = Math.max(0, availableMin - playingLeftMin);
  const sized = games.filter((g) => (lengthMin(g) ?? 0) > 0);
  const fits = sized.filter((g) => lengthMin(g)! <= spareMin).slice(0, limit);
  const shortest = fits.length ? null : sized.reduce<T | null>((best, g) => (best === null || lengthMin(g)! < lengthMin(best)! ? g : best), null);
  return { monthEnd, availableMin, spareMin, fits, shortest };
}

/** The what-if stepper: the next whole hour up or down from a weekly pace, within 0 to 168 hours. */
export function stepHours(minPerWeek: number, dir: 1 | -1): number {
  const hours = dir === 1 ? Math.floor(minPerWeek / 60) + 1 : Math.ceil(minPerWeek / 60) - 1;
  return Math.min(168, Math.max(0, hours)) * 60;
}
