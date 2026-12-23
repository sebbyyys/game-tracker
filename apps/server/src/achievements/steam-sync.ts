/**
 * Automatic Steam achievement sync.
 *
 * Games with a Steam app id are tracked when their status is playing or completed (`track_achievements` null),
 * or when the per-game switch is on (true). Never for games switched off (false). For each tracked game the full
 * Steam list is added (locked ones included) and unlocks are kept up to date, every few hours.
 *
 * Any Steam-linked game never read before (backlog, newly added or imported) gets its full list within a minute or so.
 *
 * Rules: rows match first by Steam's api name, then by exact name (older hand-entered rows adopt the api name);
 * a manually unlocked row is never locked again; nothing is deleted; each game's change is one undoable activity.
 * Steam being busy (429/5xx) or rejecting the key ends the run; the next run retries.
 */
import { and, eq, isNull, or, inArray, sql } from "drizzle-orm";
import { todayIn } from "@gt/core";
import { record, restoreOp, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { achievements, games } from "../db/schema.ts";
import type { FetchLike } from "../enrich/sources.ts";
import { SteamApi, SteamError, SteamUnavailableError, type FullAchievement } from "../import/steam.ts";
import { ConflictError, NotFoundError } from "../services/errors.ts";
import { suggestCompletion } from "../steam/suggestions.ts";

export const SYNC_INTERVAL_MS = 6 * 3600_000;
const FIRST_RUN_DELAY_MS = 2 * 60_000;
/** How soon a game whose achievements lack icons is read again (Steam may simply have none). */
const ICON_RETRY_MS = 3600_000;

export interface SyncConfig {
  apiKey: string;
  steamId: string;
  timeZone: string;
  fetch?: FetchLike;
  gaps?: Record<string, number>;
}

export interface GameSyncResult {
  gameId: number;
  title: string;
  /** Rows added to the game's list. */
  added: number;
  /** Rows newly marked unlocked. */
  unlocked: number;
  /** How many of those are rare (under 5% of players have them). */
  unlockedRare: number;
  /** Older rows that adopted Steam's name for them, or got rarity or description filled in. */
  updated: number;
  total: number;
  unlockedTotal: number;
  /** Set when Steam has no readable achievements for this game. */
  skipped: string | null;
}

export interface RunResult {
  at: string;
  games: number;
  added: number;
  unlocked: number;
  /** How many of those are rare (under 5% of players have them). */
  unlockedRare: number;
  /** Everything unlocked came from games read for the first time: old history, not something just earned. */
  firstRead: boolean;
  skipped: number;
  /** Why the run stopped early, if it did. */
  stoppedBecause: string | null;
}

export interface SyncStatus {
  configured: boolean;
  /** False when ENRICH=off: no calls to Steam are made. */
  enabled: boolean;
  running: boolean;
  lastRunAt: string | null;
  lastRun: RunResult | null;
  nextRunAt: string | null;
  tracked: number;
}

/** The tracking rule: games with a Steam app that are switched on, or automatic and playing or completed. */
export const trackedWhere = () =>
  and(
    isNull(games.deletedAt),
    sql`${games.steamAppId} is not null`,
    or(eq(games.trackAchievements, true), and(isNull(games.trackAchievements), inArray(games.status, ["playing", "completed"]))),
  );

export async function countTracked(db: Db): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(games).where(trackedWhere());
  return r?.n ?? 0;
}

/** Steam-linked games whose achievements were never read (backlog games, newly added or linked ones), unless switched off. */
export const pendingWhere = () =>
  and(isNull(games.deletedAt), sql`${games.steamAppId} is not null`, isNull(games.achievementsSyncedAt), or(isNull(games.trackAchievements), eq(games.trackAchievements, true)));

const PENDING_POLL_MS = 60_000;
const PENDING_BACKOFF_MS = 15 * 60_000;
const PENDING_BATCH = 20;

const norm = (s: string) => s.trim().toLowerCase();
/** The app's "Rare" mark, as core's `isRare`: known rarity under 5%. */
const isRarePct = (pct: number | null) => pct !== null && pct < 5;

export class AchievementSync {
  private api: SteamApi;
  private steamId: string | null = null;
  private running = false;
  private lastRun: RunResult | null = null;
  private nextRunAt: Date | null = null;
  private timers: { first?: NodeJS.Timeout; every?: NodeJS.Timeout; pending?: NodeJS.Timeout } = {};
  private pendingPausedUntil = 0;

  private db: Db;
  private cfg: SyncConfig;
  private opts: { enabled?: boolean; now?: () => Date; log?: (m: string) => void; minAgeMs?: number };

  constructor(db: Db, cfg: SyncConfig, opts: { enabled?: boolean; now?: () => Date; log?: (m: string) => void; minAgeMs?: number } = {}) {
    this.db = db;
    this.cfg = cfg;
    this.opts = opts;
    this.api = new SteamApi({ ...cfg, gaps: cfg.gaps ?? { "api.steampowered.com": 1000 } });
  }

  private now() {
    return (this.opts.now ?? (() => new Date()))();
  }

  private async steamIdOf(): Promise<string> {
    this.steamId ??= await this.api.resolveSteamId(this.cfg.steamId);
    return this.steamId;
  }

  async status(): Promise<SyncStatus> {
    const [last] = await this.db.select({ at: sql<Date | null>`max(${games.achievementsSyncedAt})` }).from(games);
    const at = last?.at ? new Date(last.at) : null;
    return {
      configured: true,
      enabled: this.opts.enabled ?? true,
      running: this.running,
      lastRunAt: this.lastRun?.at ?? at?.toISOString() ?? null,
      lastRun: this.lastRun,
      nextRunAt: this.nextRunAt?.toISOString() ?? null,
      tracked: await countTracked(this.db),
    };
  }

  // --- one game ----------------------------------------------------------------------------------------------

  /** Sync one game now, whatever its tracking setting. Null activityId when nothing changed. */
  async syncGame(gameId: number, source: ActivitySource = "system"): Promise<{ result: GameSyncResult; activityId: number | null }> {
    const [game] = await this.db.select().from(games).where(and(eq(games.id, gameId), isNull(games.deletedAt)));
    if (!game) throw new NotFoundError("That game doesn't exist.");
    if (game.steamAppId == null) throw new ConflictError("This game isn't linked to a Steam app yet, so there's nothing to sync.");
    const list = await this.api.fullList(await this.steamIdOf(), game.steamAppId, this.cfg.timeZone);
    return this.apply(gameId, list, source);
  }

  private async apply(gameId: number, list: FullAchievement[] | null, source: ActivitySource): Promise<{ result: GameSyncResult; activityId: number | null }> {
    const syncedAt = this.now();
    return this.db.transaction(async (tx) => {
      const [game] = await tx.select().from(games).where(eq(games.id, gameId)).for("update");
      if (!game) throw new NotFoundError("That game doesn't exist.");
      const base = { gameId, title: game.title, added: 0, unlocked: 0, unlockedRare: 0, updated: 0 };
      if (list === null) {
        await tx.update(games).set({ achievementsSyncedAt: syncedAt }).where(eq(games.id, gameId));
        const n = await tx.select({ id: achievements.id, status: achievements.status }).from(achievements).where(eq(achievements.gameId, gameId));
        return { result: { ...base, total: n.length, unlockedTotal: n.filter((r) => r.status === "Unlocked").length, skipped: "Steam has no achievements for this game, or they're hidden." }, activityId: null };
      }
      const rows = await tx.select().from(achievements).where(eq(achievements.gameId, gameId));
      const byApi = new Map(rows.filter((r) => r.steamApiName).map((r) => [r.steamApiName!, r]));
      const byName = new Map<string, (typeof rows)[number]>();
      for (const r of rows) if (!r.steamApiName && !byName.has(norm(r.name))) byName.set(norm(r.name), r);
      const undo: UndoOp[] = [];
      const fresh: (typeof achievements.$inferInsert)[] = [];
      let added = 0;
      let unlocked = 0;
      let unlockedRare = 0;
      let updated = 0;
      let unlockedTotal = rows.filter((r) => r.status === "Unlocked").length;
      const newlyUnlocked: FullAchievement[] = [];

      for (const s of list) {
        let row = byApi.get(s.apiName);
        if (!row) {
          const m = byName.get(norm(s.name));
          if (m) {
            byName.delete(norm(s.name));
            row = m;
          }
        }
        if (!row) {
          fresh.push({
            gameId,
            name: s.name,
            description: s.description,
            type: "Base",
            status: s.unlockedOn ? "Unlocked" : "Locked",
            unlockedOn: s.unlockedOn,
            rarityPct: s.rarityPct,
            steamApiName: s.apiName,
            iconUrl: s.iconUrl,
            iconGrayUrl: s.iconGrayUrl,
            hidden: s.hidden,
          });
          added++;
          if (s.unlockedOn) {
            unlocked++;
            if (isRarePct(s.rarityPct)) unlockedRare++;
            newlyUnlocked.push(s);
          }
          continue;
        }
        const changes: Partial<typeof achievements.$inferInsert> = {};
        if (row.steamApiName !== s.apiName) changes.steamApiName = s.apiName;
        if (s.unlockedOn && row.status !== "Unlocked") {
          changes.status = "Unlocked";
          changes.unlockedOn = s.unlockedOn;
        } else if (s.unlockedOn && row.status === "Unlocked" && !row.unlockedOn) changes.unlockedOn = s.unlockedOn;
        if (s.rarityPct != null && row.rarityPct !== s.rarityPct) changes.rarityPct = s.rarityPct;
        // Never overwrite text the user typed: a description is only filled in when the row has none.
        if (!row.description && s.description) changes.description = s.description;
        if (row.hidden !== s.hidden) changes.hidden = s.hidden;
        if (s.iconUrl && row.iconUrl !== s.iconUrl) changes.iconUrl = s.iconUrl;
        if (s.iconGrayUrl && row.iconGrayUrl !== s.iconGrayUrl) changes.iconGrayUrl = s.iconGrayUrl;
        if (Object.keys(changes).length === 0) continue;
        undo.push(restoreOp("achievements", row, changes));
        await tx.update(achievements).set(changes).where(eq(achievements.id, row.id));
        if (changes.status === "Unlocked") {
          newlyUnlocked.push(s);
          unlocked++;
          unlockedTotal++;
          if (isRarePct(s.rarityPct ?? row.rarityPct)) unlockedRare++;
        } else if (changes.steamApiName || changes.rarityPct !== undefined || changes.description || changes.hidden !== undefined || changes.iconUrl || changes.iconGrayUrl) updated++;
      }
      if (fresh.length) {
        const ids = await tx.insert(achievements).values(fresh).returning({ id: achievements.id });
        for (const r of ids) undo.push({ op: "delete", table: "achievements", id: r.id });
        unlockedTotal += fresh.filter((f) => f.status === "Unlocked").length;
      }
      await tx.update(games).set({ achievementsSyncedAt: syncedAt }).where(eq(games.id, gameId));
      // "Mark complete?" when every achievement is unlocked or the story's last one just was (playing and backlog games).
      await suggestCompletion(tx, game, list, newlyUnlocked, { now: syncedAt });
      const result: GameSyncResult = { ...base, added, unlocked, unlockedRare, updated, total: rows.length + fresh.length, unlockedTotal, skipped: null };
      if (undo.length === 0) return { result, activityId: null };
      const parts = [added && `${added} added`, unlocked && `${unlocked} unlocked`, updated && `${updated} updated`].filter(Boolean).join(", ");
      const activityId = await record(tx, { action: "steam.achievements", summary: `Steam achievements for ${game.title}: ${parts}`, undo, source, parents: [`games:${gameId}`] });
      return { result, activityId };
    });
  }

  // --- a run over every tracked game -------------------------------------------------------------------------

  /**
   * First read for games that have a Steam app but no achievements yet (just added, linked or imported), so no manual sync is needed.
   * Cheap when nothing is pending (one query). Backs off when Steam is busy.
   */
  async runPending(): Promise<RunResult | null> {
    if (this.running || this.opts.enabled === false || Date.now() < this.pendingPausedUntil) return null;
    const [r] = await this.db.select({ n: sql<number>`count(*)::int` }).from(games).where(pendingWhere());
    if (!r?.n) return null;
    const out = await this.run({ pendingOnly: true });
    if (out.stoppedBecause) this.pendingPausedUntil = Date.now() + PENDING_BACKOFF_MS;
    return out;
  }

  /** `asked`: someone pressed the button, so the games being played are read however recently they were synced. */
  async run(only: { pendingOnly?: boolean; asked?: boolean } = {}): Promise<RunResult> {
    const out: RunResult = { at: this.now().toISOString(), games: 0, added: 0, unlocked: 0, unlockedRare: 0, firstRead: false, skipped: 0, stoppedBecause: null };
    let sinceLastRead = 0; // unlocked in games that had been read before
    if (this.running) return { ...out, stoppedBecause: "A sync is already running." };
    if (this.opts.enabled === false) return { ...out, stoppedBecause: "Steam sync is off (ENRICH=off)." };
    this.running = true;
    try {
      const cutoff = new Date(this.now().getTime() - (this.opts.minAgeMs ?? SYNC_INTERVAL_MS));
      const due = await this.db
        .select({ id: games.id, title: games.title, appId: games.steamAppId, status: games.status, at: games.achievementsSyncedAt })
        .from(games)
        .where(only.pendingOnly ? pendingWhere() : trackedWhere())
        .orderBy(sql`${games.achievementsSyncedAt} asc nulls first`, games.id)
        .limit(only.pendingOnly ? PENDING_BATCH : 100_000);
      // Games whose Steam-matched achievements have no icon yet get re-read (at most hourly) so older rows backfill.
      const iconCutoff = new Date(this.now().getTime() - ICON_RETRY_MS);
      const lacking = new Set(
        (
          await this.db
            .selectDistinct({ gameId: achievements.gameId })
            .from(achievements)
            .where(and(sql`${achievements.steamApiName} is not null`, isNull(achievements.iconUrl)))
        ).map((r) => r.gameId),
      );
      const steamId = await this.steamIdOf();
      for (const g of due) {
        const now = only.asked && g.status === "playing";
        if (!now && g.at && g.at > (lacking.has(g.id) ? iconCutoff : cutoff)) continue;
        try {
          const list = await this.api.fullList(steamId, g.appId!, this.cfg.timeZone);
          const { result } = await this.apply(g.id, list, "system");
          out.games++;
          out.added += result.added;
          out.unlocked += result.unlocked;
          out.unlockedRare += result.unlockedRare;
          if (g.at) sinceLastRead += result.unlocked;
          if (result.skipped) out.skipped++;
        } catch (e) {
          if (e instanceof SteamError) {
            out.stoppedBecause = e instanceof SteamUnavailableError ? "Steam is busy; the rest will sync on the next run." : e.message;
            break;
          }
          this.opts.log?.(`Achievement sync failed for ${g.title}: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      out.stoppedBecause = e instanceof SteamError ? e.message : `Sync failed: ${(e as Error).message}`;
    } finally {
      this.running = false;
      out.firstRead = out.unlocked > 0 && sinceLastRead === 0;
      if (!only.pendingOnly || out.games || out.stoppedBecause) this.lastRun = out;
    }
    if (out.games || out.stoppedBecause) {
      this.opts.log?.(`Achievement sync: ${out.games} game${out.games === 1 ? "" : "s"}, ${out.added} added, ${out.unlocked} unlocked${out.stoppedBecause ? `. Stopped: ${out.stoppedBecause}` : ""}`);
    }
    return out;
  }

  /** Run ~2 minutes after start, then every 6 hours. Never throws out of a timer. */
  start() {
    const tick = () => {
      this.nextRunAt = new Date(Date.now() + SYNC_INTERVAL_MS);
      void this.run().catch((e) => this.opts.log?.(`Achievement sync failed: ${(e as Error).message}`));
    };
    this.nextRunAt = new Date(Date.now() + FIRST_RUN_DELAY_MS);
    this.timers.first = setTimeout(() => {
      tick();
      this.timers.every = setInterval(tick, SYNC_INTERVAL_MS);
      this.timers.every.unref();
    }, FIRST_RUN_DELAY_MS);
    this.timers.first.unref();
    this.timers.pending = setInterval(() => void this.runPending().catch((e) => this.opts.log?.(`Achievement sync failed: ${(e as Error).message}`)), PENDING_POLL_MS);
    this.timers.pending.unref();
  }

  stop() {
    clearTimeout(this.timers.first);
    clearInterval(this.timers.every);
    clearInterval(this.timers.pending);
    this.nextRunAt = null;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// One sync per database, shared by main.ts (which starts it) and the routes.

const registry = new WeakMap<Db, AchievementSync>();
export const registerSync = (db: Db, sync: AchievementSync) => void registry.set(db, sync);
export const syncFor = (db: Db) => registry.get(db);
export type { Mutation };
