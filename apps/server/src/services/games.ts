import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { clearedFields, mergeSkip } from "../db/skip.ts";
import { editTags, normalizeTags, type Achievement, type Completion, type Game, type GameStatus, type Playthrough, type RunNote } from "@gt/core";
import { changedValues, record, restoreOp, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import {
  bulkGamePatchValues,
  gameInsertValues,
  gamePatchValues,
  toAchievement,
  toCompletion,
  toGame,
  toPlaySession,
  toPlaythrough,
  toRunNote,
  type BulkGamePatch,
  type GameInput,
  type GamePatch,
  type GameRow,
  type PlaySession,
} from "../db/mappers.ts";
import { firstPlayed } from "../import/steam-licences.ts";
import { bulkEditSummary, editSummary, inBrackets, wishlistedSince } from "./edit-words.ts";
import { pairPrice } from "./price.ts";
import { getSettings } from "./settings.ts";
import { NotFoundError, ValidationError } from "./errors.ts";

const { games, playthroughs, playSessions, runNotes, completions, achievements } = schema;

export interface PlaythroughDetail extends Playthrough {
  /** Newest first. */
  sessions: PlaySession[];
  /** Your notes and the Area history, oldest first. */
  journal: RunNote[];
}

export interface GameDetail {
  game: Game;
  /** Active playthrough first, then newest first. */
  playthroughs: PlaythroughDetail[];
  /** Newest first. */
  completions: Completion[];
  achievements: Achievement[];
}

export interface GameFilter {
  status?: GameStatus | GameStatus[];
  ids?: number[];
  includeDeleted?: boolean;
}

/** Load a non-deleted game row or throw NotFoundError. */
export async function requireGameRow(tx: Tx | Db, id: number, forUpdate = false): Promise<GameRow> {
  const q = tx
    .select()
    .from(games)
    .where(and(eq(games.id, id), isNull(games.deletedAt)));
  const [row] = forUpdate ? await q.for("update") : await q;
  if (!row) throw new NotFoundError("That game doesn't exist (it may have been deleted).");
  return row;
}

export async function listGames(db: Db, filter: GameFilter = {}): Promise<Game[]> {
  const conds = [];
  if (!filter.includeDeleted) conds.push(isNull(games.deletedAt));
  if (filter.status !== undefined) {
    const list = Array.isArray(filter.status) ? filter.status : [filter.status];
    conds.push(inArray(games.status, list));
  }
  if (filter.ids !== undefined) {
    if (filter.ids.length === 0) return [];
    conds.push(inArray(games.id, filter.ids));
  }
  const rows = await db
    .select()
    .from(games)
    .where(and(...conds))
    .orderBy(asc(games.titleKey), asc(games.id));
  return rows.map(toGame);
}

export interface Counts {
  backlog: number;
  playing: number;
  completed: number;
  lookupPending: number;
  wishlist: number;
}

/** The sidebar numbers: games per status (deleted ones excluded) and lookup items still waiting for times, plus the live wishlist (backlog, not owned). */
export async function getCounts(db: Db): Promise<Counts> {
  const [byStatus, pending, wish] = await Promise.all([
    db.select({ status: games.status, n: sql<number>`count(*)::int` }).from(games).where(isNull(games.deletedAt)).groupBy(games.status),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.lookupItems).where(eq(schema.lookupItems.status, "Pending")),
    db.select({ n: sql<number>`count(*)::int` }).from(games).where(and(isNull(games.deletedAt), eq(games.status, "backlog"), eq(games.owned, false))),
  ]);
  const n = (s: string) => byStatus.find((r) => r.status === s)?.n ?? 0;
  return { backlog: n("backlog"), playing: n("playing"), completed: n("completed"), lookupPending: pending[0]?.n ?? 0, wishlist: wish[0]?.n ?? 0 };
}

export async function getGame(db: Db | Tx, id: number): Promise<GameDetail> {
  const g = await requireGameRow(db, id);
  const pts = await db
    .select()
    .from(playthroughs)
    .where(eq(playthroughs.gameId, id))
    .orderBy(desc(playthroughs.active), sql`${playthroughs.startedOn} desc nulls last`, desc(playthroughs.id));
  const sessions = pts.length
    ? await db
        .select()
        .from(playSessions)
        .where(
          inArray(
            playSessions.playthroughId,
            pts.map((p) => p.id),
          ),
        )
        .orderBy(desc(playSessions.playedOn), desc(playSessions.id))
    : [];
  const notes = pts.length
    ? await db
        .select()
        .from(runNotes)
        .where(
          inArray(
            runNotes.playthroughId,
            pts.map((p) => p.id),
          ),
        )
        .orderBy(asc(runNotes.notedOn), asc(runNotes.id))
    : [];
  const comps = await db
    .select()
    .from(completions)
    .where(eq(completions.gameId, id))
    .orderBy(desc(completions.completedOn), desc(completions.id));
  const achs = await db.select().from(achievements).where(eq(achievements.gameId, id)).orderBy(asc(achievements.id));
  return {
    game: toGame(g),
    playthroughs: pts.map((p) => ({
      ...toPlaythrough(p),
      sessions: sessions.filter((s) => s.playthroughId === p.id).map(toPlaySession),
      journal: notes.filter((n) => n.playthroughId === p.id).map(toRunNote),
    })),
    completions: comps.map(toCompletion),
    achievements: achs.map(toAchievement),
  };
}

/** Insert a game inside an existing transaction; returns the row and its undo ops. Used by createGame and promoteLookup. */
export async function insertGame(tx: Tx, input: GameInput): Promise<{ row: GameRow; undo: UndoOp[] }> {
  const values = gameInsertValues(input);
  await pairPrice(tx, values);
  values.status ??= "backlog";
  values.origin ??= "backlog";
  // A new game that names no platform gets your default one. An explicit null stays empty, so the details lookup leaves it.
  const fallback = (await getSettings(tx)).defaultPlatform;
  if (fallback) {
    if (input.platform === null) values.detailsSkip = ["platform"];
    else values.platform ??= fallback;
  }
  const [row] = await tx.insert(games).values(values).returning();
  const undo: UndoOp[] = [{ op: "delete", table: "games", id: row!.id }];
  if (row!.status === "playing") {
    // Keep the invariant "a playing game has an active playthrough".
    const [pt] = await tx
      .insert(playthroughs)
      .values({ gameId: row!.id, startedOn: row!.addedOn })
      .returning({ id: playthroughs.id });
    undo.push({ op: "delete", table: "playthroughs", id: pt!.id });
  }
  return { row: row!, undo };
}

const CREATE_WORDS: Record<GameStatus, string> = {
  backlog: "to the backlog",
  playing: "as playing",
  completed: "as completed",
};

export async function createGame(db: Db, input: GameInput, source: ActivitySource): Promise<Mutation<Game>> {
  return db.transaction(async (tx) => {
    const { row, undo } = await insertGame(tx, input);
    const activityId = await record(tx, {
      action: "game.create",
      summary: `Added ${row.title} ${CREATE_WORDS[row.status as GameStatus]}`,
      undo,
      source,
    });
    return { result: toGame(row), activityId };
  });
}

/**
 * A game that becomes owned moves its `addedOn` from the day you wanted it to the day you got it: today, or the day you
 * first played it (`firstPlayedOn`) if that is earlier. A game that has left the backlog keeps a date later than that.
 * Left alone when the same change sets it. Written into `changes`, so the one Undo puts both back. Every such path goes
 * through here.
 */
export function gotFromWishlist(row: GameRow, changes: Partial<GameRow>, today: string, firstPlayedOn: string | undefined, dateGiven = false): void {
  if (changes.owned !== true || dateGiven) return;
  const on = firstPlayedOn && firstPlayedOn < today ? firstPlayedOn : today;
  if (row.status !== "backlog" && row.addedOn && row.addedOn >= on) return;
  if (row.addedOn !== on) changes.addedOn = on;
}

export async function updateGame(db: Db, id: number, patch: GamePatch, source: ActivitySource, today: string): Promise<Mutation<Game>> {
  return db.transaction(async (tx) => {
    const row = await requireGameRow(tx, id, true);
    const values = gamePatchValues(patch);
    await pairPrice(tx, values, row);
    const changes: Partial<GameRow> = changedValues(row, values);
    const played = await firstPlayed(tx, changes.owned === true ? [id] : []);
    gotFromWishlist(row, changes, today, played.get(id), patch.addedOn !== undefined);
    // A corrected title deserves another art lookup if the last one found nothing.
    if (changes.title !== undefined && (row.artStatus === "not_found" || row.artStatus === "error") && row.steamAppId == null) {
      changes.artStatus = null;
    }
    let updated = row;
    const undo: UndoOp[] = [];
    const cleared = clearedFields(row, changes);
    // A year typed against the exact date: your word on when it comes out, so a lookup must not move the date any more.
    if (changes.releaseYear != null && row.releaseDate && Number(row.releaseDate.slice(0, 4)) !== changes.releaseYear) cleared.push("releaseDate");
    if (cleared.length) changes.detailsSkip = mergeSkip(row.detailsSkip, cleared);
    // A new target starts over: the next price at or below it alerts again.
    if (changes.priceTargetMinor !== undefined) changes.priceAlertedMinor = null;
    if (changes.releaseDate !== undefined && row.releaseNotifiedAt) changes.releaseNotifiedAt = null;
    if (Object.keys(changes).length > 0) {
      undo.push(restoreOp("games", row, changes));
      [updated] = (await tx.update(games).set(changes).where(eq(games.id, id)).returning()) as [GameRow];
    }
    const art = Object.keys(changes).length > 0 && Object.keys(changes).every((k) => k === "coverFocus" || k === "bannerFocus");
    const activityId = await record(tx, { action: "game.update", summary: art ? `Moved the picture focus of ${updated.title}` : editSummary("games", updated.title, row, changes, `Edited ${updated.title}`), undo, source });
    return { result: toGame(updated), activityId };
  });
}

/** Soft delete. Children stay in the database but are excluded from every read. */
export async function deleteGame(db: Db, id: number, source: ActivitySource): Promise<Mutation<Game>> {
  return db.transaction(async (tx) => {
    const row = await requireGameRow(tx, id, true);
    await tx.update(games).set({ deletedAt: new Date() }).where(eq(games.id, id));
    const activityId = await record(tx, {
      action: "game.delete",
      summary: `Deleted ${row.title}`,
      undo: [{ op: "undelete", table: "games", id }],
      source,
    });
    return { result: toGame(row), activityId };
  });
}

/**
 * Soft-delete several games at once (same effect as {@link deleteGame} on each); one activity whose undo
 * restores exactly the games deleted here. Unknown or already-deleted ids are ignored and reported.
 */
export async function bulkDeleteGames(
  db: Db,
  ids: number[],
  source: ActivitySource,
): Promise<Mutation<{ count: number; ignored: number[] }>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) throw new ValidationError("Select at least one game.");
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: games.id, title: games.title })
      .from(games)
      .where(and(inArray(games.id, unique), isNull(games.deletedAt)))
      .orderBy(asc(games.id))
      .for("update");
    const found = new Set(rows.map((r) => r.id));
    const ignored = unique.filter((id) => !found.has(id));
    if (rows.length === 0) throw new NotFoundError("None of the selected games exist any more.");
    await tx
      .update(games)
      .set({ deletedAt: new Date() })
      .where(inArray(games.id, rows.map((r) => r.id)));
    const activityId = await record(tx, {
      action: "game.bulkDelete",
      summary: `Deleted ${rows.length} ${rows.length === 1 ? "game" : "games"}`,
      undo: rows.map((r) => ({ op: "undelete" as const, table: "games" as const, id: r.id })),
      source,
    });
    return { result: { count: rows.length, ignored }, activityId };
  });
}

/** Apply the same patch to several games; one activity for the whole edit. */
export async function bulkUpdateGames(
  db: Db,
  ids: number[],
  patch: BulkGamePatch,
  source: ActivitySource,
  today: string,
): Promise<Mutation<Game[]>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) throw new ValidationError("Select at least one game.");
  const values = bulkGamePatchValues(patch);
  const add = patch.addTags ?? [];
  const remove = patch.removeTags ?? [];
  const tagging = add.length > 0 || remove.length > 0;
  if (Object.keys(values).length === 0 && !tagging) throw new ValidationError("Choose at least one field to change.");
  if (tagging) tagsOrFail(() => normalizeTags(add));
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(games)
      .where(and(inArray(games.id, unique), isNull(games.deletedAt)))
      .for("update");
    if (rows.length !== unique.length) throw new NotFoundError("Some of the selected games no longer exist.");
    const undo: UndoOp[] = [];
    const result: Game[] = [];
    const played = await firstPlayed(tx, values.owned === true ? rows.filter((r) => !r.owned).map((r) => r.id) : []);
    let since = "";
    for (const row of rows.sort((a, b) => a.id - b.id)) {
      const rowValues = tagging ? { ...values, tags: tagsOrFail(() => editTags(row.tags, add, remove)) } : values;
      const changes: Record<string, unknown> = changedValues(row, rowValues);
      gotFromWishlist(row, changes, today, played.get(row.id));
      // With one game the log can name the day it was wanted; "5 games" can't.
      if (rows.length === 1) since = wishlistedSince(row, changes);
      const cleared = clearedFields(row, changes);
      if (cleared.length) changes.detailsSkip = mergeSkip(row.detailsSkip, cleared);
      if (Object.keys(changes).length === 0) {
        result.push(toGame(row));
        continue;
      }
      undo.push(restoreOp("games", row, changes));
      const [u] = await tx.update(games).set(changes).where(eq(games.id, row.id)).returning();
      result.push(toGame(u!));
    }
    const whom = result.length === 1 ? result[0]!.title : `${unique.length} games`;
    const activityId = await record(tx, {
      action: "game.bulkUpdate",
      summary: bulkEditSummary(values, add, remove, whom) + inBrackets(since),
      undo,
      source,
    });
    return { result, activityId };
  });
}

/** core/editTags / normalizeTags with their message turned into a 400. */
function tagsOrFail(f: () => string[]): string[] {
  try {
    return f();
  } catch (e) {
    throw new ValidationError((e as Error).message);
  }
}
