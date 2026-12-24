import { addDays, todayIn } from "../dates.ts";

// Splits one stretch of play across the local days it touched. Pure; the time zone is a parameter.

const MIN_MS = 60_000;
// Every time zone in use is a whole number of quarter hours from UTC, so the local hour only changes on these.
const QUARTER_MS = 15 * MIN_MS;

/** Minutes played in each local hour of one day, keys "0" to "23": { "20": 45, "21": 30 }. */
export type HourMinutes = Record<string, number>;

export interface DayMinutes {
  /** Local calendar date, yyyy-mm-dd. */
  date: string;
  minutes: number;
  /** Set only when the time of day is known. Never adds up to more than `minutes`; the rest is not known. */
  hours?: HourMinutes;
}

const HOUR_KEY = /^(\d|1\d|2[0-3])$/;

export const hourTotal = (hours: HourMinutes | null | undefined): number => Object.values(hours ?? {}).reduce((n, m) => n + m, 0);

/** `hours` when it is well formed (whole minutes over 0) and fits inside `minutes`, else null. */
export function fitHours(hours: unknown, minutes: number): HourMinutes | null {
  if (!hours || typeof hours !== "object" || Array.isArray(hours)) return null;
  const entries = Object.entries(hours);
  if (!entries.length || !entries.every(([h, m]) => HOUR_KEY.test(h) && Number.isInteger(m) && (m as number) > 0)) return null;
  return hourTotal(hours as HourMinutes) <= minutes ? (hours as HourMinutes) : null;
}

/** "00:00" to "23:00"; 24 is midnight again. */
export const hourClock = (hour: number): string => `${String(hour % 24).padStart(2, "0")}:00`;

/** The stretches of the day with play in them: "20:00 to 22:00", or "09:00 to 10:00, 20:00 to 22:00". */
export function hourRanges(hours: HourMinutes): string {
  const runs: [number, number][] = [];
  for (const h of Object.keys(hours).map(Number).sort((a, b) => a - b)) {
    const last = runs[runs.length - 1];
    if (last && last[1] === h) last[1] = h + 1;
    else runs.push([h, h + 1]);
  }
  return runs.map(([from, to]) => `${hourClock(from)} to ${hourClock(to)}`).join(", ");
}

/** When the entries whose time is known all through were played; null when there is no such entry. */
export function playedWhen(entries: readonly { minutes: number; hours?: HourMinutes | null }[]): string | null {
  const known = entries.filter((e) => e.hours && hourTotal(e.hours) === e.minutes);
  return known.length ? hourRanges(Object.assign({}, ...known.map((e) => e.hours))) : null;
}

/** Two sets added up, never to more than `minutes`: what is in `a` stays and `b` fills the room left. Null when there is none. */
export function addHours(a: HourMinutes | null | undefined, b: HourMinutes | null | undefined, minutes: number): HourMinutes | null {
  const out: HourMinutes = {};
  let room = minutes;
  for (const hours of [a, b])
    for (const [h, m] of Object.entries(hours ?? {})) {
      const take = Math.min(m, room);
      if (take <= 0) continue;
      out[h] = (out[h] ?? 0) + take;
      room -= take;
    }
  return room < minutes ? out : null;
}

/** Parts of the same day added together, oldest day first. */
export function mergeDays(a: readonly DayMinutes[], b: readonly DayMinutes[]): DayMinutes[] {
  const by = new Map<string, DayMinutes>();
  for (const d of [...a, ...b]) {
    const had = by.get(d.date);
    const minutes = (had?.minutes ?? 0) + d.minutes;
    const hours = addHours(had?.hours, d.hours, minutes);
    by.set(d.date, { date: d.date, minutes, ...(hours ? { hours } : {}) });
  }
  return [...by.values()].sort((x, y) => x.date.localeCompare(y.date));
}

/** Minutes of [endAt - total, endAt] in each local day and hour. */
function hoursByDay(endAt: Date, total: number, timeZone: string): Map<string, HourMinutes> {
  const clock = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
  const seen = new Map<number, { date: string; hour: string }>();
  const days = new Map<string, HourMinutes>();
  const start = endAt.getTime() - total * MIN_MS;
  for (let i = 0; i < total; i++) {
    // Each minute counts where its middle is (rounding halves like the day split does).
    const t = start + i * MIN_MS + MIN_MS / 2 - 1;
    const quarter = Math.floor(t / QUARTER_MS);
    let at = seen.get(quarter);
    if (!at) {
      const parts = clock.formatToParts(new Date(t));
      const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
      seen.set(quarter, (at = { date: `${get("year")}-${get("month")}-${get("day")}`, hour: String(Number(get("hour"))) }));
    }
    const hours = days.get(at.date) ?? {};
    hours[at.hour] = (hours[at.hour] ?? 0) + 1;
    days.set(at.date, hours);
  }
  return days;
}

/** The first instant (to the minute) whose local date in `timeZone` is `date`. DST-safe: it searches, it never adds 24 hours. */
export function startOfLocalDay(date: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const base = Date.UTC(y, m - 1, d);
  // Offsets stay within -12h..+14h, so 26h before the UTC midnight is still the previous local day and 14h after is not.
  let lo = Math.floor((base - 26 * 3600_000) / MIN_MS); // local date < `date`
  let hi = Math.floor((base + 14 * 3600_000) / MIN_MS); // local date >= `date`
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (todayIn(timeZone, new Date(mid * MIN_MS)) >= date) hi = mid;
    else lo = mid;
  }
  return new Date(hi * MIN_MS);
}

/**
 * The play is the interval [endAt - minutes, endAt]. Returns the minutes that fall on each local day, oldest first.
 * Pass `timed` only when that interval is really when the play happened: each part then also gets its `hours`.
 * The parts always add up to `minutes` exactly (days with 0 minutes are left out). `minutes <= 0` gives [].
 * Example: 600 minutes ending 01:14 gives 526 minutes the day before and 74 on the day of `endAt`.
 */
export function splitPlayByDay(endAt: Date, minutes: number, timeZone: string, timed = false): DayMinutes[] {
  const total = Math.round(minutes);
  if (!(total > 0)) return [];
  const end = endAt.getTime();
  let cursor = end - total * MIN_MS;
  let left = total;
  const out: DayMinutes[] = [];
  while (left > 0) {
    const date = todayIn(timeZone, new Date(cursor));
    const next = startOfLocalDay(addDays(date, 1), timeZone).getTime();
    const part = next >= end ? left : Math.min(left, Math.max(0, Math.round((next - cursor) / MIN_MS)));
    if (part > 0) {
      const last = out[out.length - 1];
      if (last && last.date === date) last.minutes += part;
      else out.push({ date, minutes: part });
    }
    left -= part;
    // Jump to the next midnight even when rounding gave this day 0 minutes, so the loop always moves.
    cursor = part > 0 ? Math.max(cursor + part * MIN_MS, next) : next;
    if (next >= end) break;
  }
  if (left > 0) {
    const last = out[out.length - 1];
    if (last) last.minutes += left;
    else out.push({ date: todayIn(timeZone, endAt), minutes: left });
  }
  if (timed) {
    const byDay = hoursByDay(endAt, total, timeZone);
    for (const part of out) {
      const hours = addHours(null, byDay.get(part.date), part.minutes);
      if (hours) part.hours = hours;
    }
  }
  return out;
}
