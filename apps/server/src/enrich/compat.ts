/**
 * Linux compatibility per game: the ProtonDB tier and the Steam Deck rating, for games with a Steam app.
 *
 * Both endpoints are public and keyless but unofficial, with no published terms, so lookups are cached on the game
 * (checked again after 14 days, 60 for completed games), at most 40 per run, with at least 2 seconds between calls to a host.
 * The details lookup kicks it when there may be a Steam game it has not checked (see pace.ts for the timing).
 * Only the Steam app id is sent. Nothing here is an activity: like art, this is cached outside your own data.
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Game } from "@gt/core";
import type { Db } from "../db/client.ts";
import { toGame } from "../db/mappers.ts";
import { games } from "../db/schema.ts";
import { NotFoundError } from "../services/errors.ts";
import { isTransient } from "./details.ts";
import { Pace } from "./pace.ts";
import { HttpClient, RateLimitedError, type FetchLike } from "./sources.ts";

const DAY_MS = 86_400_000;
export const COMPAT_INTERVAL_MS = 6 * 3600_000;
export const COMPAT_FIRST_RUN_MS = 4 * 60_000;
const KICK_DELAY_MS = 5_000;
const REST_MS = 5 * 60_000;
export const COMPAT_MAX_PER_RUN = 40;
export const RECHECK_MS = 14 * DAY_MS;
export const RECHECK_COMPLETED_MS = 60 * DAY_MS;

export type DeckStatus = "verified" | "playable" | "unsupported" | "unknown";
const TIERS = new Set(["platinum", "gold", "silver", "bronze", "borked", "pending"]);
const DEFAULT_GAPS: Record<string, number> = { "www.protondb.com": 2000, "store.steampowered.com": 2000, "*": 2000 };

export interface CompatOptions {
  /** False (ENRICH=off): nothing is looked up. */
  enabled?: boolean;
  fetch?: FetchLike;
  gaps?: Record<string, number>;
  now?: () => Date;
  log?: (msg: string) => void;
  firstRunMs?: number;
  /** Test hooks: timer lengths in ms. */
  kickDelayMs?: number;
  restMs?: number;
}

export class CompatOffError extends Error {}
export class CompatBusyError extends Error {}

/** ProtonDB's summary: the tier, or null when it has none we know. */
export function parseTier(body: unknown): string | null {
  const t = (body as { tier?: unknown } | null)?.tier;
  return typeof t === "string" && TIERS.has(t.toLowerCase()) ? t.toLowerCase() : null;
}

/** Steam's resolved_category: 3 verified, 2 playable, 1 unsupported, anything else unknown. */
export function parseDeck(body: unknown): DeckStatus {
  const c = (body as { results?: { resolved_category?: unknown } } | null)?.results?.resolved_category;
  return c === 3 ? "verified" : c === 2 ? "playable" : c === 1 ? "unsupported" : "unknown";
}

export class CompatChecker {
  private db: Db;
  private opts: CompatOptions;
  private http: HttpClient;
  private pace: Pace;
  private timers: { first?: NodeJS.Timeout; every?: NodeJS.Timeout } = {};

  constructor(db: Db, opts: CompatOptions = {}) {
    this.db = db;
    this.opts = opts;
    this.http = new HttpClient(opts.fetch, opts.gaps ?? DEFAULT_GAPS);
    this.pace = new Pace({ run: () => this.run(), kickMs: opts.kickDelayMs ?? KICK_DELAY_MS, restMs: opts.restMs ?? REST_MS, cap: COMPAT_MAX_PER_RUN });
  }

  get enabled(): boolean {
    return this.opts.enabled !== false;
  }
  private now(): Date {
    return (this.opts.now ?? (() => new Date()))();
  }

  private async lookup(appId: number): Promise<{ tier: string | null; deck: DeckStatus }> {
    let tier: string | null = null;
    const p = await this.http.get(`https://www.protondb.com/api/v1/reports/summaries/${appId}.json`, "application/json");
    if (p.status >= 500) throw new CompatBusyError(`protondb.com answered ${p.status}.`);
    if (p.ok) tier = parseTier(await p.json().catch(() => null));
    else if (p.status !== 404) throw new CompatBusyError(`protondb.com answered ${p.status}.`);
    const d = await this.http.get(`https://store.steampowered.com/saleaction/ajaxgetdeckappcompatibilityreport?nAppID=${appId}`, "application/json");
    if (d.status === 403 || d.status >= 500) throw new CompatBusyError(`store.steampowered.com answered ${d.status}.`);
    const deck = d.ok ? parseDeck(await d.json().catch(() => null)) : "unknown";
    return { tier, deck };
  }

  /** Look one game up now and cache the answer. Nothing is written when a source is busy. */
  async checkOne(gameId: number): Promise<Game> {
    if (!this.enabled) throw new CompatOffError("Lookups are off.");
    const [g] = await this.db.select().from(games).where(and(eq(games.id, gameId), isNull(games.deletedAt)));
    if (!g) throw new NotFoundError("That game doesn't exist.");
    if (g.steamAppId == null) return toGame(g);
    let found: { tier: string | null; deck: DeckStatus };
    try {
      found = await this.lookup(g.steamAppId);
    } catch (e) {
      if (e instanceof CompatBusyError) throw e;
      if (e instanceof RateLimitedError || isTransient(e)) throw new CompatBusyError(`A source is busy right now (${(e as Error).message}). Try again later.`);
      throw e;
    }
    const [row] = await this.db
      .update(games)
      .set({ protondbTier: found.tier, deckStatus: found.deck, compatCheckedAt: this.now(), updatedAt: sql`${games.updatedAt}` })
      .where(and(eq(games.id, gameId), isNull(games.deletedAt)))
      .returning();
    if (!row) throw new NotFoundError("That game doesn't exist.");
    return toGame(row);
  }

  /** Games due for a lookup: never checked, or checked longer ago than the recheck time; oldest first. */
  async due(limit = COMPAT_MAX_PER_RUN): Promise<number[]> {
    const now = this.now();
    const normal = new Date(now.getTime() - RECHECK_MS);
    const completed = new Date(now.getTime() - RECHECK_COMPLETED_MS);
    const rows = await this.db
      .select({ id: games.id })
      .from(games)
      .where(
        and(
          isNull(games.deletedAt),
          sql`${games.steamAppId} is not null`,
          sql`(${games.compatCheckedAt} is null or ${games.compatCheckedAt} < case when ${games.status} = 'completed' then ${completed}::timestamptz else ${normal}::timestamptz end)`,
        ),
      )
      .orderBy(sql`${games.compatCheckedAt} asc nulls first`, desc(games.id)) // the newest game first, as in details
      .limit(limit);
    return rows.map((r) => r.id);
  }

  async run(): Promise<{ checked: number; stoppedBecause: string | null }> {
    const out = { checked: 0, stoppedBecause: null as string | null };
    if (!this.enabled) return { ...out, stoppedBecause: "Lookups are off (ENRICH=off)." };
    const cap = this.pace.begin();
    if (!cap) return { ...out, stoppedBecause: "A lookup is already running, or the next one is waiting its turn." };
    let tried = 0;
    let more = false;
    let busy = false;
    try {
      const ids = await this.due(cap + 1);
      more = ids.length > cap;
      for (const id of ids.slice(0, cap)) {
        tried++;
        try {
          await this.checkOne(id);
          out.checked++;
        } catch (e) {
          if (e instanceof CompatBusyError) {
            out.stoppedBecause = "A source is busy; the rest will be checked on the next run.";
            busy = true;
            break;
          }
          if (e instanceof NotFoundError) continue;
          this.opts.log?.(`Linux compatibility failed for game ${id}: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      out.stoppedBecause = `Compatibility lookup failed: ${(e as Error).message}`;
      more = false;
    } finally {
      this.pace.end({ tried, more, busy });
    }
    if (out.checked || out.stoppedBecause) this.opts.log?.(`Linux compatibility: checked ${out.checked}${out.stoppedBecause ? `. Stopped: ${out.stoppedBecause}` : ""}`);
    return out;
  }

  /** A Steam game may not have been checked yet: look soon (debounced). Never-checked games go first, newest first. */
  kick(): void {
    if (this.enabled) this.pace.kick();
  }

  /** First run about 4 minutes after start, then every 6 hours. */
  start() {
    if (!this.enabled) return;
    const tick = () => void this.run().catch((e) => this.opts.log?.(`Linux compatibility failed: ${(e as Error).message}`));
    this.timers.first = setTimeout(() => {
      tick();
      this.timers.every = setInterval(tick, COMPAT_INTERVAL_MS);
      this.timers.every.unref();
    }, this.opts.firstRunMs ?? COMPAT_FIRST_RUN_MS);
    this.timers.first.unref();
  }

  stop() {
    clearTimeout(this.timers.first);
    clearInterval(this.timers.every);
    this.pace.stop();
  }
}

const registry = new WeakMap<Db, CompatChecker>();
export const registerCompat = (db: Db, c: CompatChecker) => void registry.set(db, c);
export const compatFor = (db: Db) => registry.get(db);
