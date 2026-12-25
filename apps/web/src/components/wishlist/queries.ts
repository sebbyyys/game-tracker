import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type Mutation } from "../../lib/api.ts";
import { queryClient, useSettings } from "../../lib/queries.ts";
import type { Game } from "../../lib/types.ts";
import { toast } from "../../lib/undo.ts";
import { formatMinor } from "./price.ts";
import type { ArtPrefs } from "@gt/core";
import type { ArtKind } from "../../lib/art.ts";

/** One store's latest offer (GET /api/wishlist price.stores). Key shops never count toward the best price. */
export interface StoreOffer {
  store: string;
  kind: "retail" | "keyshop";
  priceMinor: number;
  regularMinor: number | null;
  cutPct: number | null;
  url: string | null;
  source: "itad" | "ggdeals" | "steam";
}

/** GET /api/wishlist: a backlog game with owned = false, plus its price. */
export interface WishlistPrice {
  currentMinor: number | null;
  regularMinor: number | null;
  lowestMinor: number | null;
  cutPct: number | null;
  currency: string;
  store: string | null;
  url: string | null;
  source: "steam" | "itad" | null;
  checkedAt: string | null;
  overrideMinor: number | null;
  overrideNote: string | null;
  effectiveMinor: number | null;
  stores: StoreOffer[];
}

export interface WishlistItem {
  id: number;
  title: string;
  year: number | null;
  /** Exact release date (yyyy-mm-dd) when a source knows it. */
  releaseDate?: string | null;
  /** Steam's text when there is no exact day ("Q2 2027", "To be announced"). */
  releaseNote?: string | null;
  /** Steam lists it as Early Access (null: not checked). */
  earlyAccess?: boolean | null;
  platform: string | null;
  priority: "High" | "Medium" | "Low" | null;
  addedOn: string | null;
  hltbMainMin: number | null;
  igdbId: number | null;
  steamAppId: number | null;
  artStatus: "pending" | "found" | "not_found" | "skipped" | "error" | null;
  artVersion: number;
  artKinds: ArtKind[];
  artPrefs?: ArtPrefs | null;
  price: WishlistPrice;
  /** Alert below this price, in minor units (null = no alert). */
  priceTargetMinor?: number | null;
  /** Added by Steam wishlist sync. */
  fromSteam?: boolean;
}

/** GET /api/wishlist/search */
export interface SearchResult {
  /** Null only in the public demo, whose bundled games have none. */
  igdbId: number | null;
  title: string;
  year: number | null;
  platforms: string[];
  genres: string[];
  coverImageId: string | null;
  alreadyInTracker: { gameId: number; status: "backlog" | "playing" | "completed"; owned: boolean } | null;
}

/** Under "data", so every write refreshes it with the rest. */
export const wishlistKey = ["data", "wishlist"] as const;

export const wishlistOptions = () => ({
  queryKey: wishlistKey,
  queryFn: () => api<{ items: WishlistItem[] }>("/api/wishlist").then((r) => r.items),
});

export const prefetchWishlist = (qc: QueryClient = queryClient) => void qc.prefetchQuery(wishlistOptions());

export const useWishlist = () => useQuery(wishlistOptions());
/** Which wishlist sources the server has set up (from its config; no outside calls). */
export interface WishlistStatus {
  search: boolean;
  prices: "itad" | "steam" | "off";
  /** GG.deals key-shop prices are set up (GGDEALS_API_KEY). */
  keyshops: boolean;
}

/** GET /api/games/{id}/price-history */
export interface PriceHistoryData {
  currency: string;
  series: { store: string; kind: "retail" | "keyshop"; points: { at: string; priceMinor: number }[] }[];
}
/** Under "data", so a price check (which invalidates the wishlist) refreshes the graph too. */
export const usePriceHistory = (id: number, days = 365) =>
  useQuery({ queryKey: ["data", "price-history", id, days], queryFn: () => api<PriceHistoryData>(`/api/games/${id}/price-history`, { query: { days } }), staleTime: 60_000 });

/** The stores shown side by side (settings.prices.shownStores; up to 3). */
const NO_STORES: string[] = [];
export const useShownStores = (): string[] => useSettings().data?.prices.shownStores ?? NO_STORES;
export const useWishlistStatus = () => useQuery({ queryKey: ["wishlist-status"], queryFn: () => api<WishlistStatus>("/api/wishlist/status"), staleTime: 5 * 60_000, retry: false });
/** One wishlist game, for the drawer. Undefined while loading and for games that aren't on the wishlist. */
export const useWishlistItem = (id: number) => useQuery({ ...wishlistOptions(), select: (items) => items.find((i) => i.id === id) });

/** Store names for the exclude list. Not under "data": it comes from IsThereAnyDeal, so edits elsewhere shouldn't refetch it. */
export const useStores = (region: string) =>
  useQuery({
    queryKey: ["prices", "stores", region],
    queryFn: () => api<{ stores: string[] }>("/api/prices/stores").then((r) => r.stores),
    staleTime: 10 * 60_000,
    retry: false,
  });

/** What IGDB search says. 503 means search isn't set up (or ENRICH=off); 502 means IGDB couldn't be reached. */
export const searchOptions = (q: string) => ({
  queryKey: ["wishlist-search", q.toLowerCase()] as const,
  queryFn: ({ signal }: { signal?: AbortSignal }) => api<{ results: SearchResult[] }>("/api/wishlist/search", { query: { q }, signal }).then((r) => r.results),
  retry: false,
  staleTime: 60_000,
});

/** The add request came back 409: the game is already in the tracker. */
export class DuplicateGameError extends Error {
  readonly gameId: number;
  constructor(message: string, gameId: number) {
    super(message);
    this.name = "DuplicateGameError";
    this.gameId = gameId;
  }
}

export type WishlistAddBody = { igdbId: number } | { title: string; year?: number | null; platform?: string | null };

/** POST /api/wishlist. A 409 carries `error.details.gameId`, which becomes a DuplicateGameError. */
export async function wishlistAdd(body: WishlistAddBody): Promise<Mutation<Game>> {
  try {
    return await api<Mutation<Game>>("/api/wishlist", { method: "POST", json: body });
  } catch (e) {
    if (e instanceof ApiError && e.status === 409 && typeof e.details?.gameId === "number") throw new DuplicateGameError(e.message, e.details.gameId);
    throw e;
  }
}

export const setOverride = (id: number, overrideMinor: number | null, overrideNote?: string | null) =>
  api<Mutation<WishlistPrice>>(`/api/games/${id}/price`, { method: "PATCH", json: { overrideMinor, ...(overrideNote !== undefined ? { overrideNote } : null) } });

/** Set or clear the price alert target. Undoable like other game edits. */
export const setTarget = (id: number, priceTargetMinor: number | null) =>
  api<Mutation<Game>>(`/api/games/${id}`, { method: "PATCH", json: { priceTargetMinor } });

/** Is the best price at or below the alert target? */
export const atTarget = (item: { price: Pick<WishlistPrice, "effectiveMinor">; priceTargetMinor?: number | null }) =>
  item.priceTargetMinor != null && item.price.effectiveMinor != null && item.price.effectiveMinor <= item.priceTargetMinor;

/** Check one game's price now (not an undoable change, so no activity id). */
export function useCheckPrice() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<ReadonlySet<number>>(new Set());
  const check = useCallback(
    async (item: { id: number; title: string }) => {
      setBusy((s) => new Set(s).add(item.id));
      try {
        const p = await api<WishlistPrice>(`/api/games/${item.id}/price/refresh`, { method: "POST" });
        await qc.invalidateQueries({ queryKey: wishlistKey });
        toast(p.effectiveMinor == null ? `Checked ${item.title}: no price found.` : `${item.title} is ${formatMinor(p.effectiveMinor, p.currency)}${p.store ? ` at ${p.store}` : ""}.`);
      } catch (e) {
        toast((e as Error).message, { tone: "error" });
      } finally {
        setBusy((s) => {
          const n = new Set(s);
          n.delete(item.id);
          return n;
        });
      }
    },
    [qc],
  );
  return { check, busy };
}

/** Check every wishlist price: the server queues them and works through them a couple of seconds apart, so refetch while it does. */
export function useCheckAll() {
  const qc = useQueryClient();
  const [checking, setChecking] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  useEffect(() => () => clearInterval(timer.current), []);
  const start = useCallback(async () => {
    try {
      const { queued } = await api<{ queued: number }>("/api/wishlist/prices/refresh", { method: "POST" });
      if (queued === 0) {
        toast("There are no games to check yet.");
        return;
      }
      toast(`Checking ${queued} ${queued === 1 ? "price" : "prices"}…`);
      setChecking(queued);
      clearInterval(timer.current);
      const until = Date.now() + Math.min(90_000, 3_000 + queued * 2_500);
      timer.current = setInterval(() => {
        void qc.invalidateQueries({ queryKey: wishlistKey });
        if (Date.now() > until) {
          clearInterval(timer.current);
          setChecking(0);
        }
      }, 4_000);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  }, [qc]);
  return { start, checking };
}
