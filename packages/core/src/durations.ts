/**
 * Durations are stored as integer minutes and always displayed as `Xh MMm`
 * (`23h 50m`, `4h 05m`, `0h 53m`, `2,118h 52m`).
 *
 * Accepted input (case-insensitive, whitespace-tolerant):
 *   `23h 50m`, `23h50m`, `23h`, `50m`, `1h 75m` (minutes may exceed 59),
 *   `23:50` (h:mm, mm must be 00–59), `23.5` / `23,5` / `.5` (decimal hours), `23` (bare number = hours).
 *   Also `hr`, `hrs`, `hour(s)`, `min(s)`, `minute(s)` as unit words.
 * Decimal hours are rounded to the nearest minute. Negative values are rejected.
 */

export type DurationParse = { ok: true; minutes: number } | { ok: false; error: string };

const MAX_MINUTES = 1_000_000 * 60; // a million hours: anything larger is a typo

const UNIT_RE =
  /^(?:(\d+(?:[.,]\d+)?)\s*(?:h|hr|hrs|hour|hours))?\s*(?:(\d+)\s*(?:m|min|mins|minute|minutes))?$/i;
const CLOCK_RE = /^(\d+):([0-5]\d)$/;
const DECIMAL_RE = /^(\d*)(?:[.,](\d+))?$/;

export function parseDuration(input: string | number | null | undefined): DurationParse {
  if (input == null) return { ok: false, error: "Enter a duration, like 1h 30m." };
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input < 0) return { ok: false, error: "Durations can't be negative." };
    return finish(input * 60);
  }
  const s = input.trim().replace(/\s+/g, " ");
  if (s === "") return { ok: false, error: "Enter a duration, like 1h 30m." };
  if (s.startsWith("-")) return { ok: false, error: "Durations can't be negative." };

  const clock = CLOCK_RE.exec(s);
  if (clock) return finish(Number(clock[1]) * 60 + Number(clock[2]));
  if (/^\d+:\d+$/.test(s)) return { ok: false, error: "In h:mm, minutes must be 00 to 59." };

  const dec = DECIMAL_RE.exec(s);
  if (dec && (dec[1] !== "" || dec[2] !== undefined)) {
    return finish(Number(`${dec[1] || "0"}.${dec[2] ?? "0"}`) * 60);
  }

  const unit = UNIT_RE.exec(s);
  if (unit && (unit[1] !== undefined || unit[2] !== undefined)) {
    const h = unit[1] !== undefined ? Number(unit[1].replace(",", ".")) : 0;
    const m = unit[2] !== undefined ? Number(unit[2]) : 0;
    return finish(h * 60 + m);
  }
  return { ok: false, error: "Try a format like 23h 50m, 23h, 50m, 23:50 or 23.5." };
}

function finish(rawMinutes: number): DurationParse {
  const minutes = Math.round(rawMinutes);
  if (minutes > MAX_MINUTES) return { ok: false, error: "That's longer than any game. Check the number." };
  return { ok: true, minutes };
}

/** Like parseDuration, but blank input means "no value" (null) instead of an error. */
export function parseOptionalDuration(input: string | number | null | undefined): DurationParse | { ok: true; minutes: null } {
  if (input == null || (typeof input === "string" && input.trim() === "")) return { ok: true, minutes: null };
  return parseDuration(input);
}

const thousands = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });

/** `23h 50m`; null/undefined → the empty marker (default `—`). Rounds fractional minutes. */
export function formatDuration(minutes: number | null | undefined, empty = "—"): string {
  if (minutes == null || !Number.isFinite(minutes)) return empty;
  const total = Math.round(minutes);
  const sign = total < 0 ? "-" : "";
  const abs = Math.abs(total);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${sign}${thousands.format(h)}h ${String(m).padStart(2, "0")}m`;
}

/** Hours as a number (for charts and rates). */
export const minutesToHours = (minutes: number): number => minutes / 60;
export const hoursToMinutes = (hours: number): number => Math.round(hours * 60);
