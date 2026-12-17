import { addDays, todayIn } from "../dates.ts";

// Splits one stretch of play across the local days it touched. Pure; the time zone is a parameter.

const MIN_MS = 60_000;

export interface DayMinutes {
  /** Local calendar date, yyyy-mm-dd. */
  date: string;
  minutes: number;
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
 * The parts always add up to `minutes` exactly (days with 0 minutes are left out). `minutes <= 0` gives [].
 * Example: 600 minutes ending 01:14 gives 526 minutes the day before and 74 on the day of `endAt`.
 */
export function splitPlayByDay(endAt: Date, minutes: number, timeZone: string): DayMinutes[] {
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
  return out;
}
