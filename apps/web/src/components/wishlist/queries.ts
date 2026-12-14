import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, BASE, type Mutation } from "../../lib/api.ts";
import { queryClient } from "../../lib/queries.ts";
import type { Game } from "../../lib/types.ts";
import { toast } from "../../lib/undo.ts";
import { formatMinor } from "./price.ts";
import type { ArtKind } from "../../lib/art.ts";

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
}

export interface WishlistItem {
  id: number;
  title: string;
  year: number | null;
  platform: string | null;
  priority: "High" | "Medium" | "Low" | null;
  addedOn: string | null;
  hltbMainMin: number | null;
  igdbId: number | null;
  steamAppId: number | null;
  artStatus: "pending" | "found" | "not_found" | "skipped" | "error" | null;
  artVersion: number;
  artKinds: ArtKind[];
  price: WishlistPrice;
}

/** GET /api/wishlist/search */
export interface SearchResult {
  igdbId: number;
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
/** The sidebar badge. The server's /api/counts has no wishlist number yet, so this counts the list itself (small). */
export const useWishlistCount = () => useQuery({ ...wishlistOptions(), select: (items) => items.length }).data;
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

/** POST /api/wishlist. Uses fetch directly because the 409 carries `error.details.gameId`, which the shared client drops. */
export async function wishlistAdd(body: WishlistAddBody): Promise<Mutation<Game>> {
  let res: Response;
  try {
    res = await fetch(new URL(`${BASE}/api/wishlist`, window.location.origin), {
      method: "POST",
      headers: { "x-gt-client": "web", accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError("Can't reach the server. Check that the container is running and you're on the same network.", 0, "network");
  }
  const data = (await res.json().catch(() => null)) as (Mutation<Game> & { error?: { message?: string; code?: string; details?: { gameId?: number } } }) | null;
  if (res.status === 409 && typeof data?.error?.details?.gameId === "number") throw new DuplicateGameError(data.error.message ?? "That game is already in your tracker.", data.error.details.gameId);
  if (!res.ok) throw new ApiError(data?.error?.message ?? `The server answered ${res.status}.`, res.status, data?.error?.code ?? "http");
  return data as Mutation<Game>;
}

export const setOverride = (id: number, overrideMinor: number | null, overrideNote?: string | null) =>
  api<Mutation<WishlistPrice>>(`/api/games/${id}/price`, { method: "PATCH", json: { overrideMinor, ...(overrideNote !== undefined ? { overrideNote } : null) } });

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
