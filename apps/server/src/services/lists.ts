/**
 * Lists you make yourself, and the "best of" lists worked out from your completion scores (which store nothing).
 * Every change is one undoable activity. A deleted game keeps its entries, hidden, so undoing the delete brings them back.
 */
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { LIST_VIEWS, type BestOf, type GameList, type GameListDetail, type GameStatus, type ListEntry, type ListGame, type ListViewMode, type ArtKind } from "@gt/core";
import { changedValues, record, restoreOp, rowKey, toJsonRow, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { artPrefsOf, type GameRow } from "../db/mappers.ts";
import { LIST_COVER_NAME } from "../enrich/custom-art.ts";
import { ConflictError, NotFoundError, ValidationError } from "./errors.ts";

const { games, completions, lists, listItems } = schema;

type ListRow = typeof lists.$inferSelect;
type ItemRow = typeof listItems.$inferSelect;

const MAX_NAME = 120;
const MAX_NOTE = 2000;

function listName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name) throw new ValidationError("Give the list a name.");
  if (name.length > MAX_NAME) throw new ValidationError(`A list name can have at most ${MAX_NAME} characters.`);
  return name;
}

/** Empty means no note. */
function listNote(value: string | null): string | null {
  const note = value?.trim() ?? "";
  if (note.length > MAX_NOTE) throw new ValidationError(`A note can have at most ${MAX_NOTE} characters.`);
  return note || null;
}

const toListGame = (r: GameRow, score: number | null): ListGame => ({
  id: r.id,
  title: r.title,
  status: r.status as GameStatus,
  owned: r.owned,
  releaseYear: r.releaseYear,
  platform: r.platform,
  steamAppId: r.steamAppId,
  artVersion: r.artVersion,
  artKinds: r.artKinds as ArtKind[],
  artPrefs: artPrefsOf(r),
  score,
});

/** The best completion score of each of these games; games never scored are absent. */
async function bestScores(db: Db | Tx, gameIds: number[]): Promise<Map<number, number>> {
  if (!gameIds.length) return new Map();
  const rows = await db
    .select({ gameId: completions.gameId, score: sql<number>`max(${completions.score})::int` })
    .from(completions)
    .where(and(inArray(completions.gameId, gameIds), isNotNull(completions.score)))
    .groupBy(completions.gameId);
  return new Map(rows.map((r) => [r.gameId, r.score]));
}

/** Entries of the games that aren't deleted, in list order; all lists, or one. */
async function visibleItems(db: Db | Tx, listId?: number): Promise<{ item: ItemRow; game: GameRow }[]> {
  return db
    .select({ item: listItems, game: games })
    .from(listItems)
    .innerJoin(games, eq(games.id, listItems.gameId))
    .where(and(isNull(games.deletedAt), listId === undefined ? undefined : eq(listItems.listId, listId)))
    .orderBy(asc(listItems.position), asc(listItems.id));
}

function summaryOf(row: ListRow, entries: { game: GameRow }[], scores: Map<number, number>): GameList {
  // A chosen game counts only while it is on the list and not deleted; otherwise the cover is automatic again.
  const chosen = entries.find((e) => e.game.id === row.coverGameId)?.game;
  return {
    id: row.id,
    name: row.name,
    note: row.note,
    numbered: row.numbered,
    view: LIST_VIEWS.find((v) => v === row.view) ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    gameIds: entries.map((e) => e.game.id),
    covers: entries.slice(0, 4).map((e) => toListGame(e.game, scores.get(e.game.id) ?? null)),
    coverGame: chosen ? toListGame(chosen, scores.get(chosen.id) ?? null) : null,
    coverPicture: row.coverPath && LIST_COVER_NAME.test(row.coverPath) ? row.coverPath : null,
  };
}

export async function listLists(db: Db): Promise<GameList[]> {
  const rows = await db.select().from(lists).orderBy(asc(lists.position), asc(lists.id));
  const entries = await visibleItems(db);
  const byList = new Map<number, typeof entries>();
  for (const e of entries) {
    const own = byList.get(e.item.listId);
    if (own) own.push(e);
    else byList.set(e.item.listId, [e]);
  }
  const coverIds = rows.flatMap((r) => (r.coverGameId == null ? [] : [r.coverGameId]));
  const scores = await bestScores(db, [...coverIds, ...[...byList.values()].flatMap((own) => own.slice(0, 4).map((e) => e.game.id))]);
  return rows.map((r) => summaryOf(r, byList.get(r.id) ?? [], scores));
}

async function requireList(db: Db | Tx, id: number, forUpdate = false): Promise<ListRow> {
  const q = db.select().from(lists).where(eq(lists.id, id));
  const [row] = forUpdate ? await q.for("update") : await q;
  if (!row) throw new NotFoundError("That list doesn't exist (it may have been deleted).");
  return row;
}

async function detailOf(db: Db | Tx, id: number): Promise<GameListDetail> {
  const row = await requireList(db, id);
  const entries = await visibleItems(db, id);
  const scores = await bestScores(db, entries.map((e) => e.game.id));
  const items: ListEntry[] = entries.map((e) => ({ game: toListGame(e.game, scores.get(e.game.id) ?? null), note: e.item.note }));
  return { ...summaryOf(row, entries, scores), items };
}

export const getList = (db: Db, id: number): Promise<GameListDetail> => detailOf(db, id);

/** The games with these ids, in the order asked, without repeats. A deleted or unknown one is an error. */
async function requireGames(tx: Tx, gameIds: number[]): Promise<{ id: number; title: string }[]> {
  const ids = [...new Set(gameIds)];
  if (!ids.length) return [];
  const rows = await tx.select({ id: games.id, title: games.title }).from(games).where(and(inArray(games.id, ids), isNull(games.deletedAt)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => {
    const game = byId.get(id);
    if (!game) throw new NotFoundError("That game doesn't exist (it may have been deleted).");
    return game;
  });
}

const touch = (tx: Tx, id: number) => tx.update(lists).set({ updatedAt: new Date() }).where(eq(lists.id, id));

const what = (added: { title: string }[]) => (added.length === 1 ? added[0]!.title : `${added.length} games`);

export async function createList(
  db: Db,
  input: { name: string; note?: string | null; numbered?: boolean; gameIds?: number[] },
  source: ActivitySource,
): Promise<Mutation<GameListDetail>> {
  const name = listName(input.name);
  const note = listNote(input.note ?? null);
  return db.transaction(async (tx) => {
    const chosen = await requireGames(tx, input.gameIds ?? []);
    const [last] = await tx.select({ max: sql<number>`coalesce(max(${lists.position}), 0)::int` }).from(lists);
    const [row] = await tx.insert(lists).values({ name, note, numbered: input.numbered ?? false, position: last!.max + 1 }).returning();
    const items = chosen.length
      ? await tx.insert(listItems).values(chosen.map((g, i) => ({ listId: row!.id, gameId: g.id, position: i + 1 }))).returning()
      : [];
    const activityId = await record(tx, {
      action: "list.create",
      summary: chosen.length ? `Made the list ${name} with ${what(chosen)}` : `Made the list ${name}`,
      undo: [{ op: "delete", table: "lists", id: row!.id }, ...items.map((i): UndoOp => ({ op: "delete", table: "listItems", id: i.id }))],
      source,
      // Undoing whatever created a game must wait, or the game would silently leave the list.
      parents: chosen.map((g) => rowKey("games", g.id)),
    });
    return { result: await detailOf(tx, row!.id), activityId };
  });
}

export async function updateList(
  db: Db,
  id: number,
  patch: { name?: string; note?: string | null; numbered?: boolean },
  source: ActivitySource,
): Promise<Mutation<GameListDetail>> {
  const name = patch.name === undefined ? undefined : listName(patch.name);
  const note = patch.note === undefined ? undefined : listNote(patch.note);
  return db.transaction(async (tx) => {
    const row = await requireList(tx, id, true);
    const changes = changedValues(row, { name, note, numbered: patch.numbered });
    const undo: UndoOp[] = [];
    if (Object.keys(changes).length > 0) {
      undo.push(restoreOp("lists", row, changes));
      await tx.update(lists).set(changes).where(eq(lists.id, id));
    }
    const summary =
      changes.name !== undefined
        ? `Renamed the list ${row.name} to ${changes.name}`
        : changes.numbered !== undefined && changes.note === undefined
          ? `${changes.numbered ? "Numbered" : "Stopped numbering"} the list ${row.name}`
          : `Edited the list ${row.name}`;
    const activityId = await record(tx, { action: "list.update", summary, undo, source });
    return { result: await detailOf(tx, id), activityId };
  });
}

/** A preference, like the view of any page: saved with the list, but not a change to log or undo. */
export async function setListView(db: Db, id: number, view: ListViewMode | null): Promise<GameListDetail> {
  return db.transaction(async (tx) => {
    const row = await requireList(tx, id, true);
    await tx.update(lists).set({ view: view === "list" ? null : view, updatedAt: row.updatedAt }).where(eq(lists.id, id));
    return detailOf(tx, id);
  });
}

/** The cover you chose: the art of a game on the list, a picture of yours (its file name), or null for the mosaic. */
export async function setListCover(db: Db, id: number, cover: { gameId: number } | { picture: string } | null, source: ActivitySource): Promise<Mutation<GameListDetail>> {
  return db.transaction(async (tx) => {
    const gameId = cover && "gameId" in cover ? cover.gameId : null;
    // Also says so when the game isn't on the list.
    const row = gameId == null ? await requireList(tx, id, true) : (await requireItem(tx, id, gameId)).list;
    const changes = changedValues(row, { coverGameId: gameId, coverPath: cover && "picture" in cover ? cover.picture : null });
    const undo: UndoOp[] = [];
    if (Object.keys(changes).length > 0) {
      undo.push(restoreOp("lists", row, changes));
      await tx.update(lists).set(changes).where(eq(lists.id, id));
    }
    const activityId = await record(tx, { action: "list.cover", summary: `Changed the cover of the list ${row.name}`, undo, source });
    return { result: await detailOf(tx, id), activityId };
  });
}

/** The games stay in the tracker; only the list and its entries go. Returns the list as it was. */
export async function deleteList(db: Db, id: number, source: ActivitySource): Promise<Mutation<GameListDetail>> {
  return db.transaction(async (tx) => {
    const row = await requireList(tx, id, true);
    const before = await detailOf(tx, id);
    const items = await tx.select().from(listItems).where(eq(listItems.listId, id));
    await tx.delete(lists).where(eq(lists.id, id)); // entries go with it (cascade)
    const activityId = await record(tx, {
      action: "list.delete",
      summary: `Deleted the list ${row.name}`,
      // Undo applies these in reverse: the list first, then its entries.
      undo: [...items.map((i): UndoOp => ({ op: "insert", table: "listItems", row: toJsonRow(i) })), { op: "insert", table: "lists", row: toJsonRow(row) }],
      source,
    });
    return { result: before, activityId };
  });
}

const sameSet = (a: number[], b: number[]) => a.length === b.length && new Set(a).size === a.length && a.every((x) => b.includes(x));
const STALE = "The list changed while you were reordering it. Try again.";

export async function reorderLists(db: Db, ids: number[], source: ActivitySource): Promise<Mutation<GameList[]>> {
  const activityId = await db.transaction(async (tx) => {
    const rows = await tx.select().from(lists).orderBy(asc(lists.position), asc(lists.id)).for("update");
    if (!sameSet(ids, rows.map((r) => r.id))) throw new ConflictError("Your lists changed while you were reordering them. Try again.");
    const byId = new Map(rows.map((r) => [r.id, r]));
    const undo: UndoOp[] = [];
    for (const [i, id] of ids.entries()) {
      const row = byId.get(id)!;
      if (row.position === i + 1) continue;
      undo.push(restoreOp("lists", row, { position: row.position }));
      await tx.update(lists).set({ position: i + 1, updatedAt: row.updatedAt }).where(eq(lists.id, id));
    }
    return record(tx, { action: "list.reorder", summary: "Reordered your lists", undo, source });
  });
  return { result: await listLists(db), activityId };
}

/** Add one or several games to the end of a list. Games already on it are skipped. */
export async function addListGames(db: Db, listId: number, gameIds: number[], source: ActivitySource): Promise<Mutation<GameListDetail>> {
  return db.transaction(async (tx) => {
    const list = await requireList(tx, listId, true);
    const chosen = await requireGames(tx, gameIds);
    const have = await tx.select({ gameId: listItems.gameId, position: listItems.position }).from(listItems).where(eq(listItems.listId, listId));
    const on = new Set(have.map((h) => h.gameId));
    const fresh = chosen.filter((g) => !on.has(g.id));
    if (!fresh.length) {
      throw new ConflictError(chosen.length === 1 ? `${chosen[0]!.title} is already on ${list.name}.` : `Those games are already on ${list.name}.`);
    }
    const end = Math.max(0, ...have.map((h) => h.position));
    const items = await tx
      .insert(listItems)
      .values(fresh.map((g, i) => ({ listId, gameId: g.id, position: end + i + 1 })))
      .returning();
    await touch(tx, listId);
    const activityId = await record(tx, {
      action: "list.add",
      summary: `Added ${what(fresh)} to the list ${list.name}`,
      undo: items.map((i) => ({ op: "delete", table: "listItems", id: i.id })),
      source,
      parents: [rowKey("lists", listId), ...fresh.map((g) => rowKey("games", g.id))],
    });
    return { result: await detailOf(tx, listId), activityId };
  });
}

async function requireItem(tx: Tx, listId: number, gameId: number): Promise<{ list: ListRow; item: ItemRow; title: string }> {
  const list = await requireList(tx, listId, true);
  const [r] = await tx
    .select({ item: listItems, title: games.title })
    .from(listItems)
    .innerJoin(games, eq(games.id, listItems.gameId))
    .where(and(eq(listItems.listId, listId), eq(listItems.gameId, gameId), isNull(games.deletedAt)));
  if (!r) throw new NotFoundError("That game isn't on this list.");
  return { list, ...r };
}

export async function removeListGame(db: Db, listId: number, gameId: number, source: ActivitySource): Promise<Mutation<GameListDetail>> {
  return db.transaction(async (tx) => {
    const { list, item, title } = await requireItem(tx, listId, gameId);
    await tx.delete(listItems).where(eq(listItems.id, item.id));
    await touch(tx, listId);
    const activityId = await record(tx, {
      action: "list.remove",
      summary: `Removed ${title} from the list ${list.name}`,
      undo: [{ op: "insert", table: "listItems", row: toJsonRow(item) }],
      source,
      parents: [rowKey("lists", listId)],
    });
    return { result: await detailOf(tx, listId), activityId };
  });
}

/** Take one or several games off a list, as one undoable change. Games that aren't on it are skipped. */
export async function removeListGames(db: Db, listId: number, gameIds: number[], source: ActivitySource): Promise<Mutation<GameListDetail>> {
  return db.transaction(async (tx) => {
    const list = await requireList(tx, listId, true);
    const chosen = await requireGames(tx, gameIds);
    const have = await tx.select().from(listItems).where(eq(listItems.listId, listId));
    const byGame = new Map(have.map((h) => [h.gameId, h]));
    const on = chosen.filter((g) => byGame.has(g.id));
    if (!on.length) {
      throw new NotFoundError(chosen.length === 1 ? `${chosen[0]!.title} isn't on ${list.name}.` : `Those games aren't on ${list.name}.`);
    }
    const items = on.map((g) => byGame.get(g.id)!);
    await tx.delete(listItems).where(inArray(listItems.id, items.map((i) => i.id)));
    await touch(tx, listId);
    const activityId = await record(tx, {
      action: "list.remove",
      summary: `Removed ${what(on)} from the list ${list.name}`,
      undo: items.map((i) => ({ op: "insert", table: "listItems", row: toJsonRow(i) })),
      source,
      parents: [rowKey("lists", listId)],
    });
    return { result: await detailOf(tx, listId), activityId };
  });
}

/** `gameIds` is every game shown on the list, in the new order. Entries of deleted games keep their places. */
export async function reorderListGames(db: Db, listId: number, gameIds: number[], source: ActivitySource): Promise<Mutation<GameListDetail>> {
  return db.transaction(async (tx) => {
    const list = await requireList(tx, listId, true);
    const shown = (await visibleItems(tx, listId)).map((e) => e.item);
    if (!sameSet(gameIds, shown.map((i) => i.gameId))) throw new ConflictError(STALE);
    const all = await tx.select().from(listItems).where(eq(listItems.listId, listId)).orderBy(asc(listItems.position), asc(listItems.id));
    const byGame = new Map(shown.map((i) => [i.gameId, i]));
    const queue = gameIds.map((id) => byGame.get(id)!);
    const visible = new Set(shown.map((i) => i.id));
    const next = all.map((i) => (visible.has(i.id) ? queue.shift()! : i));
    const undo: UndoOp[] = [];
    for (const [i, item] of next.entries()) {
      if (item.position === i + 1) continue;
      undo.push(restoreOp("listItems", item, { position: item.position }));
      await tx.update(listItems).set({ position: i + 1 }).where(eq(listItems.id, item.id));
    }
    if (undo.length) await touch(tx, listId);
    const activityId = await record(tx, {
      action: "list.itemsReorder",
      summary: `Reordered the list ${list.name}`,
      undo,
      source,
      parents: [rowKey("lists", listId)],
    });
    return { result: await detailOf(tx, listId), activityId };
  });
}

export async function updateListEntry(db: Db, listId: number, gameId: number, patch: { note: string | null }, source: ActivitySource): Promise<Mutation<GameListDetail>> {
  const note = listNote(patch.note);
  return db.transaction(async (tx) => {
    const { list, item, title } = await requireItem(tx, listId, gameId);
    const undo: UndoOp[] = [];
    if (note !== item.note) {
      undo.push(restoreOp("listItems", item, { note: item.note }));
      await tx.update(listItems).set({ note }).where(eq(listItems.id, item.id));
      await touch(tx, listId);
    }
    const activityId = await record(tx, {
      action: "list.itemUpdate",
      summary: `Changed the note on ${title} in the list ${list.name}`,
      undo,
      source,
      parents: [rowKey("lists", listId)],
    });
    return { result: await detailOf(tx, listId), activityId };
  });
}

const genreNames = (g: Pick<GameRow, "genre" | "genres">): string[] =>
  [...(g.genres ?? []), g.genre].map((n) => n?.trim() ?? "").filter(Boolean);

/**
 * Your best-scored games, from your own completion scores only: each game once with its best score among the finishes of
 * that year (or ever), highest first; equal scores put the newest finish first. Unscored games are left out.
 */
export async function bestOf(db: Db, opts: { year?: number; genre?: string; limit?: number } = {}): Promise<BestOf> {
  const rows = await db
    .select({ game: games, score: completions.score, completedOn: completions.completedOn })
    .from(completions)
    .innerJoin(games, eq(games.id, completions.gameId))
    .where(and(isNull(games.deletedAt), isNotNull(completions.score)));

  const years = new Set<number>();
  const genres = new Map<string, string>();
  const wanted = opts.genre?.trim().toLowerCase();
  const best = new Map<number, { game: GameRow; score: number; completedOn: string }>();
  const ever = new Map<number, number>();
  for (const { game, score, completedOn } of rows) {
    const s = score!;
    const year = Number(completedOn.slice(0, 4));
    years.add(year);
    const names = genreNames(game);
    for (const n of names) if (!genres.has(n.toLowerCase())) genres.set(n.toLowerCase(), n);
    ever.set(game.id, Math.max(s, ever.get(game.id) ?? 0));
    if (opts.year !== undefined && year !== opts.year) continue;
    if (wanted && !names.some((n) => n.toLowerCase() === wanted)) continue;
    const have = best.get(game.id);
    if (!have || s > have.score || (s === have.score && completedOn > have.completedOn)) best.set(game.id, { game, score: s, completedOn });
  }
  const items = [...best.values()]
    .sort((a, b) => b.score - a.score || b.completedOn.localeCompare(a.completedOn) || a.game.title.localeCompare(b.game.title))
    .slice(0, opts.limit ?? 10)
    .map((b) => ({ game: toListGame(b.game, ever.get(b.game.id) ?? null), score: b.score, completedOn: b.completedOn }));
  return {
    year: opts.year ?? null,
    genre: (wanted && (genres.get(wanted) ?? opts.genre!.trim())) || null,
    items,
    years: [...years].sort((a, b) => b - a),
    genres: [...genres.values()].sort((a, b) => a.localeCompare(b)),
  };
}
