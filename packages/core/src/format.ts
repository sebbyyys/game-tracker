/**
 * Display formatting for calculated numbers. Every formatter takes `null` (or a non-finite number)
 * and returns the empty marker (default `—`), matching `formatDuration`.
 */

const EMPTY = "—";

function usable(n: number | null | undefined): n is number {
  return n != null && Number.isFinite(n);
}

const fixed = (dp: number) =>
  new Intl.NumberFormat("en-GB", { minimumFractionDigits: dp, maximumFractionDigits: dp });

/** Number with en-GB thousands grouping and exactly `dp` decimals: `formatNumber(12345.6)` → "12,346". */
export function formatNumber(n: number | null | undefined, dp = 0, empty = EMPTY): string {
  return usable(n) ? fixed(dp).format(n) : empty;
}

/** Ratio with one decimal and an "x": 2.5 → "2.5x", 2 → "2.0x". */
export function formatRatio(ratio: number | null | undefined, empty = EMPTY): string {
  return usable(ratio) ? `${fixed(1).format(ratio)}x` : empty;
}

/** Fraction (0–1) as a percentage: 0.734 → "73%", (0.734, 1) → "73.4%". */
export function formatPercent(fraction: number | null | undefined, dp = 0, empty = EMPTY): string {
  return usable(fraction) ? `${fixed(dp).format(fraction * 100)}%` : empty;
}

/** Count with its noun, singular only for exactly 1: (1, "year") → "1 year", (3, "game") → "3 games", (2, "day ago", "days ago"). */
export function pluralize(n: number, one: string, many = `${one}s`): string {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

/** Years, one decimal unless whole: 4.07 → "4.1 years", 1 (or 1.04) → "1 year", 0 → "0 years". */
export function formatYears(years: number | null | undefined, empty = EMPTY): string {
  if (!usable(years)) return empty;
  const rounded = Math.round(years * 10) / 10;
  return Number.isInteger(rounded) ? pluralize(rounded, "year") : `${fixed(1).format(rounded)} years`;
}
