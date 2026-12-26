/** Price helpers for the wishlist. Pure, so they are unit tested. Formatting and parsing amounts live in core. */
import { formatMinor } from "@gt/core";

export { formatMinor, minorToField, parseMoney, type ParsedMoney } from "@gt/core";

export interface CurrencyTotal {
  currency: string;
  minor: number;
  count: number;
}

/** Sums effective prices per currency (a list can mix them), keeping first-seen order. */
export function sumByCurrency(items: { price: { effectiveMinor: number | null; currency: string } }[]): CurrencyTotal[] {
  const out = new Map<string, CurrencyTotal>();
  for (const { price } of items) {
    if (price.effectiveMinor == null) continue;
    const t = out.get(price.currency) ?? { currency: price.currency, minor: 0, count: 0 };
    t.minor += price.effectiveMinor;
    t.count += 1;
    out.set(price.currency, t);
  }
  return [...out.values()];
}

/** "£312.40", or "£312.40 and $20.00" for a mixed list. */
export const formatTotals = (totals: CurrencyTotal[]): string => totals.map((t) => formatMinor(t.minor, t.currency)).join(" and ");

/** Store links are only followed when they are plain https. */
export function safeStoreUrl(url: string | null | undefined): string | null {
  if (!url || !url.startsWith("https://")) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** Two letters, like GB. */
export const isRegion = (s: string): boolean => /^[A-Za-z]{2}$/.test(s.trim());

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
/** "2 min ago", "3 hr ago", "yesterday". Falls back to the date past a month. */
export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const sec = Math.round((t - now) / 1000);
  const abs = Math.abs(sec);
  if (abs < 60) return "just now";
  if (abs < 3600) return `${Math.round(abs / 60)} min ${sec < 0 ? "ago" : "from now"}`;
  if (abs < 86_400) return `${Math.round(abs / 3600)} hr ${sec < 0 ? "ago" : "from now"}`;
  if (abs < 30 * 86_400) return rtf.format(Math.round(sec / 86_400), "day");
  return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
