/**
 * Price sources. IsThereAnyDeal (needs ITAD_API_KEY): every store's current price for the region, the lowest one
 * after excluding the stores you ignore, plus one-time price history. GG.deals (needs GGDEALS_API_KEY): the lowest
 * official-store and key-shop prices by Steam app id. Steam's own store (no key) is the fallback when a Steam app is known.
 * Amounts are minor units (pence); the currency comes from the API.
 */
import { Outbound, type FetchLike } from "./http.ts";

export const KEYSHOPS_STORE = "GG.deals key shops";
export const GG_RETAIL_STORE = "GG.deals official stores";

/** One store's latest offer; saved in game_prices.stores. */
export interface StoreEntry {
  store: string;
  kind: "retail" | "keyshop";
  priceMinor: number;
  regularMinor: number | null;
  cutPct: number | null;
  url: string | null;
  source: "itad" | "ggdeals" | "steam";
}

/**
 * Shops that sell activation keys. GG.deals only returns one "best key shop" number with no shop name, so this list
 * is used for IsThereAnyDeal offers, which do name their shop: a match is listed as a key shop (and hidden with the
 * "Key shop prices" setting) and never counts as the best price.
 */
export const KEYSHOP_NAMES = ["cdkeys", "loaded", "kinguin", "g2a", "eneba", "gamivo", "instant gaming", "k4g", "driffle"];
export const isKeyshopName = (name: string) => KEYSHOP_NAMES.includes(name.trim().toLowerCase());

/** A past price from ITAD's history, ready to store as a price point. */
export interface HistoryPoint {
  store: string;
  priceMinor: number;
  regularMinor: number | null;
  cutPct: number | null;
  currency: string;
  at: Date;
}

export interface PriceQuote {
  currency: string;
  currentMinor: number | null;
  regularMinor: number | null;
  lowestMinor: number | null;
  cutPct: number | null;
  store: string | null;
  url: string | null;
  source: "steam" | "itad";
  /** Every store's offer (after excluded stores). */
  stores: StoreEntry[];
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
    if (out.has(norm(d.shop.name)) || isKeyshopName(d.shop.name)) continue;
    if (!Number.isInteger(d.price?.amountInt)) continue;
    if (!best || d.price.amountInt < best.price.amountInt || (d.price.amountInt === best.price.amountInt && (d.cut ?? 0) > (best.cut ?? 0))) best = d;
  }
  return best;
}

/** Every store's offer, the lowest per store, excluded stores left out. */
export function dealsToStores(deals: ItadDeal[], excludedStores: string[]): StoreEntry[] {
  const out = new Set(excludedStores.map(norm));
  const byName = new Map<string, StoreEntry>();
  for (const d of deals) {
    if (out.has(norm(d.shop.name)) || !Number.isInteger(d.price?.amountInt)) continue;
    const prev = byName.get(d.shop.name);
    if (prev && prev.priceMinor <= d.price.amountInt) continue;
    byName.set(d.shop.name, {
      store: d.shop.name,
      kind: isKeyshopName(d.shop.name) ? "keyshop" : "retail",
      priceMinor: d.price.amountInt,
      regularMinor: d.regular?.amountInt ?? d.price.amountInt,
      cutPct: d.cut ?? 0,
      url: d.url ?? null,
      source: "itad",
    });
  }
  return [...byName.values()].sort((a, b) => a.priceMinor - b.priceMinor);
}

const ITAD = "https://api.isthereanydeal.com";
const GGDEALS = "https://api.gg.deals";

export interface PriceSourceOptions {
  itadKey?: string | null;
  ggDealsKey?: string | null;
  fetch?: FetchLike;
  gaps?: Record<string, number>;
  now?: () => number;
}

const minor = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

export class PriceSources {
  private http: Outbound;
  private shopCache = new Map<string, { at: number; names: string[] }>();
  private idCache = new Map<string, string | null>();
  private seen = new Set<string>();
  private opts: PriceSourceOptions;
  constructor(opts: PriceSourceOptions = {}) {
    this.opts = opts;
    this.http = new Outbound(opts.fetch, opts.gaps);
  }

  get hasItad(): boolean {
    return !!this.opts.itadKey;
  }

  get hasKeyshops(): boolean {
    return !!this.opts.ggDealsKey;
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
    const stores = dealsToStores(deals, opts.excludedStores);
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
        stores,
      };
    }
    return {
      currency: best.price.currency,
      currentMinor: best.price.amountInt,
      regularMinor: best.regular?.amountInt ?? best.price.amountInt,
      // A low in another currency can't be compared with this price, so it counts as unknown.
      lowestMinor: low && low.currency === best.price.currency ? low.amountInt : null,
      cutPct: best.cut ?? 0,
      store: best.shop.name,
      url: best.url ?? null,
      source: "itad",
      stores,
    };
  }

  /** ITAD's price changes for a game over the last year (one per change), minus excluded stores. Empty when the game isn't known. */
  async itadHistory(opts: { title: string; steamAppId: number | null; region: string; excludedStores: string[]; days?: number }): Promise<HistoryPoint[]> {
    const id = await this.itadId(opts.title, opts.steamAppId);
    if (!id) return [];
    const since = new Date(this.now() - (opts.days ?? 365) * 86_400_000).toISOString();
    const q = new URLSearchParams({ key: this.opts.itadKey!, id, country: opts.region, since });
    const res = await this.http.request(`${ITAD}/games/history/v2?${q}`, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`IsThereAnyDeal answered ${res.status}.`);
    const list = (await res.json()) as { timestamp?: string; shop?: { name?: string }; deal?: { price?: Money; regular?: Money; cut?: number } | null }[];
    const out = new Set(opts.excludedStores.map(norm));
    const points: HistoryPoint[] = [];
    for (const h of Array.isArray(list) ? list : []) {
      const name = h.shop?.name;
      const at = h.timestamp ? new Date(h.timestamp) : null;
      if (!name || !at || Number.isNaN(at.getTime()) || out.has(norm(name)) || !h.deal || !Number.isInteger(h.deal.price?.amountInt)) continue;
      points.push({
        store: name,
        priceMinor: h.deal.price!.amountInt,
        regularMinor: Number.isInteger(h.deal.regular?.amountInt) ? h.deal.regular!.amountInt : null,
        cutPct: typeof h.deal.cut === "number" ? Math.round(h.deal.cut) : null,
        currency: h.deal.price!.currency,
        at,
      });
    }
    return points;
  }

  /**
   * GG.deals' lowest current official-store and key-shop price for a Steam app, in the region's currency.
   * The key goes in the query string, so errors here never include the URL. Null when GG.deals doesn't know the app.
   */
  async ggDealsQuote(appId: number, region: string): Promise<{ currency: string | null; entries: StoreEntry[] } | null> {
    if (!this.opts.ggDealsKey) return null;
    const q = new URLSearchParams({ key: this.opts.ggDealsKey, ids: String(appId), region: region.toLowerCase() });
    const res = await this.http.request(`${GGDEALS}/v1/prices/by-steam-app-id/?${q}`, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`GG.deals answered ${res.status}.`);
    const body = (await res.json()) as {
      success?: boolean;
      data?: Record<string, { url?: string; prices?: { currentRetail?: string | number | null; currentKeyshops?: string | number | null; currency?: string } | null } | null>;
    };
    if (body.success === false) throw new Error("GG.deals refused the request.");
    const game = body.data?.[String(appId)];
    const p = game?.prices;
    if (!p) return null;
    const url = typeof game?.url === "string" ? game.url : null;
    const entries: StoreEntry[] = [];
    const retail = minor(p.currentRetail);
    const keys = minor(p.currentKeyshops);
    if (retail != null) entries.push({ store: GG_RETAIL_STORE, kind: "retail", priceMinor: retail, regularMinor: null, cutPct: null, url, source: "ggdeals" });
    if (keys != null) entries.push({ store: KEYSHOPS_STORE, kind: "keyshop", priceMinor: keys, regularMinor: null, cutPct: null, url, source: "ggdeals" });
    return { currency: typeof p.currency === "string" && p.currency ? p.currency.toUpperCase() : null, entries };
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
      stores: [
        { store: "Steam", kind: "retail", priceMinor: po.final, regularMinor: po.initial, cutPct: po.discount_percent, url: `https://store.steampowered.com/app/${appId}`, source: "steam" },
      ],
    };
  }

  /** Store names for the exclude picker: ITAD's shop list for the region plus every store seen in a price check. Empty without a key. */
  async stores(region: string): Promise<string[]> {
    const keyshops = this.opts.ggDealsKey ? [KEYSHOPS_STORE] : [];
    if (!this.opts.itadKey) return keyshops;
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
    return [...new Set([...(names ?? []), ...this.seen, ...keyshops])].sort((a, b) => a.localeCompare(b));
  }
}
