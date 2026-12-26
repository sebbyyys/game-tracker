import { eq } from "drizzle-orm";
import type { FetchLike } from "../src/enrich/sources.ts";
import { games } from "../src/db/schema.ts";
import { SteamSync, registerSteamSync } from "../src/steam/sync.ts";
import { testApp } from "./app-helpers.ts";

export const KEY = "SECRETKEY0123456789";
export const STEAM_ID = "76561190000000001";
export const ts = (iso: string) => Math.floor(Date.parse(`${iso}T12:00:00Z`) / 1000);
export const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Fake {
  requests: string[];
  owned: Record<number, { name: string; min: number; last?: string; lastAt?: string }>;
  /** undefined = GetWishlist answers 403. */
  wishlist?: { appid: number; date_added?: number }[] | "private" | "broken";
  store: Record<number, { name: string; type?: string }>;
  ownedFails?: number;
}

export function fakeSteam(f: Fake): FetchLike {
  return async (url) => {
    f.requests.push(url);
    const u = new URL(url);
    if (f.ownedFails && u.pathname === "/IPlayerService/GetOwnedGames/v1/") return new Response("no", { status: f.ownedFails });
    switch (u.pathname) {
      case "/IPlayerService/GetOwnedGames/v1/":
        return Response.json({
          response: { games: Object.entries(f.owned).map(([id, g]) => ({ appid: Number(id), name: g.name, playtime_forever: g.min, ...(g.lastAt ? { rtime_last_played: Math.floor(Date.parse(g.lastAt) / 1000) } : g.last ? { rtime_last_played: ts(g.last) } : {}) })) },
        });
      case "/IWishlistService/GetWishlist/v1/":
        if (f.wishlist === "private") return new Response("Forbidden", { status: 403 });
        if (f.wishlist === "broken") return Response.json({ response: {} });
        return Response.json({ response: { items: f.wishlist ?? [] } });
      case "/api/appdetails": {
        const id = u.searchParams.get("appids")!;
        const s = f.store[Number(id)];
        return Response.json({ [id]: s ? { success: true, data: { name: s.name, type: s.type ?? "game" } } : { success: false } });
      }
      default:
        return new Response("?", { status: 404 });
    }
  };
}

export async function setupSync(f: Fake, clock: { now: Date } = { now: new Date("2026-12-12T12:00:00Z") }, log?: (m: string) => void, extra: Parameters<typeof testApp>[1] = {}) {
  const t = await testApp({}, extra);
  const sync = new SteamSync(t.db, { apiKey: KEY, steamId: STEAM_ID, timeZone: "Europe/London", fetch: fakeSteam(f), gaps: { "*": 0 } }, { now: () => clock.now, log });
  registerSteamSync(t.db, sync);
  const add = async (json: object, extra: Partial<typeof games.$inferInsert> = {}) => {
    const g = (await body(await t.api("/api/games", { method: "POST", json }))).result;
    if (Object.keys(extra).length) await t.db.update(games).set(extra).where(eq(games.id, g.id));
    return g as { id: number; title: string };
  };
  const row = async (id: number) => (await t.db.select().from(games).where(eq(games.id, id)))[0]!;
  const setMode = (playtimeSync: "ask" | "auto" | "off") => t.api("/api/settings", { method: "PUT", json: { steam: { playtimeSync } } });
  const setWishlist = (wishlistSync: "ask" | "auto" | "off" | boolean) => t.api("/api/settings", { method: "PUT", json: { steam: { wishlistSync } } });
  return { ...t, sync, add, row, setMode, setWishlist, clock };
}
