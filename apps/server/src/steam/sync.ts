/**
 * Keeps the tracker current from Steam: play time (hourly, first run ~3 minutes after start) and the wishlist (when 3 hours have passed since its last run).
 * Play time can also be synced for one game. Both ways read Steam and write inside one queue, so they never overlap.
 * After a gaming PC reports that games closed, a sync follows soon (soon.ts).
 * Needs STEAM_API_KEY, STEAM_ID and ENRICH on; main.ts only creates it then. Keys never appear in status or errors.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { completions, games } from "../db/schema.ts";
import type { FetchLike } from "../enrich/sources.ts";
import { SteamApi, SteamError, SteamUnavailableError, type OwnedGame } from "../import/steam.ts";
import { getSettings } from "../services/settings.ts";
import { syncPlaytime } from "./playtime-sync.ts";
import { SoonReads, type Asked } from "./soon.ts";
import { noteUntracked, untrackedTotals } from "./untracked.ts";
import { syncWishlist, WishlistClient } from "./wishlist-sync.ts";

export const SYNC_INTERVAL_MS = 3600_000;
/** The wishlist is read at most this often by the timer (a manual run always reads it). */
export const WISHLIST_INTERVAL_MS = 3 * 3600_000;
const FIRST_RUN_DELAY_MS = 3 * 60_000;

/** What a one-game play time sync did. */
export interface GamePlaytime {
  state: "added" | "started" | "suggested" | "finished" | "unchanged" | "off" | "other-source" | "not-in-library" | "failed";
  addedMin: number;
  /** Why it failed; never contains the API key. */
  message: string | null;
  activityId: number | null;
  /** Time from before the game was started, added as a change of its own. */
  repairActivityId?: number;
}

export interface SteamSyncStatus {
  configured: boolean;
  playtime: { lastRunAt: string | null; lastError: string | null; addedMin?: number };
  wishlist: { lastRunAt: string | null; lastError: string | null; added: number };
}

export interface SteamSyncConfig {
  apiKey: string;
  steamId: string;
  timeZone: string;
  fetch?: FetchLike;
  gaps?: Record<string, number>;
}

export class SteamSync {
  private api: SteamApi;
  private wishlist: WishlistClient;
  private steamId: string | null = null;
  private running: Promise<SteamSyncStatus> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private state: SteamSyncStatus = { configured: true, playtime: { lastRunAt: null, lastError: null }, wishlist: { lastRunAt: null, lastError: null, added: 0 } };
  private timers: { first?: NodeJS.Timeout; every?: NodeJS.Timeout } = {};
  private soonReads = new SoonReads((apps) => this.gainFor(apps));
  /** Each app's total in the last full sync's read; soon() looks here for something new. */
  private seen: Map<number, number> | null = null;

  private db: Db;
  private cfg: SteamSyncConfig;
  private opts: { now?: () => Date; log?: (m: string) => void; onAdded?: () => void };

  constructor(db: Db, cfg: SteamSyncConfig, opts: { now?: () => Date; log?: (m: string) => void; onAdded?: () => void } = {}) {
    this.db = db;
    this.cfg = cfg;
    this.opts = opts;
    const gaps = cfg.gaps ?? { "api.steampowered.com": 1000, "store.steampowered.com": 1500 };
    this.api = new SteamApi({ ...cfg, gaps });
    this.wishlist = new WishlistClient({ apiKey: cfg.apiKey, fetch: cfg.fetch, gaps, timeZone: cfg.timeZone, log: opts.log });
  }

  private now() {
    return (this.opts.now ?? (() => new Date()))();
  }

  /** Error text that is safe to store and show: never contains the API key. */
  private safe(e: unknown): string {
    const msg = e instanceof SteamError ? e.message : `Steam sync failed: ${(e as Error).message}`;
    return msg.split(this.cfg.apiKey).join("***");
  }

  /**
   * One read of Steam play time and its write at a time. A run that read earlier and wrote later would lower the cached
   * minutes, and the next run would count that time a second time.
   */
  private inTurn<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job);
    this.queue = next.catch(() => {});
    return next;
  }

  /** Noted before a run waits its turn: a completion newer than this was made while the run was on its way. */
  private async lastCompletionId(): Promise<number> {
    const [last] = await this.db.select({ id: sql<number>`coalesce(max(${completions.id}), 0)::int` }).from(completions);
    return last!.id;
  }

  private async readOwned() {
    const steamId = (this.steamId ??= await this.api.resolveSteamId(this.cfg.steamId));
    return this.api.ownedGames(steamId, this.cfg.timeZone);
  }

  /** Games that aren't tracked are a side job: the sync has already been saved, so a failure here is only logged. */
  private async noteOthers(owned: OwnedGame[], now: Date) {
    try {
      await noteUntracked(this.db, owned, { now, timeZone: this.cfg.timeZone });
    } catch (e) {
      // The database's own words, not the failed query with everything that was being written.
      this.opts.log?.(`Couldn't note play on games that aren't tracked. ${this.safe((e as Error).cause ?? e)}`);
    }
  }

  /** Play time for one game now. Waits for a sync that is running, and later syncs wait for this one. */
  async syncGame(gameId: number, source = "system"): Promise<GamePlaytime> {
    const completionsBefore = await this.lastCompletionId();
    return this.inTurn(async () => {
      try {
        const owned = await this.readOwned();
        const at = this.now();
        const r = await syncPlaytime(this.db, owned, { timeZone: this.cfg.timeZone, now: at, source, only: { gameId }, completionsBefore });
        await this.noteOthers(owned, at);
        const [repair] = r.repairActivityIds;
        const state = !r.games ? "not-in-library" : (r.note ?? (r.started ? "started" : r.sessions || repair ? "added" : r.suggested ? "suggested" : "unchanged"));
        return { state, addedMin: r.addedMin, message: null, activityId: r.activityId, ...(repair ? { repairActivityId: repair } : {}) };
      } catch (e) {
        return { state: "failed" as const, addedMin: 0, message: this.safe(e), activityId: null };
      }
    });
  }

  async status(): Promise<SteamSyncStatus> {
    if (!this.state.playtime.lastRunAt) {
      const [r] = await this.db.select({ at: sql<Date | null>`max(${games.steamPlaytimeSyncedAt})` }).from(games);
      if (r?.at) return { ...this.state, playtime: { ...this.state.playtime, lastRunAt: new Date(r.at).toISOString() } };
    }
    return structuredClone(this.state);
  }

  /** Run play time and wishlist now. A run already in progress is joined, not repeated. */
  run(source = "system", opts: { throttleWishlist?: boolean } = {}): Promise<SteamSyncStatus> {
    this.running ??= this.runOnce(source, opts.throttleWishlist ?? false).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async runOnce(source: string, throttleWishlist: boolean): Promise<SteamSyncStatus> {
    const now = this.now();
    const completionsBefore = await this.lastCompletionId();
    await this.inTurn(async () => {
      const at = this.now();
      try {
        const owned = await this.readOwned();
        this.seen = new Map(owned.map((o) => [o.appId, o.playtimeMin]));
        const { addedMin } = await syncPlaytime(this.db, owned, { timeZone: this.cfg.timeZone, now: at, source, completionsBefore });
        await this.noteOthers(owned, at);
        this.state.playtime = { lastRunAt: at.toISOString(), lastError: null, addedMin };
      } catch (e) {
        this.state.playtime = { lastRunAt: this.state.playtime.lastRunAt, lastError: this.safe(e) };
      }
    });
    // The wishlist needs the Steam id too; without one (it could not be looked up) there is nothing to read.
    const steamId = this.steamId;

    let wishlistMode: "ask" | "auto" | "off" = "ask";
    try {
      wishlistMode = (await getSettings(this.db)).steam.wishlistSync;
    } catch {
      /* default: ask, which changes nothing without you */
    }
    const last = this.state.wishlist.lastRunAt ? Date.parse(this.state.wishlist.lastRunAt) : null;
    const wishlistDue = !throttleWishlist || last == null || now.getTime() - last >= WISHLIST_INTERVAL_MS - 60_000;
    if (steamId && wishlistMode !== "off" && wishlistDue) {
      try {
        const r = await syncWishlist(this.db, this.wishlist, steamId, { timeZone: this.cfg.timeZone, now, source, mode: wishlistMode });
        this.state.wishlist = { lastRunAt: now.toISOString(), lastError: null, added: r.added };
        if (r.added) this.opts.onAdded?.();
      } catch (e) {
        this.state.wishlist = { ...this.state.wishlist, lastRunAt: this.state.wishlist.lastRunAt, lastError: this.safe(e), added: 0 };
        if (e instanceof SteamUnavailableError) this.opts.log?.("Steam wishlist sync: Steam is busy; it will retry on the next run.");
      }
    }
    const s = this.state;
    if (s.playtime.lastError || s.wishlist.lastError) {
      this.opts.log?.(`Steam sync: ${[s.playtime.lastError && `play time: ${s.playtime.lastError}`, s.wishlist.lastError && `wishlist: ${s.wishlist.lastError}`].filter(Boolean).join("; ")}`);
    }
    return structuredClone(this.state);
  }

  /** Games on these Steam apps just closed: sync in a moment, and again a few times if Steam isn't up to date yet. */
  soon(appIds: number[]) {
    this.soonReads.ask(appIds);
  }

  /** One sync for soon(): whether Steam's total for any of these apps is over what was counted before. */
  private async gainFor(apps: Asked): Promise<boolean> {
    const unknown = [...apps].flatMap(([id, total]) => (total === undefined ? [id] : []));
    if (unknown.length) {
      const untracked = await untrackedTotals(this.db);
      const rows = await this.db
        .select({ appId: games.steamAppId, total: games.steamPlaytimeMin })
        .from(games)
        .where(and(inArray(games.steamAppId, unknown), isNull(games.deletedAt)));
      for (const id of unknown) apps.set(id, rows.find((r) => r.appId === id)?.total ?? untracked[String(id)] ?? 0);
    }
    // Stays empty when a sync already running had read Steam before we asked.
    this.seen = null;
    await this.run("system", { throttleWishlist: true });
    const seen = this.seen as Map<number, number> | null;
    return !!seen && [...apps].some(([id, total]) => (seen.get(id) ?? 0) > (total ?? 0));
  }

  /** Never throws out of a timer. */
  start() {
    const tick = () => void this.run("system", { throttleWishlist: true }).catch((e) => this.opts.log?.(`Steam sync failed: ${this.safe(e)}`));
    this.timers.first = setTimeout(() => {
      tick();
      this.timers.every = setInterval(tick, SYNC_INTERVAL_MS);
      this.timers.every.unref();
    }, FIRST_RUN_DELAY_MS);
    this.timers.first.unref();
  }

  stop() {
    clearTimeout(this.timers.first);
    clearInterval(this.timers.every);
    this.soonReads.stop();
  }
}

// One sync per database, shared by main.ts (which starts it) and the routes.
const registry = new WeakMap<Db, SteamSync>();
export const registerSteamSync = (db: Db, sync: SteamSync) => void registry.set(db, sync);
export const steamSyncFor = (db: Db) => registry.get(db);
