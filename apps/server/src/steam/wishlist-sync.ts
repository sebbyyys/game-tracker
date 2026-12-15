/**
 * Steam wishlist → the Wishlist tab.
 *
 * Reads IWishlistService/GetWishlist. Each appid the tracker doesn't know (by Steam app, or by exact title for a game
 * without one; deleted games count as known) is added as a backlog game that isn't owned yet, titled from the Steam
 * store. Games are never removed or changed because they left the Steam wishlist. One undoable activity per run.
 */
import { eq } from "drizzle-orm";
import { titleKey, todayIn } from "@gt/core";
import { record, type UndoOp } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { games } from "../db/schema.ts";
import { HttpClient, RateLimitedError, type FetchLike } from "../enrich/sources.ts";
import { SteamError, SteamUnavailableError } from "../import/steam.ts";
import { insertGame } from "../services/games.ts";

export const PRIVATE_WISHLIST = "Your Steam wishlist is private";
/** At most this many new games per run (each needs a store lookup); the rest follow on the next run. */
const MAX_NEW_PER_RUN = 60;
const RETRY_MISSING_MS = 24 * 3600_000;

export interface WishlistEntry {
  appId: number;
  /** yyyy-mm-dd, when Steam says when it was added. */
  addedOn: string | null;
}

export interface WishlistRunResult {
  added: number;
  activityId: number | null;
}

interface StoreInfo {
  name: string;
  type: "Game" | "DLC";
}

export class WishlistClient {
  private http: HttpClient;
  /** Store lookups that came back empty (delisted, region-locked): retried after a day. */
  private missing = new Map<number, number>();
  private names = new Map<number, StoreInfo>();
  private logged = false;

  private cfg: { apiKey: string; fetch?: FetchLike; gaps?: Record<string, number>; timeZone: string; log?: (m: string) => void };

  constructor(cfg: { apiKey: string; fetch?: FetchLike; gaps?: Record<string, number>; timeZone: string; log?: (m: string) => void }) {
    this.cfg = cfg;
    this.http = new HttpClient(cfg.fetch, cfg.gaps ?? { "api.steampowered.com": 1000, "store.steampowered.com": 1500 });
  }

  /** The wishlist's app ids. The response shape isn't documented, so it is read defensively. */
  async read(steamId: string): Promise<WishlistEntry[]> {
    const q = new URLSearchParams({ steamid: steamId, key: this.cfg.apiKey, format: "json" });
    let res: Response;
    try {
      res = await this.http.get(`https://api.steampowered.com/IWishlistService/GetWishlist/v1/?${q}`, "application/json");
    } catch (e) {
      if (e instanceof RateLimitedError) throw new SteamUnavailableError("Steam is busy right now. Try again later.");
      throw e;
    }
    if (res.status === 403) throw new SteamError(PRIVATE_WISHLIST);
    if (res.status === 401) throw new SteamError("Steam rejected the API key. Check STEAM_API_KEY in the server's .env.");
    if (res.status >= 500) throw new SteamUnavailableError(`Steam answered ${res.status}. Try again later.`);
    if (!res.ok) throw new SteamError(`Steam answered ${res.status} for the wishlist.`);
    const body = (await res.json().catch(() => null)) as { response?: Record<string, unknown> } | null;
    const resp = body?.response;
    if (!this.logged && process.env.NODE_ENV !== "production") {
      this.logged = true;
      this.cfg.log?.(`Steam wishlist response keys: ${resp ? Object.keys(resp).join(", ") || "(none)" : "(no response)"}`);
    }
    const items = Array.isArray(resp?.items) ? (resp.items as unknown[]) : Array.isArray(resp?.wishlist) ? (resp.wishlist as unknown[]) : [];
    const out: WishlistEntry[] = [];
    const seen = new Set<number>();
    for (const it of items) {
      const o = it as { appid?: unknown; date_added?: unknown };
      const id = Number(typeof it === "number" ? it : o?.appid);
      if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
      seen.add(id);
      const t = Number(o?.date_added);
      out.push({ appId: id, addedOn: Number.isFinite(t) && t > 0 ? todayIn(this.cfg.timeZone, new Date(t * 1000)) : null });
    }
    if (out.length === 0) throw new SteamError(PRIVATE_WISHLIST);
    return out;
  }

  /** Name and type from the Steam store; null when the store has nothing usable (not a game or DLC, or unavailable). */
  async info(appId: number, now: number): Promise<StoreInfo | null> {
    const hit = this.names.get(appId);
    if (hit) return hit;
    const missedAt = this.missing.get(appId);
    if (missedAt !== undefined && now - missedAt < RETRY_MISSING_MS) return null;
    let info: StoreInfo | null = null;
    try {
      const res = await this.http.get(`https://store.steampowered.com/api/appdetails?appids=${appId}&filters=basic`, "application/json");
      if (res.status >= 500) throw new SteamUnavailableError(`The Steam store answered ${res.status}. Try again later.`);
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as Record<string, { success?: boolean; data?: { name?: string; type?: string } }>;
        const d = body[String(appId)];
        const type = d?.data?.type;
        if (d?.success && d.data?.name?.trim() && (type === undefined || type === "game" || type === "dlc")) {
          info = { name: d.data.name.trim(), type: type === "dlc" ? "DLC" : "Game" };
        }
      }
    } catch (e) {
      if (e instanceof RateLimitedError) throw new SteamUnavailableError("The Steam store is busy right now. Try again later.");
      throw e;
    }
    if (info) this.names.set(appId, info);
    else this.missing.set(appId, now);
    return info;
  }
}

export async function syncWishlist(
  db: Db,
  client: WishlistClient,
  steamId: string,
  opts: { timeZone: string; now: Date; source?: string },
): Promise<WishlistRunResult> {
  const entries = await client.read(steamId);
  const today = todayIn(opts.timeZone, opts.now);
  const known = await db.select({ appId: games.steamAppId, key: games.titleKey }).from(games);
  const apps = new Set(known.filter((k) => k.appId != null).map((k) => k.appId!));
  const untaggedKeys = new Set(known.filter((k) => k.appId == null).map((k) => k.key));

  const fresh: { entry: WishlistEntry; info: StoreInfo }[] = [];
  for (const entry of entries) {
    if (apps.has(entry.appId)) continue;
    if (fresh.length >= MAX_NEW_PER_RUN) break;
    const info = await client.info(entry.appId, opts.now.getTime());
    if (!info) continue;
    if (untaggedKeys.has(titleKey(info.name))) continue;
    fresh.push({ entry, info });
  }
  if (fresh.length === 0) return { added: 0, activityId: null };

  return db.transaction(async (tx) => {
    const undo: UndoOp[] = [];
    let added = 0;
    for (const { entry, info } of fresh) {
      const created = await insertGame(tx, { title: info.name, type: info.type, owned: false, status: "backlog", origin: "backlog", addedOn: entry.addedOn ?? today });
      await tx.update(games).set({ steamAppId: entry.appId }).where(eq(games.id, created.row.id));
      undo.push(...created.undo);
      added++;
    }
    const activityId = await record(tx, {
      action: "steam.wishlist",
      summary: `Steam wishlist: added ${added} ${added === 1 ? "game" : "games"}`,
      undo,
      source: opts.source ?? "system",
    });
    return { added, activityId };
  });
}
