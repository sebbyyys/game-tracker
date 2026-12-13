/**
 * Calendar maths on ISO `yyyy-mm-dd` strings. Everything runs in UTC so results never drift with the
 * host timezone. Nothing here reads the clock except `todayIn`, which takes `now` as a parameter.
 */

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** True when `value` is a real calendar date in `yyyy-mm-dd` form (rejects 2026-02-30). */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = ISO_RE.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Milliseconds since epoch of the UTC midnight for `iso`; throws on malformed input. */
function utcMs(iso: string): number {
  if (!isIsoDate(iso)) throw new RangeError(`Not an ISO date: ${String(iso)}`);
  return Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
}

function toIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Today's date in `timeZone` (IANA name) as `yyyy-mm-dd`. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Whole days from `from` to `to` (to − from); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcMs(to) - utcMs(from)) / DAY_MS);
}

/** `iso` shifted by `n` days (n may be negative). */
export function addDays(iso: string, n: number): string {
  return toIso(utcMs(iso) + Math.trunc(n) * DAY_MS);
}

/** Calendar year of `iso`. */
export function yearOf(iso: string): number {
  utcMs(iso);
  return Number(iso.slice(0, 4));
}

/** Calendar month of `iso`, 1–12. */
export function monthOf(iso: string): number {
  utcMs(iso);
  return Number(iso.slice(5, 7));
}

/** Leap-year rule of the Gregorian calendar. */
export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** 1 for 1 January … 365/366 for 31 December. */
export function dayOfYear(iso: string): number {
  return daysBetween(`${iso.slice(0, 4)}-01-01`, iso) + 1;
}

/** 365 or 366. Accepts a year number or an ISO date. */
export function daysInYear(yearOrIso: number | string): number {
  const year = typeof yearOrIso === "number" ? yearOrIso : yearOf(yearOrIso);
  return isLeapYear(year) ? 366 : 365;
}
