import type { Db } from "../db/client.ts";
import { CoverCache } from "./covers.ts";
import type { FetchLike } from "./http.ts";
import type { Notifier } from "../notify/notifier.ts";
import { IgdbClient, type IgdbKeys } from "./igdb.ts";
import { PriceSources } from "./prices.ts";
import { PriceRefresher } from "./refresher.ts";

/** Everything the wishlist routes need. Built in main.ts (or per test with a mocked fetch). */
export interface Wishlist {
  /** False when ENRICH=off: nothing is fetched from outside. */
  enabled: boolean;
  igdb: IgdbClient | null;
  prices: PriceSources;
  refresher: PriceRefresher;
  covers: CoverCache;
}

export interface WishlistOptions {
  db: Db;
  dataDir: string;
  enabled: boolean;
  igdbKeys?: IgdbKeys | null;
  itadKey?: string | null;
  ggDealsKey?: string | null;
  fetch?: FetchLike;
  gaps?: Record<string, number>;
  /** Price-drop alerts after each price check. */
  notifier?: Notifier;
  log?: (msg: string) => void;
  gapMs?: number;
}

export function createWishlist(o: WishlistOptions): Wishlist {
  const prices = new PriceSources({ itadKey: o.enabled ? o.itadKey : null, ggDealsKey: o.enabled ? o.ggDealsKey : null, fetch: o.fetch, gaps: o.gaps });
  return {
    enabled: o.enabled,
    igdb: o.enabled && o.igdbKeys ? new IgdbClient(o.igdbKeys, { fetch: o.fetch, gaps: o.gaps }) : null,
    prices,
    refresher: new PriceRefresher({ db: o.db, sources: prices, notifier: o.notifier, log: o.log, gapMs: o.gapMs }),
    covers: new CoverCache(o.dataDir, o.enabled, o.fetch, o.gaps),
  };
}

/** The IGDB / ITAD keys from the parsed env (set by IGDB_CLIENT_ID, IGDB_CLIENT_SECRET, ITAD_API_KEY, GGDEALS_API_KEY). */
export function keysFromEnv(env: object): { igdbKeys: IgdbKeys | null; itadKey: string | null; ggDealsKey: string | null } {
  const e = env as Record<string, unknown>;
  const s = (k: string) => (typeof e[k] === "string" && (e[k] as string).trim() ? (e[k] as string).trim() : null);
  const id = s("IGDB_CLIENT_ID");
  const secret = s("IGDB_CLIENT_SECRET");
  return { igdbKeys: id && secret ? { clientId: id, clientSecret: secret } : null, itadKey: s("ITAD_API_KEY"), ggDealsKey: s("GGDEALS_API_KEY") };
}
