/**
 * Playing habits: what a usual week is, how the last 90 days compare with it, which weekdays you play on, and the hours
 * of the day, for the play whose time is known. Neutral on purpose: more, less, early or late is neither good nor bad.
 */
import { addDays, daysBetween } from "../dates.ts";
import { mondayOf, type SessionPoint } from "./charts.ts";
import { monthsBefore } from "./insights.ts";
import { hourClock, hourTotal, type HourMinutes } from "./play-days.ts";

/** Complete weeks looked at, and how many are needed before one can be called usual. */
export const USUAL_WEEKS = 52;
export const USUAL_MIN_WEEKS = 8;
export const LATELY_DAYS = 90;
export const FAVOURITE_MIN_WEEKS = 4;
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/** The middle half of your weeks, in minutes, to the quarter hour. */
export interface UsualRange {
  from: number;
  to: number;
}

export interface WeekdayHabit {
  /** Average minutes per such day, days without play included. */
  minutes: number;
  /** How many of those days you played, out of how many. */
  played: number;
  days: number;
}

export interface Habits {
  /** Complete weeks (Monday to Sunday) the usual range is drawn from: at most 52, none before your first play. */
  weeks: number;
  usual: UsualRange | null;
  /** Minutes a week over the last 90 days. Null without a usual range. */
  lately: { perWeek: number; against: "below" | "within" | "above" | null } | null;
  /** First day the weekday averages count; null when there are none. */
  weekdaysFrom: string | null;
  /** Monday to Sunday, or empty when nothing was played in the last 12 months. */
  weekdays: WeekdayHabit[];
  /** Index into `weekdays` of the day with the highest average; null with under 4 weeks of history or a tie. */
  favourite: number | null;
}

const toQuarter = (min: number) => Math.round(min / 15) * 15;

/** The value `q` of the way through a sorted list, between two entries when it falls there. */
function quantile(sorted: number[], q: number): number {
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  return sorted[low]! + (sorted[Math.ceil(at)]! - sorted[low]!) * (at - low);
}

export function playingHabits(sessions: SessionPoint[], today: string): Habits {
  const byDay = new Map<string, number>();
  for (const s of sessions) if (s.playedOn <= today) byDay.set(s.playedOn, (byDay.get(s.playedOn) ?? 0) + s.minutes);
  for (const [day, minutes] of byDay) if (minutes <= 0) byDay.delete(day);
  const first = [...byDay.keys()].sort()[0];
  if (!first) return { weeks: 0, usual: null, lately: null, weekdaysFrom: null, weekdays: [], favourite: null };

  // --- the usual week ---
  const thisMonday = mondayOf(today);
  const earliest = addDays(thisMonday, -7 * USUAL_WEEKS);
  const start = mondayOf(first) > earliest ? mondayOf(first) : earliest;
  const weeks = Math.max(0, daysBetween(start, thisMonday) / 7);
  const totals = new Array<number>(weeks).fill(0);
  for (const [day, minutes] of byDay) if (day >= start && day < thisMonday) totals[Math.floor(daysBetween(start, day) / 7)]! += minutes;
  totals.sort((a, b) => a - b);
  const range = weeks >= USUAL_MIN_WEEKS ? { from: toQuarter(quantile(totals, 0.25)), to: toQuarter(quantile(totals, 0.75)) } : null;
  // Mostly weeks without play: "a usual week is nothing" says nothing.
  const usual = range && range.to > 0 ? range : null;

  // --- lately ---
  let lately: Habits["lately"] = null;
  if (usual) {
    const window = addDays(today, 1 - LATELY_DAYS);
    const from = first > window ? first : window;
    let total = 0;
    for (const [day, minutes] of byDay) if (day >= from) total += minutes;
    const perWeek = Math.round((total * 7) / (daysBetween(from, today) + 1));
    const at = toQuarter(perWeek);
    // A range of one value is too narrow to be above or below.
    const against = usual.from === usual.to ? null : at < usual.from ? "below" : at > usual.to ? "above" : "within";
    lately = { perWeek, against };
  }

  // --- weekdays ---
  const year = addDays(monthsBefore(today, 12), 1);
  const from = first > year ? first : year;
  // Today hasn't passed yet: it counts once something is logged.
  const last = byDay.has(today) ? today : addDays(today, -1);
  const sums = WEEKDAYS.map(() => ({ total: 0, played: 0, days: 0 }));
  for (let day = from; day <= last; day = addDays(day, 1)) {
    const sum = sums[daysBetween(mondayOf(day), day)]!;
    const minutes = byDay.get(day) ?? 0;
    sum.days++;
    sum.total += minutes;
    if (minutes > 0) sum.played++;
  }
  if (!sums.some((s) => s.played)) return { weeks, usual, lately, weekdaysFrom: null, weekdays: [], favourite: null };
  const weekdays = sums.map((s) => ({ minutes: s.days ? Math.round(s.total / s.days) : 0, played: s.played, days: s.days }));
  const best = Math.max(...weekdays.map((d) => d.minutes));
  const top = weekdays.flatMap((d, i) => (d.minutes === best ? [i] : []));
  const enough = daysBetween(from, today) + 1 >= 7 * FAVOURITE_MIN_WEEKS;
  return { weeks, usual, lately, weekdaysFrom: from, weekdays, favourite: enough && best > 0 && top.length === 1 ? top[0]! : null };
}

/** "45m", "4h", "6h 20m". */
export function habitTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, "0")}m`;
}

/** "4h to 9h", "about 4h", "up to 3h". */
export function usualWords({ from, to }: UsualRange): string {
  if (from === to) return `about ${habitTime(to)}`;
  return from === 0 ? `up to ${habitTime(to)}` : `${habitTime(from)} to ${habitTime(to)}`;
}

const AGAINST = { below: "less than usual", within: "about usual", above: "more than usual" };

/** The card's line, for example "A usual week is 4h to 9h. Lately you average 6h 20m, which is about usual. You play most on Saturdays." */
export function habitSentence({ weeks, usual, lately, favourite }: Habits): string {
  if (weeks < USUAL_MIN_WEEKS) return `After ${USUAL_MIN_WEEKS} full weeks of play time your usual week shows here. ${weeks || "None"} so far.`;
  if (!usual) return "Most of your weeks have no play time, so there is no usual week to show yet.";
  const parts = [`A usual week is ${usualWords(usual)}.`];
  if (lately) {
    if (!lately.perWeek) parts.push(`Nothing is logged in the last ${LATELY_DAYS} days.`);
    else parts.push(`Lately you average ${habitTime(lately.perWeek)}${lately.against ? `, which is ${AGAINST[lately.against]}` : ""}.`);
  }
  if (favourite !== null) parts.push(`You play most on ${WEEKDAYS[favourite]}s.`);
  return parts.join(" ");
}

/** Time of day shows from this much play with a known time, on at least this many days. */
export const TIMED_MIN_MINUTES = 10 * 60;
export const TIMED_MIN_DAYS = 5;
/** "You mostly play between ..." is only said when the stretch holding half of the time is at most this long. */
export const MOSTLY_MAX_HOURS = 8;

export interface TimeOfDay {
  /** Minutes with a known time in the last 12 months, and the days they fall on. */
  minutes: number;
  days: number;
  /** Minutes in each hour, 0 to 23; empty until there is enough to show. */
  hours: number[];
  /** The shortest stretch of the day holding at least half of it, `from` o'clock to `to` (it may cross midnight). */
  mostly: { from: number; to: number } | null;
}

function mostlyWindow(hours: number[], total: number): TimeOfDay["mostly"] {
  for (let length = 1; length <= MOSTLY_MAX_HOURS; length++) {
    let from = 0;
    let most = 0;
    for (let start = 0; start < 24; start++) {
      let held = 0;
      for (let i = 0; i < length; i++) held += hours[(start + i) % 24]!;
      if (held > most) [from, most] = [start, held];
    }
    if (most * 2 >= total) return { from, to: (from + length) % 24 };
  }
  return null;
}

export function playTimeOfDay(sessions: readonly (SessionPoint & { hours?: HourMinutes | null })[], today: string): TimeOfDay {
  const from = addDays(monthsBefore(today, 12), 1);
  const hours = new Array<number>(24).fill(0);
  const days = new Set<string>();
  for (const s of sessions) {
    if (s.playedOn < from || s.playedOn > today || !hourTotal(s.hours)) continue;
    days.add(s.playedOn);
    for (const [hour, m] of Object.entries(s.hours!)) hours[Number(hour)]! += m;
  }
  const minutes = hours.reduce((a, b) => a + b, 0);
  if (minutes < TIMED_MIN_MINUTES || days.size < TIMED_MIN_DAYS) return { minutes, days: days.size, hours: [], mostly: null };
  return { minutes, days: days.size, hours, mostly: mostlyWindow(hours, minutes) };
}

/** "You mostly play between 20:00 and 23:00.", or nothing when the play is spread too widely to say. */
export const timeOfDaySentence = ({ mostly }: TimeOfDay): string | null => (mostly ? `You mostly play between ${hourClock(mostly.from)} and ${hourClock(mostly.to)}.` : null);

/** The one line shown while there is too little to draw. */
export function timeOfDayThin({ minutes, days }: TimeOfDay): string {
  // Enough hours but on too few days: say the days, or the number alone would look like plenty.
  const few = minutes >= TIMED_MIN_MINUTES ? `, on ${days} ${days === 1 ? "day" : "days"}` : "";
  return `Time of day fills in as Steam, a launcher or the timer records your play. ${minutes ? habitTime(minutes) : "None"}${few} so far.`;
}
