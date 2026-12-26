import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Achievement } from "@gt/core";
import { changedValues, record, restoreOp, rowKey, toJsonRow, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import {
  achievementInsertValues,
  achievementPatchValues,
  toAchievement,
  type AchievementInput,
  type AchievementPatch,
  type AchievementRow,
  type GameRow,
} from "../db/mappers.ts";
import { NotFoundError, ValidationError } from "./errors.ts";
import { requireGameRow } from "./games.ts";

const { achievements, games } = schema;

async function requireAchievement(tx: Tx, id: number): Promise<{ a: AchievementRow; game: GameRow }> {
  const [r] = await tx
    .select({ a: achievements, game: games })
    .from(achievements)
    .innerJoin(games, eq(games.id, achievements.gameId))
    .where(and(eq(achievements.id, id), isNull(games.deletedAt)))
    .for("update");
  if (!r) throw new NotFoundError("That achievement doesn't exist.");
  return r;
}

export async function listAchievements(db: Db, gameId: number): Promise<Achievement[]> {
  await requireGameRow(db, gameId);
  const rows = await db.select().from(achievements).where(eq(achievements.gameId, gameId)).orderBy(asc(achievements.id));
  return rows.map(toAchievement);
}

const FUTURE_UNLOCK = "An achievement can't be unlocked in the future.";

export async function createAchievement(
  db: Db,
  gameId: number,
  input: AchievementInput,
  source: ActivitySource,
  today?: string,
): Promise<Mutation<Achievement>> {
  const values = achievementInsertValues(gameId, input);
  if (today && values.unlockedOn && values.unlockedOn > today) throw new ValidationError(FUTURE_UNLOCK);
  if (values.target) values.targetedAt = new Date();
  return db.transaction(async (tx) => {
    const game = await requireGameRow(tx, gameId);
    const [row] = await tx.insert(achievements).values(values).returning();
    const activityId = await record(tx, {
      action: "achievement.create",
      summary: `Added achievement "${row!.name}" to ${game.title}`,
      undo: [{ op: "delete", table: "achievements", id: row!.id }],
      source,
      parents: [rowKey("games", gameId)],
    });
    return { result: toAchievement(row!), activityId };
  });
}

export async function updateAchievement(
  db: Db,
  id: number,
  patch: AchievementPatch,
  source: ActivitySource,
  today?: string,
): Promise<Mutation<Achievement>> {
  const values = achievementPatchValues(patch);
  return db.transaction(async (tx) => {
    const { a, game } = await requireAchievement(tx, id);
    // Only a date being set: an older row that already has a later one can still be edited.
    if (today && values.unlockedOn && values.unlockedOn !== a.unlockedOn && values.unlockedOn > today) throw new ValidationError(FUTURE_UNLOCK);
    if (values.target !== undefined && values.target !== a.target) values.targetedAt = values.target ? new Date() : null;
    const changes = changedValues(a, values);
    const undo: UndoOp[] = [];
    let updated = a;
    if (Object.keys(changes).length > 0) {
      undo.push(restoreOp("achievements", a, changes));
      [updated] = (await tx.update(achievements).set(changes).where(eq(achievements.id, id)).returning()) as [
        AchievementRow,
      ];
    }
    const unlocked = changes.status === "Unlocked";
    const onlyTarget = changes.target !== undefined && !unlocked && Object.keys(changes).every((k) => k === "target" || k === "targetedAt");
    const activityId = await record(tx, {
      action: "achievement.update",
      summary: unlocked
        ? `Unlocked "${updated.name}" in ${game.title}`
        : onlyTarget
          ? `${changes.target ? "Going for" : "No longer going for"} "${updated.name}" in ${game.title}`
          : `Edited achievement "${updated.name}" in ${game.title}`,
      undo,
      source,
    });
    return { result: toAchievement(updated), activityId };
  });
}

export async function deleteAchievement(db: Db, id: number, source: ActivitySource): Promise<Mutation<Achievement>> {
  return db.transaction(async (tx) => {
    const { a, game } = await requireAchievement(tx, id);
    await tx.delete(achievements).where(eq(achievements.id, id));
    const activityId = await record(tx, {
      action: "achievement.delete",
      summary: `Deleted achievement "${a.name}" from ${game.title}`,
      undo: [{ op: "insert", table: "achievements", row: toJsonRow(a) }],
      source,
      parents: [rowKey("games", a.gameId)],
    });
    return { result: toAchievement(a), activityId };
  });
}

/** Delete several achievements at once (hard delete, like {@link deleteAchievement}); one undoable activity re-inserts the full rows. */
export async function bulkDeleteAchievements(
  db: Db,
  ids: number[],
  source: ActivitySource,
): Promise<Mutation<{ count: number; ignored: number[] }>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) throw new ValidationError("Select at least one achievement.");
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ a: achievements })
      .from(achievements)
      .innerJoin(games, eq(games.id, achievements.gameId))
      .where(and(inArray(achievements.id, unique), isNull(games.deletedAt)))
      .orderBy(asc(achievements.id))
      .for("update");
    const found = new Set(rows.map((r) => r.a.id));
    const ignored = unique.filter((id) => !found.has(id));
    if (rows.length === 0) throw new NotFoundError("None of the selected achievements exist any more.");
    await tx.delete(achievements).where(inArray(achievements.id, [...found]));
    const activityId = await record(tx, {
      action: "achievement.bulkDelete",
      summary: `Deleted ${rows.length} ${rows.length === 1 ? "achievement" : "achievements"}`,
      undo: rows.map((r) => ({ op: "insert" as const, table: "achievements" as const, row: toJsonRow(r.a) })),
      source,
      parents: [...new Set(rows.map((r) => rowKey("games", r.a.gameId)))],
    });
    return { result: { count: rows.length, ignored }, activityId };
  });
}

/**
 * Mark (or clear) every achievement of a game as a target. `ids` limits it to some of the game's achievements;
 * `onlyLocked` skips already unlocked ones when setting. One undoable activity.
 */
export async function setGameTargets(
  db: Db,
  gameId: number,
  input: { target: boolean; ids?: number[]; onlyLocked?: boolean },
  source: ActivitySource,
): Promise<Mutation<{ count: number }>> {
  return db.transaction(async (tx) => {
    const game = await requireGameRow(tx, gameId);
    const rows = await tx.select().from(achievements).where(eq(achievements.gameId, gameId)).orderBy(asc(achievements.id)).for("update");
    const only = input.ids ? new Set(input.ids) : null;
    const hit = rows.filter(
      (r) => r.target !== input.target && (!only || only.has(r.id)) && !(input.target && input.onlyLocked && r.status === "Unlocked"),
    );
    if (hit.length === 0) {
      const activityId = await record(tx, { action: "achievement.targets", summary: `No target changes in ${game.title}`, undo: [], source });
      return { result: { count: 0 }, activityId };
    }
    const values = { target: input.target, targetedAt: input.target ? new Date() : null };
    await tx.update(achievements).set(values).where(inArray(achievements.id, hit.map((r) => r.id)));
    const activityId = await record(tx, {
      action: "achievement.targets",
      summary: input.target
        ? `Going for ${hit.length} ${hit.length === 1 ? "achievement" : "achievements"} in ${game.title}`
        : `Cleared ${hit.length} ${hit.length === 1 ? "target" : "targets"} in ${game.title}`,
      undo: hit.map((r) => restoreOp("achievements", r, values)),
      source,
      parents: [rowKey("games", gameId)],
    });
    return { result: { count: hit.length }, activityId };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Bulk import of a pasted or uploaded list (one game)

export interface ImportRowInput {
  name: string;
  description?: string | null;
  hidden?: boolean;
  unlocked?: boolean;
  unlockedOn?: string | null;
  rarityPct?: number | null;
}
export interface ImportListResult {
  created: number;
  updated: number;
  unchanged: number;
}

const nameKey = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Add a list of achievements to a game as hand-added ones. Rows match existing achievements by name (case-insensitive), so importing the
 * same list again changes nothing. An existing achievement only gets a description when it has none; nothing else on it changes.
 * One undoable activity.
 */
export async function importAchievementList(db: Db, gameId: number, rows: ImportRowInput[], source: ActivitySource, today?: string): Promise<Mutation<ImportListResult>> {
  return db.transaction(async (tx) => {
    const game = await requireGameRow(tx, gameId);
    const existing = await tx.select().from(achievements).where(eq(achievements.gameId, gameId)).orderBy(asc(achievements.id)).for("update");
    const byName = new Map<string, AchievementRow>();
    for (const e of existing) if (!byName.has(nameKey(e.name))) byName.set(nameKey(e.name), e);
    const seen = new Set<string>();
    const undo: UndoOp[] = [];
    const result: ImportListResult = { created: 0, updated: 0, unchanged: 0 };
    const now = new Date();
    for (const r of rows) {
      const name = r.name.trim().replace(/\s+/g, " ");
      if (!name) throw new ValidationError("Every row needs a name.");
      const key = nameKey(name);
      if (seen.has(key)) continue;
      seen.add(key);
      const description = r.description?.trim() || null;
      const row = byName.get(key);
      if (row) {
        if (description && !row.description?.trim()) {
          undo.push(restoreOp("achievements", row, { description }));
          await tx.update(achievements).set({ description }).where(eq(achievements.id, row.id));
          result.updated++;
        } else result.unchanged++;
        continue;
      }
      const unlocked = r.unlocked === true || (r.unlockedOn != null && r.unlockedOn !== "");
      const values = achievementInsertValues(gameId, {
        name,
        description,
        status: unlocked ? "Unlocked" : "Locked",
        unlockedOn: unlocked ? r.unlockedOn || null : null,
        rarityPct: r.rarityPct ?? null,
      });
      if (today && values.unlockedOn && values.unlockedOn > today) throw new ValidationError(`${FUTURE_UNLOCK} Check "${name}".`);
      const [created] = await tx.insert(achievements).values(r.hidden ? { ...values, hidden: true } : values).returning({ id: achievements.id });
      undo.push({ op: "delete", table: "achievements", id: created!.id });
      result.created++;
    }
    if (undo.length === 0) throw new ValidationError("Nothing new in that list: every achievement is already there.");
    const activityId = await record(tx, {
      action: "achievement.import",
      summary: `Imported ${result.created} ${result.created === 1 ? "achievement" : "achievements"} into ${game.title}${result.updated ? `, filled ${result.updated} ${result.updated === 1 ? "description" : "descriptions"}` : ""}`,
      undo,
      source,
      parents: [rowKey("games", gameId)],
    });
    return { result, activityId };
  });
}
