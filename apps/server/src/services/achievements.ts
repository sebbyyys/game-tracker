import { and, asc, eq, isNull } from "drizzle-orm";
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
import { NotFoundError } from "./errors.ts";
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

export async function createAchievement(
  db: Db,
  gameId: number,
  input: AchievementInput,
  source: ActivitySource,
): Promise<Mutation<Achievement>> {
  const values = achievementInsertValues(gameId, input);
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
): Promise<Mutation<Achievement>> {
  const values = achievementPatchValues(patch);
  return db.transaction(async (tx) => {
    const { a, game } = await requireAchievement(tx, id);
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
    const activityId = await record(tx, {
      action: "achievement.update",
      summary: unlocked ? `Unlocked "${updated.name}" in ${game.title}` : `Edited achievement "${updated.name}" in ${game.title}`,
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
