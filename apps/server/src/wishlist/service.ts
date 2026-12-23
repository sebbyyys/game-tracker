import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { titleKey, type ArtKind, type ArtStatus } from "@gt/core";
import { record, toJsonRow, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { artPrefsOf, toGame } from "../db/mappers.ts";
import * as schema from "../db/schema.ts";
import { insertGame, requireGameRow } from "../services/games.ts";
import { getSettings } from "../services/settings.ts";
import { ConflictError, ValidationError } from "../services/errors.ts";
import { isDlcType, mapPlatform, type IgdbGame } from "./igdb.ts";
import type { HistoryPoint, PriceQuote, StoreEntry } from "./prices.ts";

const { games, gamePrices, pricePoints } = schema;

export type PriceRow = typeof gamePrices.$inferSelect;

export interface PriceView {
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
  /** overrideMinor ?? currentMinor */
  effectiveMinor: number | null;
  /** Every store's latest offer, cheapest first. */
  stores: StoreEntry[];
}

const parseStores = (v: unknown): StoreEntry[] =>
  Array.isArray(v)
    ? v.filter((e): e is StoreEntry => !!e && typeof e.store === "string" && Number.isInteger(e.priceMinor) && (e.kind === "retail" || e.kind === "keyshop"))
    : [];

export const toPriceView = (r: PriceRow | null | undefined): PriceView => ({
  currentMinor: r?.currentMinor ?? null,
  regularMinor: r?.regularMinor ?? null,
  lowestMinor: r?.lowestMinor ?? null,
  cutPct: r?.cutPct ?? null,
  currency: r?.currency ?? "GBP",
  store: r?.store ?? null,
  url: r?.url ?? null,
  source: (r?.source as "steam" | "itad" | null) ?? null,
  checkedAt: r?.checkedAt ? r.checkedAt.toISOString() : null,
  overrideMinor: r?.overrideMinor ?? null,
  overrideNote: r?.overrideNote ?? null,
  effectiveMinor: r?.overrideMinor ?? r?.currentMinor ?? null,
  stores: parseStores(r?.stores),
});

const isWishlist = and(isNull(games.deletedAt), eq(games.status, "backlog"), eq(games.owned, false));

// ---------------------------------------------------------------------------------------------------------------
// Reading

export async function listWishlist(db: Db) {
  const rows = await db
    .select({ g: games, p: gamePrices })
    .from(games)
    .leftJoin(gamePrices, eq(gamePrices.gameId, games.id))
    .where(isWishlist)
    .orderBy(asc(games.titleKey), asc(games.id));
  return rows.map(({ g, p }) => ({
    id: g.id,
    title: g.title,
    year: g.releaseYear,
    releaseDate: g.releaseDate,
    releaseNote: g.releaseNote,
    earlyAccess: g.earlyAccess,
    ongoing: g.ongoing,
    ongoingHint: g.ongoingHint,
    ongoingReviewed: g.ongoingReviewed,
    platform: g.platform,
    priority: g.priority as "High" | "Medium" | "Low" | null,
    addedOn: g.addedOn,
    hltbMainMin: g.hltbMainMin,
    igdbId: g.igdbId,
    steamAppId: g.steamAppId,
    artStatus: g.artStatus as ArtStatus | null,
    artVersion: g.artVersion,
    artKinds: g.artKinds as ArtKind[],
    artPrefs: artPrefsOf(g),
    priceTargetMinor: g.priceTargetMinor,
    fromSteam: g.source === "steam_wishlist",
    price: toPriceView(p),
  }));
}

export async function wishlistIds(db: Db): Promise<number[]> {
  return (await db.select({ id: games.id }).from(games).where(isWishlist).orderBy(asc(games.id))).map((r) => r.id);
}

export interface TrackerMatch {
  gameId: number;
  status: string;
  owned: boolean;
}

/** Which of these IGDB games (or titles) are in the tracker already, by igdb id or normalised title. */
export async function findInTracker(db: Db, items: { igdbId?: number | null; title: string }[]): Promise<(TrackerMatch | null)[]> {
  if (items.length === 0) return [];
  const ids = items.map((i) => i.igdbId).filter((x): x is number => x != null);
  const keys = items.map((i) => titleKey(i.title));
  const rows = await db
    .select({ id: games.id, status: games.status, owned: games.owned, igdbId: games.igdbId, key: games.titleKey })
    .from(games)
    .where(and(isNull(games.deletedAt), sql`(${ids.length ? inArray(games.igdbId, ids) : sql`false`} or ${inArray(games.titleKey, keys)})`))
    .orderBy(asc(games.id));
  return items.map((it) => {
    const r = rows.find((x) => (it.igdbId != null && x.igdbId === it.igdbId) || x.key === titleKey(it.title));
    return r ? { gameId: r.id, status: r.status, owned: r.owned } : null;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Adding

export class DuplicateGameError extends ConflictError {
  readonly gameId: number;
  constructor(gameId: number, title: string) {
    super(`${title} is already in your tracker.`);
    this.gameId = gameId;
  }
}

export interface WishlistAdd {
  title: string;
  year?: number | null;
  platform?: string | null;
  igdb?: IgdbGame | null;
}

export async function addToWishlist(db: Db, input: WishlistAdd, today: string, source: ActivitySource): Promise<Mutation<ReturnType<typeof toGame>>> {
  const title = input.title.trim();
  if (!title) throw new ValidationError("Title is missing.");
  const igdb = input.igdb ?? null;
  return db.transaction(async (tx) => {
    const [dup] = await tx
      .select({ id: games.id, title: games.title })
      .from(games)
      .where(
        and(
          isNull(games.deletedAt),
          igdb ? sql`(${games.igdbId} = ${igdb.igdbId} or ${games.titleKey} = ${titleKey(title)})` : eq(games.titleKey, titleKey(title)),
        ),
      )
      .limit(1);
    if (dup) throw new DuplicateGameError(dup.id, dup.title);
    // With a default platform set, leave it to insertGame rather than taking IGDB's.
    const guess = (await getSettings(tx)).defaultPlatform ? undefined : igdb ? mapPlatform(igdb.platforms) : null;
    const { row, undo } = await insertGame(tx, {
      title,
      status: "backlog",
      owned: false,
      addedOn: today,
      type: igdb && isDlcType(igdb.gameType) ? "DLC" : "Game",
      releaseYear: input.year ?? igdb?.year ?? null,
      platform: input.platform !== undefined ? input.platform : guess,
      genre: igdb?.genres[0] ?? null,
    });
    let out = row;
    if (igdb) {
      const [u] = await tx.update(games).set({ igdbId: igdb.igdbId }).where(eq(games.id, row.id)).returning();
      out = u ?? row;
    }
    const activityId = await record(tx, { action: "game.create", summary: `Added ${out.title} to the wishlist`, undo, source });
    return { result: toGame(out), activityId };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Prices

export async function getPriceRow(db: Db, gameId: number): Promise<PriceRow | null> {
  const [r] = await db.select().from(gamePrices).where(eq(gamePrices.gameId, gameId));
  return r ?? null;
}

/** Set or clear the manual price. It always wins over the checked price. Undoable. */
export async function setPriceOverride(
  db: Db,
  gameId: number,
  input: { overrideMinor: number | null; overrideNote?: string | null },
  source: ActivitySource,
): Promise<Mutation<PriceView>> {
  if (input.overrideMinor != null && (!Number.isInteger(input.overrideMinor) || input.overrideMinor < 0)) {
    throw new ValidationError("The price must be a whole number of pence, 0 or more.");
  }
  return db.transaction(async (tx) => {
    const game = await requireGameRow(tx, gameId, true);
    const [prev] = await tx.select().from(gamePrices).where(eq(gamePrices.gameId, gameId)).for("update");
    const note =
      input.overrideMinor == null ? null : input.overrideNote === undefined ? (prev?.overrideNote ?? null) : input.overrideNote?.trim().slice(0, 200) || null;
    const values = { overrideMinor: input.overrideMinor, overrideNote: note, updatedAt: new Date() };
    let undo: UndoOp[];
    if (prev) {
      undo = [{ op: "update", table: "gamePrices", id: gameId, values: toJsonRow({ overrideMinor: prev.overrideMinor, overrideNote: prev.overrideNote, updatedAt: prev.updatedAt }) }];
    } else {
      undo = [{ op: "delete", table: "gamePrices", id: gameId }];
    }
    const [row] = prev
      ? await tx.update(gamePrices).set(values).where(eq(gamePrices.gameId, gameId)).returning()
      : await tx.insert(gamePrices).values({ gameId, ...values }).returning();
    const activityId = await record(tx, {
      action: "game.update",
      summary: input.overrideMinor == null ? `Cleared the price you set for ${game.title}` : `Set a price for ${game.title}`,
      undo,
      source,
      parents: [`games:${gameId}`],
    });
    return { result: toPriceView(row), activityId };
  });
}

/**
 * Save a checked price, keeping any manual override. `extra` is key-shop (or other) offers to list next to the quote's
 * stores; they're dropped when their currency differs from the quote's. Also records one price point per store per day.
 */
export async function savePriceCheck(
  db: Db,
  gameId: number,
  q: PriceQuote | null,
  extra: { entries: StoreEntry[]; currency: string | null } = { entries: [], currency: null },
  now: Date = new Date(),
): Promise<PriceRow> {
  const currency = q?.currency ?? extra.currency ?? undefined;
  const extras = extra.currency && currency && extra.currency !== currency ? [] : extra.entries;
  const stores = [...(q?.stores ?? []), ...extras];
  const set = {
    ...(q
      ? {
          currency: q.currency,
          currentMinor: q.currentMinor,
          regularMinor: q.regularMinor,
          lowestMinor: q.lowestMinor,
          cutPct: q.cutPct,
          store: q.store,
          url: q.url,
          source: q.source,
        }
      : { currentMinor: null, regularMinor: null, cutPct: null, store: null, url: null, source: null, ...(currency ? { currency } : {}) }),
    stores,
  };
  const [row] = await db
    .insert(gamePrices)
    .values({ gameId, ...set, checkedAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: gamePrices.gameId, set: { ...set, checkedAt: now, updatedAt: now } })
    .returning();
  await recordPricePoints(db, gameId, row!.currency, stores, now);
  return row!;
}

const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** One point per store per (UTC) day: a second check on the same day updates that day's point. */
export async function recordPricePoints(db: Db, gameId: number, currency: string, entries: StoreEntry[], now: Date): Promise<void> {
  const day = startOfDay(now);
  for (const e of entries) {
    const [today] = await db
      .select({ id: pricePoints.id })
      .from(pricePoints)
      .where(and(eq(pricePoints.gameId, gameId), eq(pricePoints.store, e.store), gte(pricePoints.observedAt, day)))
      .limit(1);
    const values = { kind: e.kind, source: e.source, currency, priceMinor: e.priceMinor, regularMinor: e.regularMinor, cutPct: e.cutPct, observedAt: now };
    if (today) await db.update(pricePoints).set(values).where(eq(pricePoints.id, today.id));
    else await db.insert(pricePoints).values({ gameId, store: e.store, ...values }).onConflictDoNothing();
  }
}

export async function hasPricePoints(db: Db, gameId: number): Promise<boolean> {
  const [r] = await db.select({ id: pricePoints.id }).from(pricePoints).where(eq(pricePoints.gameId, gameId)).limit(1);
  return !!r;
}

/** Store ITAD's price history as price points (source itad): the last change per store per day. Existing points are left alone. */
export async function ingestHistory(db: Db, gameId: number, points: HistoryPoint[]): Promise<number> {
  const byDay = new Map<string, HistoryPoint>();
  for (const p of [...points].sort((a, b) => a.at.getTime() - b.at.getTime())) byDay.set(`${p.store}|${p.at.toISOString().slice(0, 10)}`, p);
  const rows = [...byDay.values()].map((p) => ({
    gameId,
    store: p.store,
    kind: "retail" as const,
    source: "itad" as const,
    currency: p.currency,
    priceMinor: p.priceMinor,
    regularMinor: p.regularMinor,
    cutPct: p.cutPct,
    observedAt: p.at,
  }));
  if (rows.length === 0) return 0;
  await db.insert(pricePoints).values(rows).onConflictDoNothing();
  return rows.length;
}

export interface PriceHistory {
  currency: string;
  series: { store: string; kind: "retail" | "keyshop"; points: { at: string; priceMinor: number }[] }[];
}

/** Price points for a game over the last `days`, one series per store, in the currency of its current price. */
export async function getPriceHistory(db: Db, gameId: number, days: number, now: Date = new Date()): Promise<PriceHistory> {
  const price = await getPriceRow(db, gameId);
  const rows = await db
    .select()
    .from(pricePoints)
    .where(and(eq(pricePoints.gameId, gameId), gte(pricePoints.observedAt, new Date(now.getTime() - days * 86_400_000))))
    .orderBy(asc(pricePoints.observedAt));
  const currency = price?.currency ?? rows[0]?.currency ?? "GBP";
  const by = new Map<string, PriceHistory["series"][number]>();
  for (const r of rows) {
    if (r.currency !== currency) continue;
    let s = by.get(r.store);
    if (!s) by.set(r.store, (s = { store: r.store, kind: r.kind as "retail" | "keyshop", points: [] }));
    s.points.push({ at: r.observedAt.toISOString(), priceMinor: r.priceMinor });
  }
  return { currency, series: [...by.values()].sort((a, b) => a.store.localeCompare(b.store)) };
}
