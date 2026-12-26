/** The people you played with, across all games: counts, rename or merge, remove. Each change is one undoable activity entry. */
import { and, eq, isNull, sql, type AnyColumn } from "drizzle-orm";
import { nameKey, normalizeNames, people, renameName } from "@gt/core";
import { changedValues, record, restoreOp, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { completions, games, playthroughs } from "../db/schema.ts";
import { loadTrackerData } from "./data.ts";
import { NotFoundError, ValidationError } from "./errors.ts";

export interface PersonCount {
  name: string;
  games: number;
  runs: number;
}

/** Everyone on a run of a game that isn't deleted, most games first. */
export async function listPeople(db: Db): Promise<PersonCount[]> {
  const data = await loadTrackerData(db);
  return people(data.games, data.playthroughs, data.completions).map(({ name, games, runs }) => ({ name, games, runs }));
}

/** Rewrite `from` wherever it is kept: on runs, and on completions that have no run. */
async function rewrite(
  db: Db,
  from: string,
  to: string | null,
  summary: (n: number) => string,
  action: string,
  source: ActivitySource,
): Promise<Mutation<{ games: number }>> {
  const key = nameKey(from);
  if (!key) throw new ValidationError("Name the person.");
  const has = (column: AnyColumn) => and(isNull(games.deletedAt), sql`exists (select 1 from unnest(${column}) t where lower(t) = ${key})`);
  return db.transaction(async (tx) => {
    const runs = await tx.select({ row: playthroughs }).from(playthroughs).innerJoin(games, eq(games.id, playthroughs.gameId)).where(has(playthroughs.playedWith)).for("update");
    const done = await tx.select({ row: completions }).from(completions).innerJoin(games, eq(games.id, completions.gameId)).where(has(completions.playedWith)).for("update");
    if (runs.length + done.length === 0) throw new NotFoundError(`No run has the name "${from}".`);
    const undo: UndoOp[] = [];
    for (const { row } of runs) {
      const changes = changedValues(row, { playedWith: renameName(row.playedWith, from, to) });
      if (!changes.playedWith) continue;
      undo.push(restoreOp("playthroughs", row, changes));
      await tx.update(playthroughs).set(changes).where(eq(playthroughs.id, row.id));
    }
    for (const { row } of done) {
      const changes = changedValues(row, { playedWith: renameName(row.playedWith, from, to) });
      if (!changes.playedWith) continue;
      undo.push(restoreOp("completions", row, changes));
      await tx.update(completions).set(changes).where(eq(completions.id, row.id));
    }
    const n = new Set([...runs, ...done].map((r) => r.row.gameId)).size;
    const activityId = await record(tx, { action, summary: summary(n), undo, source });
    return { result: { games: n }, activityId };
  });
}

const gamesWord = (n: number) => `${n} ${n === 1 ? "game" : "games"}`;

/** Rename someone on every run. Renaming onto a name that's there merges the two. */
export async function renamePerson(db: Db, from: string, to: string, source: ActivitySource): Promise<Mutation<{ games: number }>> {
  let target: string | undefined;
  try {
    [target] = normalizeNames([to]);
  } catch (e) {
    throw new ValidationError((e as Error).message);
  }
  if (!target) throw new ValidationError("The new name can't be empty.");
  return rewrite(db, from, target, (n) => `Renamed ${from} to ${target} on ${gamesWord(n)}`, "playthrough.renamePerson", source);
}

/** Take someone off every run. */
export async function removePerson(db: Db, name: string, source: ActivitySource): Promise<Mutation<{ games: number }>> {
  return rewrite(db, name, null, (n) => `Removed ${name} from ${gamesWord(n)}`, "playthrough.removePerson", source);
}
