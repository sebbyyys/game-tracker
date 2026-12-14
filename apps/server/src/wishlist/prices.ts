/**
 * Price sources. IsThereAnyDeal (needs ITAD_API_KEY): every store's current price for the region, the lowest one
 * after excluding the stores you ignore. Steam's own store (no key) is the fallback when a Steam app is known.
 * Amounts are minor units (pence); the currency comes from the API.
 */
import { Outbound, type FetchLike } from "./http.ts";

export interface PriceQuote {
  currency: string;
  currentMinor: number | null;
  regularMinor: number | null;
  lowestMinor: number | null;
  cutPct: number | null;
  store: string | null;
  url: string | null;
  source: "steam" | "itad";
}

interface Money {
  amount: number;
  amountInt: number;
  currency: string;
}
export interface ItadDeal {
  shop: { id: number; name: string };
  price: Money;
  regular?: Money;
  cut?: number;
  url?: string;
}
interface ItadPrices {
  id: string;
  historyLow?: { all?: Money };
  deals?: ItadDeal[];
}

const norm = (s: string) => s.trim().toLowerCase();

/** The lowest current price among stores that aren't excluded (a bigger cut wins a tie). */
export function chooseDeal(deals: ItadDeal[], excludedStores: string[]): ItadDeal | null {
  const out = new Set(excludedStores.map(norm));
  let best: ItadDeal | null = null;
  for (const d of deals) {
    if (out.has(norm(d.shop.name))) continue;
    if (!Number.isInteger(d.price?.amountInt)) continue;
    if (!best || d.price.amountInt < best.price.amountInt || (d.price.amountInt === best.price.amountInt && (d.cut ?? 0) > (best.cut ?? 0))) best = d;
  }
  return best;
}

const ITAD = "https://api.isthereanydeal.com";

export class PriceSources {
  private http: Outbound;
  private shopCache = new Map<string, { at: number; names: string[] }>();
  private idCache = new Map<string, string | null>();
  private seen = new Set<string>();
  private opts: { itadKey?: string | null; fetch?: FetchLike; gaps?: Record<string, number>; now?: () => number };
  constructor(opts: { itadKey?: string | null; fetch?: FetchLike; gaps?: Record<string, number>; now?: () => number } = {}) {
    this.opts = opts;
    this.http = new Outbound(opts.fetch, opts.gaps);
  }

  get hasItad(): boolean {
    return !!this.opts.itadKey;
  }

  private now = () => (this.opts.now ?? Date.now)();

  /** ITAD game id by Steam app id when known, else by title. Remembered in memory. */
  async itadId(title: string, steamAppId: number | null): Promise<string | null> {
    const cacheKey = steamAppId != null ? `app:${steamAppId}` : `t:${norm(title)}`;
    if (this.idCache.has(cacheKey)) return this.idCache.get(cacheKey)!;
    const find = async (name: "appid" | "title", value: string): Promise<string | null> => {
      const q = new URLSearchParams({ key: this.opts.itadKey!, [name]: value });
      const res = await this.http.request(`${ITAD}/games/lookup/v1?${q}`);
      if (!res.ok) throw new Error(`IsThereAnyDeal answered ${res.status}.`);
      const body = (await res.json()) as { found?: boolean; game?: { id?: string } };
      return body.found && body.game?.id ? body.game.id : null;
    };
    let id: string | null = null;
    if (steamAppId != null) id = await find("appid", String(steamAppId));
    if (!id) id = await find("title", title);
    this.idCache.set(cacheKey, id);
    return id;
  }

  async itadQuote(opts: { title: string; steamAppId: number | null; region: string; excludedStores: string[] }): Promise<PriceQuote | null> {
    const id = await this.itadId(opts.title, opts.steamAppId);
    if (!id) return null;
    const q = new URLSearchParams({ key: this.opts.itadKey!, country: opts.region });
    const res = await this.http.request(`${ITAD}/games/prices/v3?${q}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify([id]),
    });
    if (!res.ok) throw new Error(`IsThereAnyDeal answered ${res.status}.`);
    const [game] = (await res.json()) as ItadPrices[];
    const deals = game?.deals ?? [];
    for (const d of deals) this.seen.add(d.shop.name);
    const best = chooseDeal(deals, opts.excludedStores);
    const low = game?.historyLow?.all;
    if (!best) {
      // Known game, but no store sells it now (or all are excluded): keep the historical low only.
      return {
        currency: low?.currency ?? deals[0]?.price.currency ?? "GBP",
        currentMinor: null,
        regularMinor: null,
        lowestMinor: low?.amountInt ?? null,
        cutPct: null,
        store: null,
        url: null,
        source: "itad",
      };
    }
    return {
      currency: best.price.currency,
      currentMinor: best.price.amountInt,
      regularMinor: best.regular?.amountInt ?? best.price.amountInt,
      lowestMinor: low?.amountInt ?? null,
      cutPct: best.cut ?? 0,
      store: best.shop.name,
      url: best.url ?? null,
      source: "itad",
    };
  }

  /** Steam's store price for the region (null when the app has no price, e.g. free or unreleased). */
  async steamQuote(appId: number, region: string, excludedStores: string[]): Promise<PriceQuote | null> {
    if (excludedStores.some((s) => norm(s) === "steam")) return null;
    const q = new URLSearchParams({ appids: String(appId), cc: region.toLowerCase(), filters: "price_overview" });
    const res = await this.http.request(`https://store.steampowered.com/api/appdetails?${q}`, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`Steam answered ${res.status}.`);
    const body = (await res.json()) as Record<string, { success?: boolean; data?: { price_overview?: { currency: string; initial: number; final: number; discount_percent: number } } | unknown[] }>;
    const entry = body[String(appId)];
    const po = entry?.success && entry.data && !Array.isArray(entry.data) ? entry.data.price_overview : undefined;
    if (!po) return null;
    return {
      currency: po.currency,
      currentMinor: po.final,
      regularMinor: po.initial,
      lowestMinor: null,
      cutPct: po.discount_percent,
      store: "Steam",
      url: `https://store.steampowered.com/app/${appId}`,
      source: "steam",
    };
  }

  /** Store names for the exclude picker: ITAD's shop list for the region plus every store seen in a price check. Empty without a key. */
  async stores(region: string): Promise<string[]> {
    if (!this.opts.itadKey) return [];
    const hit = this.shopCache.get(region);
    let names = hit && this.now() - hit.at < 24 * 3600_000 ? hit.names : null;
    if (!names) {
      try {
        const res = await this.http.request(`${ITAD}/service/shops/v1?${new URLSearchParams({ country: region })}`);
        if (res.ok) {
          const list = (await res.json()) as { title?: string }[];
          names = list.map((s) => s.title).filter((t): t is string => !!t);
          this.shopCache.set(region, { at: this.now(), names });
        }
      } catch {
        // fall through to what we've seen
      }
    }
    return [...new Set([...(names ?? []), ...this.seen])].sort((a, b) => a.localeCompare(b));
  }
}
