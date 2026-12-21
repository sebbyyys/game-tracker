/**
 * Background price checks for wishlist games. A queue worked one game at a time with gaps between games;
 * a transient failure (offline, 429, 5xx) pauses the queue and tries again later. Never blocks a request.
 */
import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { games, gamePrices } from "../db/schema.ts";
import { getSettings } from "../services/settings.ts";
import { TransientError } from "./http.ts";
import type { PriceQuote, PriceSources, StoreEntry } from "./prices.ts";
import { checkPriceAlert } from "../notify/alerts.ts";
import type { Notifier } from "../notify/notifier.ts";
import { hasPricePoints, ingestHistory, savePriceCheck, wishlistIds, type PriceRow } from "./service.ts";

export interface RefresherOptions {
  db: Db;
  sources: PriceSources;
  /** Sends price-drop alerts after a check; none: no alerts. */
  notifier?: Notifier;
  log?: (msg: string) => void;
  /** Pause between games (ms). */
  gapMs?: number;
  /** Pause after a transient failure (ms). */
  backoffMs?: number;
  /** How often to look for wishlist games that have never been checked (ms). */
  pollMs?: number;
}

export class PriceRefresher {
  private db: Db;
  readonly sources: PriceSources;
  private log: (m: string) => void;
  private notifier: Notifier | undefined;
  private queue = new Set<number>();
  private gapMs: number;
  private backoffMs: number;
  private pollMs: number;
  private pausedUntil = 0;
  private stopped = true;
  private wake: (() => void) | null = null;
  private loopDone: Promise<void> | null = null;
  lastError: string | null = null;

  constructor(o: RefresherOptions) {
    this.db = o.db;
    this.sources = o.sources;
    this.log = o.log ?? (() => {});
    this.notifier = o.notifier;
    this.gapMs = o.gapMs ?? 2000;
    this.backoffMs = o.backoffMs ?? 15 * 60_000;
    this.pollMs = o.pollMs ?? 5 * 60_000;
  }

  /** Queue games for a check. Returns how many are queued in total. */
  enqueue(ids: number[]): number {
    for (const id of ids) this.queue.add(id);
    this.pausedUntil = 0;
    this.wake?.();
    return this.queue.size;
  }

  /** Queue every wishlist game. Returns how many. */
  async enqueueAll(): Promise<number> {
    const ids = await wishlistIds(this.db);
    this.enqueue(ids);
    return ids.length;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.loopDone = this.loop();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.wake?.();
    await this.loopDone;
  }

  get pending(): number {
    return this.queue.size;
  }

  private async loop(): Promise<void> {
    while (!this.stopped) {
      let worked = false;
      if (Date.now() >= this.pausedUntil) {
        try {
          if (this.queue.size === 0) this.enqueueUnchecked(await this.uncheckedIds());
          worked = await this.step();
        } catch (e) {
          this.log(`price check: ${(e as Error).message}`);
        }
      }
      if (this.stopped) break;
      const wait = worked ? this.gapMs : Math.max(0, this.pausedUntil - Date.now()) || this.pollMs;
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, wait);
        this.wake = () => {
          clearTimeout(t);
          resolve();
        };
      });
      this.wake = null;
    }
  }

  private enqueueUnchecked(ids: number[]) {
    for (const id of ids) this.queue.add(id);
  }

  /** Wishlist games never checked that we could check now (an ITAD key, or a known Steam app). */
  private async uncheckedIds(): Promise<number[]> {
    const rows = await this.db
      .select({ id: games.id })
      .from(games)
      .leftJoin(gamePrices, eq(gamePrices.gameId, games.id))
      .where(
        and(
          isNull(games.deletedAt),
          eq(games.status, "backlog"),
          eq(games.owned, false),
          or(isNull(gamePrices.gameId), isNull(gamePrices.checkedAt)),
          this.sources.hasItad ? undefined : sql`${games.steamAppId} is not null`,
        ),
      )
      .limit(50);
    return rows.map((r) => r.id);
  }

  /** Check the next queued game. False when the queue is empty or a transient failure paused it. */
  async step(): Promise<boolean> {
    const id = this.queue.values().next().value;
    if (id === undefined) return false;
    this.queue.delete(id);
    try {
      await this.refreshOne(id);
      this.lastError = null;
    } catch (e) {
      if (e instanceof TransientError) {
        this.queue.add(id);
        this.pausedUntil = Date.now() + this.backoffMs;
        this.lastError = `Couldn't reach the price source; trying again in ${Math.round(this.backoffMs / 60_000)} min.`;
        this.log(`price check paused: ${e.message}`);
        return false;
      }
      this.log(`price check failed for game ${id}: ${(e as Error).message}`);
    }
    return true;
  }

  /** Process the queue until empty (tests). */
  async drain(): Promise<number> {
    let n = 0;
    while (await this.step()) n++;
    return n;
  }

  /**
   * Check one game now. Returns the saved row, or null when there's nothing to check with
   * (no ITAD key and no Steam app) or the game is gone. Throws TransientError when the source can't be reached.
   */
  async refreshOne(id: number): Promise<PriceRow | null> {
    const [g] = await this.db
      .select({ title: games.title, steamAppId: games.steamAppId })
      .from(games)
      .where(and(eq(games.id, id), isNull(games.deletedAt)));
    if (!g) return null;
    const { prices } = await getSettings(this.db);
    let quote: PriceQuote | null = null;
    if (this.sources.hasItad) {
      quote = await this.sources.itadQuote({ title: g.title, steamAppId: g.steamAppId, region: prices.region, excludedStores: prices.excludedStores });
    } else if (g.steamAppId == null) {
      return null; // nothing to check with yet; the art lookup may find the Steam app later
    }
    if ((!quote || quote.currentMinor == null) && g.steamAppId != null) {
      const steam = await this.sources.steamQuote(g.steamAppId, prices.region, prices.excludedStores);
      if (steam) quote = { ...steam, lowestMinor: quote?.currency === steam.currency ? quote.lowestMinor : null };
    }
    // "Key shop prices: hide" drops key shops IsThereAnyDeal listed and skips GG.deals.
    if (!prices.showKeyshops && quote) quote = { ...quote, stores: quote.stores.filter((e) => e.kind !== "keyshop") };
    // Key-shop prices (GG.deals) by Steam app id: one best-price number, no shop name. A failure here never fails the check.
    let extra: { entries: StoreEntry[]; currency: string | null } = { entries: [], currency: null };
    if (prices.showKeyshops && this.sources.hasKeyshops && g.steamAppId != null) {
      try {
        const gg = await this.sources.ggDealsQuote(g.steamAppId, prices.region);
        if (gg) extra = { entries: gg.entries.filter((e) => !prices.excludedStores.some((x) => x.trim().toLowerCase() === e.store.toLowerCase())), currency: gg.currency };
        // Official-store offers only fill in when no other source listed any.
        if (quote?.stores.some((e) => e.kind === "retail")) extra.entries = extra.entries.filter((e) => e.kind !== "retail");
      } catch (e) {
        this.log(`key shop prices unavailable for game ${id}: ${(e as Error).message}`);
      }
    }
    const needHistory = this.sources.hasItad && !(await hasPricePoints(this.db, id));
    const row = await savePriceCheck(this.db, id, quote, extra);
    if (this.notifier) {
      try {
        await checkPriceAlert(this.db, this.notifier, id, row);
      } catch (e) {
        this.log(`price alert check failed for game ${id}: ${(e as Error).message}`);
      }
    }
    // The first successful check also loads ITAD's price history, once per game.
    if (needHistory) {
      try {
        await ingestHistory(this.db, id, await this.sources.itadHistory({ title: g.title, steamAppId: g.steamAppId, region: prices.region, excludedStores: prices.excludedStores }));
      } catch (e) {
        this.log(`price history unavailable for game ${id}: ${(e as Error).message}`);
      }
    }
    return row;
  }
}
