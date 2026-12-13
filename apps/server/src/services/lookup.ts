/**
 * HLTB lookup list: names waiting for times, then promoted into the backlog.
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { titleKey, type Game, type LookupItem, type LookupStatus, type Priority } from "@gt/core";
import { changedValues, record, restoreOp, toJsonRow, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import {
  lookupInsertValues,
  lookupPatchValues,
  toGame,
  toLookupItem,
  v,
  type LookupInput,
  type LookupPatch,
  type LookupRow,
} from "../db/mappers.ts";
import { ConflictError, NotFoundError, ValidationError } from "./errors.ts";
import { insertGame } from "./games.ts";

const { lookupItems, games } = schema;

async function requireLookup(tx: Tx, id: number): Promise<LookupRow> {
  const [row] = await tx.select().from(lookupItems).where(eq(lookupItems.id, id)).for("update");
  if (!row) throw new NotFoundError("That lookup item doesn't exist.");
  return row;
}

export async function listLookup(db: Db, filter: { status?: LookupStatus | LookupStatus[] } = {}): Promise<LookupItem[]> {
  const status = filter.status === undefined ? undefined : Array.isArray(filter.status) ? filter.status : [filter.status];
  const rows = await db
    .select()
    .from(lookupItems)
    .where(status ? inArray(lookupItems.status, status) : undefined)
    .orderBy(asc(lookupItems.id));
  return rows.map(toLookupItem);
}

export async function getLookup(db: Db, id: number): Promise<LookupItem> {
  const [row] = await db.select().from(lookupItems).where(eq(lookupItems.id, id));
  if (!row) throw new NotFoundError("That lookup item doesn't exist.");
  return toLookupItem(row);
}

/** Add one or more names (e.g. a pasted list). One activity for the batch. */
export async function createLookupItems(
  db: Db,
  inputs: LookupInput[],
  source: ActivitySource,
): Promise<Mutation<LookupItem[]>> {
  if (inputs.length === 0) throw new ValidationError("Add at least one name.");
  const values = inputs.map(lookupInsertValues);
  return db.transaction(async (tx) => {
    const rows = await tx.insert(lookupItems).values(values).returning();
    const first = rows[0]!;
    const activityId = await record(tx, {
      action: "lookup.create",
      summary: rows.length === 1 ? `Added ${first.name} to the lookup list` : `Added ${rows.length} names to the lookup list`,
      undo: rows.map((r): UndoOp => ({ op: "delete", table: "lookupItems", id: r.id })),
      source,
    });
    return { result: rows.map(toLookupItem), activityId };
  });
}

export async function createLookup(db: Db, input: LookupInput, source: ActivitySource): Promise<Mutation<LookupItem>> {
  const { result, activityId } = await createLookupItems(db, [input], source);
  return { result: result[0]!, activityId };
}

async function patchLookup(
  tx: Tx,
  row: LookupRow,
  values: Partial<typeof lookupItems.$inferInsert>,
  undo: UndoOp[],
): Promise<LookupRow> {
  const changes = changedValues(row, values);
  if (Object.keys(changes).length === 0) return row;
  undo.push(restoreOp("lookupItems", row, changes));
  const [u] = await tx.update(lookupItems).set(changes).where(eq(lookupItems.id, row.id)).returning();
  return u!;
}

export async function updateLookup(
  db: Db,
  id: number,
  patch: LookupPatch,
  source: ActivitySource,
): Promise<Mutation<LookupItem>> {
  const values = lookupPatchValues(patch);
  return db.transaction(async (tx) => {
    const row = await requireLookup(tx, id);
    const undo: UndoOp[] = [];
    const updated = await patchLookup(tx, row, values, undo);
    const activityId = await record(tx, { action: "lookup.update", summary: `Edited lookup item ${updated.name}`, undo, source });
    return { result: toLookupItem(updated), activityId };
  });
}

export async function deleteLookup(db: Db, id: number, source: ActivitySource): Promise<Mutation<LookupItem>> {
  return db.transaction(async (tx) => {
    const row = await requireLookup(tx, id);
    await tx.delete(lookupItems).where(eq(lookupItems.id, id));
    const activityId = await record(tx, {
      action: "lookup.delete",
      summary: `Removed ${row.name} from the lookup list`,
      undo: [{ op: "insert", table: "lookupItems", row: toJsonRow(row) }],
      source,
    });
    return { result: toLookupItem(row), activityId };
  });
}

export interface FillLookupInput {
  hltbMainMin: number | null;
  hltbExtraMin: number | null;
  hltb100Min: number | null;
  matchedAs?: string | null;
  matchPct?: number | null;
  hltbUrl?: string | null;
}

/** Store HLTB times for an item; status becomes Filled. */
export async function fillLookup(
  db: Db,
  id: number,
  input: FillLookupInput,
  source: ActivitySource,
): Promise<Mutation<LookupItem>> {
  const values = {
    ...lookupPatchValues({
      hltbMainMin: input.hltbMainMin ?? null,
      hltbExtraMin: input.hltbExtraMin ?? null,
      hltb100Min: input.hltb100Min ?? null,
      matchedAs: input.matchedAs,
      matchPct: input.matchPct,
      hltbUrl: input.hltbUrl,
    }),
    status: "Filled",
  };
  return db.transaction(async (tx) => {
    const row = await requireLookup(tx, id);
    const undo: UndoOp[] = [];
    const updated = await patchLookup(tx, row, values, undo);
    const activityId = await record(tx, {
      action: "lookup.fill",
      summary: `Filled HLTB times for ${updated.name}`,
      undo,
      source,
    });
    return { result: toLookupItem(updated), activityId };
  });
}

export interface PromoteLookupInput {
  releaseYear?: number | null;
  platform?: string | null;
  owned?: boolean;
  priority?: Priority | null;
  /** Used as the new game's addedOn. */
  today?: string;
}

export interface PromoteResult {
  /** True if a game with the same title already existed; the item was linked to it instead. */
  duplicate: boolean;
  game: Game;
  item: LookupItem;
}

/**
 * Move a lookup item into the backlog. If a (non-deleted) game with the same title key already exists,
 * the item is marked Duplicate and linked to it instead.
 */
export async function promoteLookup(
  db: Db,
  id: number,
  input: PromoteLookupInput,
  source: ActivitySource,
): Promise<Mutation<PromoteResult>> {
  const addedOn = input.today === undefined ? undefined : (v.date(input.today, "Today") as string);
  return db.transaction(async (tx) => {
    const row = await requireLookup(tx, id);
    if (row.status === "Added" && row.gameId != null) {
      const [linked] = await tx
        .select({ id: games.id })
        .from(games)
        .where(and(eq(games.id, row.gameId), isNull(games.deletedAt)));
      if (linked) throw new ConflictError("This item is already in the backlog.");
    }
    const title = row.matchedAs?.trim() || row.name;
    const undo: UndoOp[] = [];
    const [existing] = await tx
      .select()
      .from(games)
      .where(and(eq(games.titleKey, titleKey(title)), isNull(games.deletedAt)))
      .orderBy(asc(games.id))
      .limit(1);
    if (existing) {
      if (row.status === "Duplicate" && row.gameId === existing.id) {
        throw new ConflictError(`This item is already marked as a duplicate of ${existing.title}.`);
      }
      // Hermes found the exact HLTB page: give it to the existing game if it has none yet.
      let game = existing;
      if (row.hltbUrl && !existing.hltbUrl) {
        undo.push(restoreOp("games", existing, { hltbUrl: row.hltbUrl }));
        [game] = (await tx.update(games).set({ hltbUrl: row.hltbUrl }).where(eq(games.id, existing.id)).returning()) as [typeof existing];
      }
      const updated = await patchLookup(tx, row, { status: "Duplicate", gameId: existing.id }, undo);
      const activityId = await record(tx, {
        action: "lookup.promote",
        summary: `${existing.title} is already in the tracker`,
        undo,
        source,
      });
      return { result: { duplicate: true, game: toGame(game), item: toLookupItem(updated) }, activityId };
    }
    const created = await insertGame(tx, {
      title,
      releaseYear: input.releaseYear,
      platform: input.platform,
      owned: input.owned,
      priority: input.priority,
      hltbMainMin: row.hltbMainMin,
      hltbExtraMin: row.hltbExtraMin,
      hltb100Min: row.hltb100Min,
      hltbUrl: row.hltbUrl,
      addedOn,
      status: "backlog",
      origin: "backlog",
    });
    undo.push(...created.undo);
    const updated = await patchLookup(tx, row, { status: "Added", gameId: created.row.id }, undo);
    const activityId = await record(tx, {
      action: "lookup.promote",
      summary: `Added ${created.row.title} to the backlog`,
      undo,
      source,
    });
    return { result: { duplicate: false, game: toGame(created.row), item: toLookupItem(updated) }, activityId };
  });
}
