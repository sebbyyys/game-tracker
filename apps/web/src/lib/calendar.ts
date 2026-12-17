import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { addDays, type SessionCalendar } from "@gt/core";
import { api } from "./api.ts";

export type CalendarView = "month" | "week" | "day";

export { addDays };
export const todayLocal = () => new Date().toLocaleDateString("sv");

/** Play per day and game for a date range (yyyy-mm-dd, inclusive, at most 400 days). The key starts with "data", so logging time refreshes it. */
export function useCalendar(f: { from: string; to: string; gameId?: number }) {
  return useQuery({
    queryKey: ["data", "calendar", f] as const,
    queryFn: () => api<SessionCalendar>("/api/calendar", { query: f }),
    placeholderData: keepPreviousData,
  });
}

export const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
/** 0 = Monday … 6 = Sunday. */
export const weekdayIndex = (iso: string) => (new Date(ms(iso)).getUTCDay() + 6) % 7;
export const mondayOf = (iso: string) => addDays(iso, -weekdayIndex(iso));
export const sundayOf = (iso: string) => addDays(mondayOf(iso), 6);
export const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
export const monthEnd = (iso: string) => addDays(addMonths(monthStart(iso), 1), -1);
export const isoOf = (y: number, m0: number, d: number) => new Date(Date.UTC(y, m0, d)).toISOString().slice(0, 10);

/** Moves by whole months, keeping the day of the month where it exists (31 Jan + 1 month = 28 Feb). */
export function addMonths(iso: string, n: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1 + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return isoOf(y, m, Math.min(Number(iso.slice(8, 10)), last));
}

/** The 4–6 Monday-first weeks that show the month of `iso`: first and last date shown, and the weeks as arrays of 7 dates. */
export function monthWeeks(iso: string): { from: string; to: string; weeks: string[][] } {
  const from = mondayOf(monthStart(iso));
  const to = sundayOf(monthEnd(iso));
  const weeks: string[][] = [];
  for (let d = from; d <= to; d = addDays(d, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
  return { from, to, weeks };
}

export const rangeOf = (view: CalendarView, iso: string): { from: string; to: string } => {
  if (view === "day") return { from: iso, to: iso };
  if (view === "week") return { from: mondayOf(iso), to: sundayOf(iso) };
  const m = monthWeeks(iso);
  return { from: m.from, to: m.to };
};

/** Moves the focused date by a step of the view (a month, a week or a day). */
export const stepDate = (view: CalendarView, iso: string, dir: 1 | -1) => (view === "month" ? addMonths(iso, dir) : addDays(iso, dir * (view === "week" ? 7 : 1)));

const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(ms(iso)).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
/** "Thursday 17 December" (with the year when asked). */
export const dayLong = (iso: string, year = false) => fmt(iso, { weekday: "long", day: "numeric", month: "long", ...(year ? { year: "numeric" } : null) });
export const dayShort = (iso: string) => fmt(iso, { day: "numeric", month: "short" });
export const weekdayShort = (iso: string) => fmt(iso, { weekday: "short" });
export const monthTitle = (iso: string) => fmt(iso, { month: "long", year: "numeric" });
export const monthShortYear = (iso: string) => fmt(iso, { month: "short", year: "numeric" });

/** Compact time for tight places: "3h 20m", "45m", "2h". */
export function shortDur(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h && m ? `${h}h ${String(m).padStart(2, "0")}m` : h ? `${h}h` : `${m}m`;
}

/** Every week that touches the year of `iso`: Monday on or before 1 Jan to the Sunday on or after 31 Dec (at most 371 days). */
export const yearRange = (iso: string) => ({ from: mondayOf(`${iso.slice(0, 4)}-01-01`), to: sundayOf(`${iso.slice(0, 4)}-12-31`) });

/** "Brightest from 5h" style caption for a scale whose top step starts at `max` minutes. */
export const scaleCaption = (max: number, per: string) => (max > 0 ? `Brightest at ${shortDur(max)} ${per}` : "No play this year yet");
