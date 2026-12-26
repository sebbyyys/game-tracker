/**
 * Money as the app keeps it: hundredths of the currency (pence, cents), whatever the currency, with the currency's three
 * letters beside it. Wishlist prices and the price you paid are written the same way. Pure.
 */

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

/** The price paid: "£34.99", "Free" for 0, empty when you haven't said. */
export function formatPaid(minor: number | null | undefined, currency: string | null | undefined): string {
  if (minor == null || !currency) return "";
  return minor === 0 ? "Free" : formatMinor(minor, currency);
}

/** The amount for an input field: "19.99", no symbol or grouping. */
export const minorToField = (minor: number | null | undefined): string => (minor == null ? "" : (minor / MINOR).toFixed(2));

export type ParsedMoney = { ok: true; minor: number } | { ok: false; error: string };

const MAX_MAJOR = 100_000;
/** The largest amount that can be typed, in hundredths. */
export const MAX_MONEY_MINOR = MAX_MAJOR * MINOR;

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

let known: Set<string> | null = null;
/** Three letters, upper case, a currency Intl knows. */
export function isCurrencyCode(code: string): boolean {
  known ??= new Set(Intl.supportedValuesOf("currency"));
  return /^[A-Z]{3}$/.test(code) && known.has(code);
}

/** " eur " becomes "EUR"; anything that isn't a currency is null. */
export function cleanCurrency(raw: string | null | undefined): string | null {
  const code = raw?.trim().toUpperCase() ?? "";
  return isCurrencyCode(code) ? code : null;
}

const EURO = ["AT", "BE", "BG", "CY", "DE", "EE", "ES", "FI", "FR", "GR", "HR", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PT", "SI", "SK"];
const REGION_CURRENCY: Record<string, string> = {
  GB: "GBP", US: "USD", CA: "CAD", AU: "AUD", NZ: "NZD", PL: "PLN", SE: "SEK", NO: "NOK", DK: "DKK", CH: "CHF", CZ: "CZK", HU: "HUF",
  RO: "RON", IS: "ISK", JP: "JPY", CN: "CNY", KR: "KRW", IN: "INR", BR: "BRL", MX: "MXN", ZA: "ZAR", TR: "TRY", UA: "UAH", SG: "SGD", HK: "HKD",
  ...Object.fromEntries(EURO.map((r) => [r, "EUR"])),
};

/** The currency of a price region like "GB" or "DE"; null for one that isn't listed. */
export const regionCurrency = (region: string | null | undefined): string | null => REGION_CURRENCY[region?.trim().toUpperCase() ?? ""] ?? null;

/**
 * The currency a new price starts with: the one on the most recently priced game (the priced game changed last), else
 * the price region's, else GBP.
 */
export function defaultCurrency(games: readonly { id: number; paidCurrency: string | null; updatedAt: Date | string }[], region: string | null | undefined): string {
  let best: { id: number; currency: string; at: number } | null = null;
  for (const g of games) {
    if (!g.paidCurrency) continue;
    const at = new Date(g.updatedAt).getTime();
    if (!best || at > best.at || (at === best.at && g.id > best.id)) best = { id: g.id, currency: g.paidCurrency, at };
  }
  return best?.currency ?? regionCurrency(region) ?? "GBP";
}

const ALWAYS = ["GBP", "EUR", "USD"];
const COMMON = ["AUD", "CAD", "CHF", "DKK", "JPY", "NOK", "NZD", "PLN", "SEK", "BRL", "CZK", "HUF", "INR", "ZAR"];

/** What the currency picker offers: the default first, then GBP, EUR, USD, the ones already used, and a few common ones. */
export function currencyChoices(preferred: string, used: readonly string[] = []): string[] {
  return [...new Set([preferred, ...ALWAYS, ...used, ...COMMON])];
}
