/** Price helpers for the wishlist: minor units (pence, cents) in, text out and back. Pure, so they are unit tested. */

/** Prices travel as integers in minor units; the server divides every currency by 100. */
const MINOR = 100;

const formatters = new Map<string, Intl.NumberFormat | null>();
function formatterFor(currency: string): Intl.NumberFormat | null {
  let f = formatters.get(currency);
  if (f === undefined) {
    try {
      f = new Intl.NumberFormat("en-GB", { style: "currency", currency });
    } catch {
      f = null; // not a currency code Intl knows
    }
    formatters.set(currency, f);
  }
  return f;
}

/** 3499, "GBP" becomes "£34.99". The currency always comes from the price, never assumed. */
export function formatMinor(minor: number | null | undefined, currency: string): string {
  if (minor == null) return "";
  const major = minor / MINOR;
  const f = formatterFor(currency);
  return f ? f.format(major) : `${major.toFixed(2)} ${currency}`;
}

/** The amount for an input field: "19.99", no symbol or grouping. */
export const minorToField = (minor: number | null | undefined): string => (minor == null ? "" : (minor / MINOR).toFixed(2));

export type ParsedMoney = { ok: true; minor: number } | { ok: false; error: string };

const MAX_MAJOR = 100_000;

/**
 * Reads what people type for a price: "19.99", "£19.99", "19,99", "1,299.99", "1.299,99", "20", "$ 5".
 * Symbols and letters are ignored. With both "," and "." the last one is the decimal mark; a single one followed
 * by one or two digits is a decimal mark, and a single comma followed by exactly three digits groups thousands.
 */
export function parseMoney(input: string): ParsedMoney {
  const text = input.trim();
  if (!text) return { ok: false, error: "Enter a price, like 19.99." };
  if (/^-|^\(.*\)$/.test(text)) return { ok: false, error: "A price can't be negative." };
  const cleaned = text.replace(/[^\d.,]/g, "");
  if (!/\d/.test(cleaned)) return { ok: false, error: "Enter a price, like 19.99." };

  const lastDot = cleaned.lastIndexOf(".");
  const lastComma = cleaned.lastIndexOf(",");
  let whole: string;
  let frac = "";
  const split = (at: number) => {
    whole = cleaned.slice(0, at).replace(/[.,]/g, "");
    frac = cleaned.slice(at + 1);
  };
  const dots = (cleaned.match(/\./g) ?? []).length;
  const commas = (cleaned.match(/,/g) ?? []).length;
  whole = cleaned.replace(/[.,]/g, "");
  if (lastDot >= 0 && lastComma >= 0) {
    split(Math.max(lastDot, lastComma));
  } else if (lastDot >= 0 || lastComma >= 0) {
    const at = Math.max(lastDot, lastComma);
    const count = lastDot >= 0 ? dots : commas;
    const after = cleaned.length - at - 1;
    if (count > 1 || (after === 3 && at === lastComma)) whole = cleaned.replace(/[.,]/g, "");
    else split(at);
  }
  if (frac.length > 2) return { ok: false, error: "Use at most two decimal places." };
  if (/[.,]/.test(frac)) return { ok: false, error: "That doesn't look like a price." };
  const major = Number(whole || "0");
  if (!Number.isFinite(major) || major > MAX_MAJOR) return { ok: false, error: "That price is too high." };
  return { ok: true, minor: major * MINOR + Number(frac.padEnd(2, "0") || "0") };
}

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
