/**
 * Automatic Steam achievement sync.
 *
 * Games with a Steam app id are tracked when their status is playing or completed (`track_achievements` null),
 * or when the per-game switch is on (true). Never for games switched off (false). For each tracked game the full
 * Steam list is added (locked ones included) and unlocks are kept up to date, every few hours.
 *
 * Any Steam-linked game never read before (backlog, newly added or imported) gets its full list within a minute or so,
 * 20 a minute when many are waiting. The button and a Steam import start that read at once.
 * Other automatic games (backlog and the like) are read again when Steam says they were played after their last read,
 * or when that read is over 30 days old.
 *
 * A light check every 10 minutes asks Steam which games have been played and reads just those, so unlocks show soon
 * after playing. It never writes play time (that is SteamSync's job).
 *
 * Rules: rows match first by Steam's api name, then by exact name (older hand-entered rows adopt the api name);
 * a manually unlocked row is never locked again; nothing is deleted; each game's change is one undoable activity.
 * Steam being busy (429/5xx) or rejecting the key ends the run; the next run retries. Anything that goes wrong with one
 * game (refused, garbled, not saved) only skips that game. After several in a row Steam is asked something that is about
 * no game, and the run ends if that fails too.
 */
import { and, eq, gt, inArray, isNotNull, isNull, lt, lte, notInArray, or, sql, type SQL } from "drizzle-orm";
import { todayIn } from "@gt/core";
import { record, restoreOp, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { achievements, games } from "../db/schema.ts";
import type { FetchLike } from "../enrich/sources.ts";
import { SteamApi, SteamError, SteamRequestError, SteamUnavailableError, type FullAchievement, type OwnedGame } from "../import/steam.ts";
import { ConflictError, NotFoundError } from "../services/errors.ts";
import { suggestCompletion } from "../steam/suggestions.ts";

export const SYNC_INTERVAL_MS = 6 * 3600_000;
const FIRST_RUN_DELAY_MS = 2 * 60_000;
/** How often Steam is asked which games have been played. */
export const CHECK_INTERVAL_MS = 10 * 60_000;
const FIRST_CHECK_DELAY_MS = 3 * 60_000;
/** An automatic game outside playing and completed is read again after this long, at most this many per run. */
const STALE_MS = 30 * 24 * 3600_000;
const STALE_PER_RUN = 20;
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
  /** On the button only: games never read, left to the first read that starts as the run ends. */
  queued?: number;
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

const AUTO_STATUSES = ["playing", "completed"] as const;

/** The tracking rule: games with a Steam app that are switched on, or automatic and playing or completed. */
export const trackedWhere = () =>
  and(
    isNull(games.deletedAt),
    sql`${games.steamAppId} is not null`,
    or(eq(games.trackAchievements, true), and(isNull(games.trackAchievements), inArray(games.status, [...AUTO_STATUSES]))),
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
/** After this many games fail one after another, make sure Steam is still answering. */
const FAILED_IN_A_ROW = 3;

const norm = (s: string) => s.trim().toLowerCase();
/** The app's "Rare" mark, as core's `isRare`: known rarity under 5%. */
const isRarePct = (pct: number | null) => pct !== null && pct < 5;

export class AchievementSync {
  private api: SteamApi;
  private steamId: string | null = null;
  private running = false;
  private lastRun: RunResult | null = null;
  private nextRunAt: Date | null = null;
  private timers: { first?: NodeJS.Timeout; every?: NodeJS.Timeout; pending?: NodeJS.Timeout; checkFirst?: NodeJS.Timeout; check?: NodeJS.Timeout } = {};
  private pendingPausedUntil = 0;
  // What the light check remembers, all of it lost on restart.
  private checking = false;
  private checkPausedUntil = 0;
  /** Total play time per Steam app at the last check. */
  private totals = new Map<number, number>();
  /** The last-played time each game was already read for, so a Steam clock ahead of ours can't cause reads for ever. */
  private readFor = new Map<number, number>();
  /** Games whose read failed, and until when the light check leaves them alone. */
  private heldUntil = new Map<number, number>();
  /** Games that couldn't be read (refused or otherwise), and until when the first read leaves them alone. They go last in a run. */
  private failed = new Map<number, number>();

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

  /** Error text that is safe to log: never contains the API key. */
  private safe(e: unknown): string {
    return String((e as Error)?.message ?? e).split(this.cfg.apiKey).join("***");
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
            status: s.unlocked ? "Unlocked" : "Locked",
            unlockedOn: s.unlockedOn,
            rarityPct: s.rarityPct,
            steamApiName: s.apiName,
            iconUrl: s.iconUrl,
            iconGrayUrl: s.iconGrayUrl,
            hidden: s.hidden,
          });
          added++;
          if (s.unlocked) {
            unlocked++;
            if (isRarePct(s.rarityPct)) unlockedRare++;
            newlyUnlocked.push(s);
          }
          continue;
        }
        const changes: Partial<typeof achievements.$inferInsert> = {};
        if (row.steamApiName !== s.apiName) changes.steamApiName = s.apiName;
        if (s.unlocked && row.status !== "Unlocked") {
          changes.status = "Unlocked";
          if (s.unlockedOn) changes.unlockedOn = s.unlockedOn;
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
    // Looked at again after the query: losing to a run that started meanwhile must not pause the first reads.
    if (!(await this.countFirstReads()) || this.running) return null;
    const out = await this.run({ pendingOnly: true });
    if (out.stoppedBecause) this.pendingPausedUntil = Date.now() + PENDING_BACKOFF_MS;
    return out;
  }

  /** Read the games never read now rather than at the next poll (after an import, or on the button). */
  readNow(): void {
    this.pendingPausedUntil = 0;
    void this.runPending().catch((e) => this.opts.log?.(`Achievement sync failed: ${this.safe(e)}`));
  }

  private async countFirstReads(): Promise<number> {
    const [r] = await this.db.select({ n: sql<number>`count(*)::int` }).from(games).where(this.firstReadWhere());
    return r?.n ?? 0;
  }

  /** `pendingWhere`, less the games that failed lately: they would be asked about again every minute, ahead of the rest. */
  private firstReadWhere() {
    const held = [...this.failed].filter(([, until]) => until > this.now().getTime()).map(([id]) => id);
    return held.length ? and(pendingWhere(), notInArray(games.id, held)) : pendingWhere();
  }

  /**
   * `asked`: someone pressed the button, so the games being played are read however recently they were synced, and the
   * games never read (too many to make the request wait for) are read straight after, those that failed lately included.
   * `played`: just these games, however recently they were synced (the light check).
   */
  async run(only: { pendingOnly?: boolean; asked?: boolean; played?: number[]; onRead?: (gameId: number) => void } = {}): Promise<RunResult> {
    const out: RunResult = { at: this.now().toISOString(), games: 0, added: 0, unlocked: 0, unlockedRare: 0, firstRead: false, skipped: 0, stoppedBecause: null };
    let sinceLastRead = 0; // unlocked in games that had been read before
    if (this.running) return { ...out, stoppedBecause: "A sync is already running." };
    if (this.opts.enabled === false) return { ...out, stoppedBecause: "Steam sync is off (ENRICH=off)." };
    this.running = true;
    if (only.asked) this.failed.clear();
    try {
      const cutoff = new Date(this.now().getTime() - (this.opts.minAgeMs ?? SYNC_INTERVAL_MS));
      const others = only.played || only.pendingOnly ? [] : await this.othersDue(!!only.asked);
      const due = only.played
        ? await this.oldestFirst(inArray(games.id, only.played))
        : only.pendingOnly
          ? await this.oldestFirst(this.firstReadWhere(), PENDING_BATCH)
          : [...(await this.oldestFirst(trackedWhere())), ...others];
      // On the button, `others` are the ones played since their last read: read them however recent that read was.
      const askedFor = new Set(only.asked ? others.map((g) => g.id) : []);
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
      // A game that failed goes to the back, so it can't keep the others from being read.
      due.sort((a, b) => Number(this.failed.has(a.id)) - Number(this.failed.has(b.id)));
      const steamId = await this.steamIdOf();
      let failedInARow = 0;
      for (const g of due) {
        const now = !!only.played || askedFor.has(g.id) || (only.asked && g.status === "playing");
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
          this.heldUntil.delete(g.id);
          this.failed.delete(g.id);
          failedInARow = 0;
          only.onRead?.(g.id);
        } catch (e) {
          // Busy is Steam's trouble, not this game's: anything else holds the game back from the light check.
          if (!(e instanceof SteamUnavailableError)) this.heldUntil.set(g.id, this.now().getTime() + SYNC_INTERVAL_MS);
          if (e instanceof SteamError && !(e instanceof SteamRequestError)) {
            out.stoppedBecause = this.stopReason(e);
            break;
          }
          this.failed.set(g.id, this.now().getTime() + (e instanceof SteamRequestError ? SYNC_INTERVAL_MS : PENDING_BACKOFF_MS));
          if (e instanceof SteamRequestError) out.skipped++;
          this.opts.log?.(`Achievement sync failed for ${g.title}: ${this.safe(e)}`);
          if (++failedInARow < FAILED_IN_A_ROW) continue;
          failedInARow = 0;
          const down = await this.api.check().then(
            () => null,
            (x: unknown) => this.stopReason(x),
          );
          if (down) {
            out.stoppedBecause = down;
            break;
          }
        }
      }
    } catch (e) {
      out.stoppedBecause = e instanceof SteamError ? e.message : `Sync failed: ${this.safe(e)}`;
    } finally {
      this.running = false;
      out.firstRead = out.unlocked > 0 && sinceLastRead === 0;
      // A first-read pass or a light check that read nothing leaves "Last run" alone.
      if (only.played ? out.games : !only.pendingOnly || out.games || out.stoppedBecause) this.lastRun = out;
    }
    if (only.asked && !out.stoppedBecause) {
      out.queued = await this.countFirstReads();
      if (out.queued) this.readNow();
    }
    if (out.games || out.stoppedBecause) {
      this.opts.log?.(`Achievement sync: ${out.games} game${out.games === 1 ? "" : "s"}, ${out.added} added, ${out.unlocked} unlocked${out.stoppedBecause ? `. Stopped: ${out.stoppedBecause}` : ""}`);
    }
    return out;
  }

  /** What a run that had to end early says. */
  private stopReason(e: unknown): string {
    if (e instanceof SteamUnavailableError) return "Steam is busy; the rest will sync on the next run.";
    return e instanceof SteamError ? e.message : "Steam isn't answering; the rest will sync on the next run.";
  }

  /** The games matching `where`, the longest unread first (never read before those). */
  private oldestFirst(where: SQL | undefined, limit = 100_000) {
    return this.db
      .select({ id: games.id, title: games.title, appId: games.steamAppId, status: games.status, at: games.achievementsSyncedAt })
      .from(games)
      .where(where)
      .orderBy(sql`${games.achievementsSyncedAt} asc nulls first`, games.id)
      .limit(limit);
  }

  /**
   * Automatic games that aren't playing or completed, and were read before: those Steam says were played since, and
   * (not on the button) a few of those not read for 30 days.
   */
  private async othersDue(asked: boolean) {
    const others = and(
      isNull(games.deletedAt),
      sql`${games.steamAppId} is not null`,
      isNull(games.trackAchievements),
      notInArray(games.status, [...AUTO_STATUSES]),
      isNotNull(games.achievementsSyncedAt),
    );
    const played = await this.oldestFirst(and(others, gt(games.steamLastPlayedAt, games.achievementsSyncedAt)));
    if (asked) return played;
    const stale = await this.oldestFirst(
      and(
        others,
        lt(games.achievementsSyncedAt, new Date(this.now().getTime() - STALE_MS)),
        or(isNull(games.steamLastPlayedAt), lte(games.steamLastPlayedAt, games.achievementsSyncedAt)),
      ),
      STALE_PER_RUN,
    );
    return [...played, ...stale];
  }

  // --- the light check ---------------------------------------------------------------------------------------

  /**
   * One call for the Steam library, then a read of just the games Steam says were played since their achievements were
   * last read, or whose total play time went up since the previous check. Games never read are left to `runPending`,
   * switched-off ones are never read. Writes nothing unless it reads a game, and never play time.
   * Null when it didn't run or nothing was due.
   */
  async checkPlayed(): Promise<RunResult | null> {
    if (this.running || this.checking || this.opts.enabled === false || this.now().getTime() < this.checkPausedUntil) return null;
    this.checking = true;
    try {
      const owned = await this.api.ownedGames(await this.steamIdOf(), this.cfg.timeZone);
      const due = await this.playedSince(owned);
      // Another run may have started while Steam answered: everything is left for the next check.
      if (this.running) return null;
      // A due game keeps its old total until it has been read, so a failed or unfinished check doesn't forget the gain.
      const waiting = new Set(due.map((d) => d.appId));
      for (const o of owned) if (!waiting.has(o.appId)) this.totals.set(o.appId, o.playtimeMin);
      const ready = due.filter((d) => (this.heldUntil.get(d.id) ?? 0) <= this.now().getTime());
      if (!ready.length) return null;
      const read = new Set<number>();
      const out = await this.run({ played: ready.map((d) => d.id), onRead: (id) => read.add(id) });
      for (const d of ready.filter((r) => read.has(r.id))) {
        this.totals.set(d.appId, d.totalMin);
        this.readFor.set(d.id, d.lastPlayed);
      }
      if (out.stoppedBecause) this.checkPausedUntil = this.now().getTime() + PENDING_BACKOFF_MS;
      return out;
    } catch (e) {
      this.checkPausedUntil = this.now().getTime() + PENDING_BACKOFF_MS;
      this.opts.log?.(`Achievement check failed: ${this.safe(e)}`);
      return null;
    } finally {
      this.checking = false;
    }
  }

  private async playedSince(owned: OwnedGame[]) {
    const rows = await this.db
      .select({ id: games.id, appId: games.steamAppId, at: games.achievementsSyncedAt })
      .from(games)
      .where(
        and(
          isNull(games.deletedAt),
          sql`${games.steamAppId} is not null`,
          isNotNull(games.achievementsSyncedAt),
          or(isNull(games.trackAchievements), eq(games.trackAchievements, true)),
        ),
      );
    const byApp = new Map(owned.map((o) => [o.appId, o]));
    return rows.flatMap((g) => {
      const o = byApp.get(g.appId!);
      if (!o) return [];
      const lastPlayed = o.lastPlayedAt?.getTime() ?? 0;
      const playedAfter = lastPlayed > g.at!.getTime() && this.readFor.get(g.id) !== lastPlayed;
      const before = this.totals.get(o.appId);
      const grew = before !== undefined && o.playtimeMin > before;
      return playedAfter || grew ? [{ id: g.id, appId: o.appId, totalMin: o.playtimeMin, lastPlayed }] : [];
    });
  }

  /** Run ~2 minutes after start, then every 6 hours; the light check after ~3 minutes, then every 10. Never throws out of a timer. */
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
    const check = () => void this.checkPlayed().catch((e) => this.opts.log?.(`Achievement check failed: ${this.safe(e)}`));
    this.timers.checkFirst = setTimeout(() => {
      check();
      this.timers.check = setInterval(check, CHECK_INTERVAL_MS);
      this.timers.check.unref();
    }, FIRST_CHECK_DELAY_MS);
    this.timers.checkFirst.unref();
  }

  stop() {
    clearTimeout(this.timers.first);
    clearInterval(this.timers.every);
    clearInterval(this.timers.pending);
    clearTimeout(this.timers.checkFirst);
    clearInterval(this.timers.check);
    this.nextRunAt = null;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// One sync per database, shared by main.ts (which starts it) and the routes.

const registry = new WeakMap<Db, AchievementSync>();
export const registerSync = (db: Db, sync: AchievementSync) => void registry.set(db, sync);
export const syncFor = (db: Db) => registry.get(db);
export type { Mutation };
