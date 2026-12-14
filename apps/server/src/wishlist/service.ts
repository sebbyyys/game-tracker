import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { titleKey, type ArtKind, type ArtStatus } from "@gt/core";
import { record, toJsonRow, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { toGame } from "../db/mappers.ts";
import * as schema from "../db/schema.ts";
import { insertGame, requireGameRow } from "../services/games.ts";
import { ConflictError, ValidationError } from "../services/errors.ts";
import { isDlcType, mapPlatform, type IgdbGame } from "./igdb.ts";

const { games, gamePrices } = schema;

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
}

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
    platform: g.platform,
    priority: g.priority as "High" | "Medium" | "Low" | null,
    addedOn: g.addedOn,
    hltbMainMin: g.hltbMainMin,
    igdbId: g.igdbId,
    steamAppId: g.steamAppId,
    artStatus: g.artStatus as ArtStatus | null,
    artVersion: g.artVersion,
    artKinds: g.artKinds as ArtKind[],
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
    const { row, undo } = await insertGame(tx, {
      title,
      status: "backlog",
      owned: false,
      addedOn: today,
      type: igdb && isDlcType(igdb.gameType) ? "DLC" : "Game",
      releaseYear: input.year ?? igdb?.year ?? null,
      platform: input.platform !== undefined ? input.platform : igdb ? mapPlatform(igdb.platforms) : null,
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

/** Save a checked price, keeping any manual override. */
export async function savePriceCheck(db: Db, gameId: number, q: import("./prices.ts").PriceQuote | null): Promise<PriceRow> {
  const set = q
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
    : { currentMinor: null, regularMinor: null, cutPct: null, store: null, url: null, source: null };
  const now = new Date();
  const [row] = await db
    .insert(gamePrices)
    .values({ gameId, ...set, checkedAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: gamePrices.gameId, set: { ...set, checkedAt: now, updatedAt: now } })
    .returning();
  return row!;
}
