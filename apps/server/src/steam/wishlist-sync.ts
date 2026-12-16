/**
 * Steam wishlist → the Wishlist tab.
 *
 * Reads IWishlistService/GetWishlist. Each appid the tracker doesn't know (by Steam app, or by exact title for a game
 * without one; deleted games count as known) and you haven't ignored is, depending on Settings → Steam → wishlist:
 *  - auto: added as a backlog game that isn't owned yet (source steam_wishlist), titled from the Steam store;
 *  - ask: kept as a suggestion in steam_wishlist_items (state pending) until you add or ignore it.
 * Every app id that was added or ignored is remembered in steam_wishlist_items, so it never comes back, even if the
 * game is deleted or the add is undone. Games are never removed because they left the Steam wishlist.
 */
import { and, asc, eq, inArray, notInArray } from "drizzle-orm";
import { titleKey, todayIn } from "@gt/core";
import { record, type Mutation, type UndoOp } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { games, steamWishlistItems as items } from "../db/schema.ts";
import { HttpClient, RateLimitedError, type FetchLike } from "../enrich/sources.ts";
import { SteamError, SteamUnavailableError } from "../import/steam.ts";
import { ConflictError } from "../services/errors.ts";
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
  /** New games parked for your review (ask mode). */
  suggested: number;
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

export type WishlistMode = "ask" | "auto";

export interface PendingWishlistGame {
  appId: number;
  title: string;
  type: "Game" | "DLC";
  addedOn: string | null;
}

type ItemRow = typeof items.$inferSelect;

/** Create the games for these Steam wishlist entries and remember them as added. One undoable activity. */
async function addGames(db: Db, list: PendingWishlistGame[], today: string, source: string): Promise<{ added: number; activityId: number | null }> {
  if (list.length === 0) return { added: 0, activityId: null };
  return db.transaction(async (tx) => {
    const undo: UndoOp[] = [];
    for (const g of list) {
      const created = await insertGame(tx, { title: g.title, type: g.type, owned: false, status: "backlog", origin: "backlog", addedOn: g.addedOn ?? today });
      await tx.update(games).set({ steamAppId: g.appId, source: "steam_wishlist" }).where(eq(games.id, created.row.id));
      undo.push(...created.undo);
      // Not part of the undo: undoing the add must not make Steam sync add the game again.
      await tx
        .insert(items)
        .values({ appId: g.appId, title: g.title, type: g.type, addedOn: g.addedOn, state: "added", resolvedAt: new Date() })
        .onConflictDoUpdate({ target: items.appId, set: { state: "added", resolvedAt: new Date() } });
    }
    const activityId = await record(tx, {
      action: "steam.wishlist",
      summary: list.length === 1 ? `Added ${list[0]!.title} from your Steam wishlist` : `Added ${list.length} games from your Steam wishlist`,
      undo,
      source,
    });
    return { added: list.length, activityId };
  });
}

/** App ids the tracker already has (deleted games included) and titles of games without an app id. */
async function knownApps(db: Db) {
  const known = await db.select({ appId: games.steamAppId, key: games.titleKey }).from(games);
  return { apps: new Set(known.filter((k) => k.appId != null).map((k) => k.appId!)), untaggedKeys: new Set(known.filter((k) => k.appId == null).map((k) => k.key)) };
}

export async function syncWishlist(
  db: Db,
  client: WishlistClient,
  steamId: string,
  opts: { timeZone: string; now: Date; source?: string; mode?: WishlistMode },
): Promise<WishlistRunResult> {
  const mode = opts.mode ?? "auto";
  const entries = await client.read(steamId);
  const today = todayIn(opts.timeZone, opts.now);
  const { apps, untaggedKeys } = await knownApps(db);
  const seen = new Map((await db.select().from(items)).map((r) => [r.appId, r]));

  // Suggestions for games that left the Steam wishlist, or that you added yourself in the meantime, are dropped.
  const onList = entries.map((e) => e.appId);
  await db.delete(items).where(and(eq(items.state, "pending"), notInArray(items.appId, onList)));
  const stale = [...seen.values()].filter((r) => r.state === "pending" && apps.has(r.appId)).map((r) => r.appId);
  if (stale.length) await db.delete(items).where(inArray(items.appId, stale));

  const fresh: PendingWishlistGame[] = [];
  let looked = 0;
  for (const entry of entries) {
    if (apps.has(entry.appId)) continue;
    const prev = seen.get(entry.appId);
    if (prev && (prev.state === "ignored" || prev.state === "added")) continue;
    if (prev) {
      fresh.push({ appId: prev.appId, title: prev.title, type: prev.type as "Game" | "DLC", addedOn: prev.addedOn });
      continue;
    }
    if (looked >= MAX_NEW_PER_RUN) break;
    looked++;
    const info = await client.info(entry.appId, opts.now.getTime());
    if (!info) continue;
    if (untaggedKeys.has(titleKey(info.name))) continue;
    fresh.push({ appId: entry.appId, title: info.name, type: info.type, addedOn: entry.addedOn });
  }
  if (fresh.length === 0) return { added: 0, suggested: 0, activityId: null };

  if (mode === "auto") {
    const r = await addGames(db, fresh, today, opts.source ?? "system");
    return { ...r, suggested: 0 };
  }
  let suggested = 0;
  for (const g of fresh) {
    if (seen.has(g.appId)) continue;
    await db.insert(items).values({ appId: g.appId, title: g.title, type: g.type, addedOn: g.addedOn, state: "pending" }).onConflictDoNothing();
    suggested++;
  }
  return { added: 0, suggested, activityId: null };
}

/** Steam wishlist games waiting for you (ask mode), by title. */
export async function listPendingWishlist(db: Db): Promise<PendingWishlistGame[]> {
  const rows: ItemRow[] = await db.select().from(items).where(eq(items.state, "pending")).orderBy(asc(items.title));
  const { apps } = await knownApps(db);
  return rows.filter((r) => !apps.has(r.appId)).map((r) => ({ appId: r.appId, title: r.title, type: r.type as "Game" | "DLC", addedOn: r.addedOn }));
}

/** Add the chosen suggestions to the wishlist (one undoable change). */
export async function addPendingWishlist(db: Db, appIds: number[], today: string, source: string): Promise<Mutation<{ added: number }>> {
  const ids = [...new Set(appIds)];
  const pending = (await listPendingWishlist(db)).filter((g) => ids.includes(g.appId));
  if (pending.length === 0) throw new ConflictError("Those games aren't waiting on your Steam wishlist any more.");
  const r = await addGames(db, pending, today, source);
  return { result: { added: r.added }, activityId: r.activityId! };
}

/** Never suggest or add these again. */
export async function ignorePendingWishlist(db: Db, appIds: number[]): Promise<{ ignored: number }> {
  const ids = [...new Set(appIds)];
  if (ids.length === 0) return { ignored: 0 };
  const rows = await db
    .update(items)
    .set({ state: "ignored", resolvedAt: new Date() })
    .where(and(inArray(items.appId, ids), eq(items.state, "pending")))
    .returning({ appId: items.appId });
  return { ignored: rows.length };
}
