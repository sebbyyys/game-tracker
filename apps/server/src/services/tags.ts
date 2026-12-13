/** Tags across all games: counts, rename/merge, remove. Each change is one undoable activity entry. */
import { and, eq, isNull, sql } from "drizzle-orm";
import { cleanTag, editTags, tagKey } from "@gt/core";
import { changedValues, record, restoreOp, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { games } from "../db/schema.ts";
import { NotFoundError, ValidationError } from "./errors.ts";

export interface TagCount {
  name: string;
  count: number;
}

/** Every tag in use (on games that aren't deleted), most used first. Spelling: the most common one. */
export async function listTags(db: Db): Promise<TagCount[]> {
  const rows = await db.select({ tags: games.tags }).from(games).where(isNull(games.deletedAt));
  const byKey = new Map<string, { count: number; spellings: Map<string, number> }>();
  for (const r of rows) {
    for (const t of r.tags) {
      const k = tagKey(t);
      const e = byKey.get(k) ?? { count: 0, spellings: new Map() };
      e.count++;
      e.spellings.set(t, (e.spellings.get(t) ?? 0) + 1);
      byKey.set(k, e);
    }
  }
  return [...byKey.values()]
    .map((e) => ({ name: [...e.spellings.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0], count: e.count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

async function retag(
  db: Db,
  from: string,
  edit: (tags: string[]) => string[],
  summary: (n: number) => string,
  action: string,
  source: ActivitySource,
): Promise<Mutation<{ games: number }>> {
  const key = tagKey(from);
  if (!key) throw new ValidationError("Name the tag.");
  return db.transaction(async (tx) => {
    // Case-insensitive match on any element.
    const rows = await tx
      .select()
      .from(games)
      .where(and(isNull(games.deletedAt), sql`exists (select 1 from unnest(${games.tags}) t where lower(t) = ${key})`))
      .for("update");
    if (rows.length === 0) throw new NotFoundError(`No game has the tag "${from}".`);
    const undo: UndoOp[] = [];
    for (const row of rows) {
      const changes = changedValues(row, { tags: edit(row.tags) });
      if (!changes.tags) continue;
      undo.push(restoreOp("games", row, changes));
      await tx.update(games).set(changes).where(eq(games.id, row.id));
    }
    const activityId = await record(tx, { action, summary: summary(rows.length), undo, source });
    return { result: { games: rows.length }, activityId };
  });
}

/** Rename a tag on every game. Renaming onto an existing tag merges the two. */
export async function renameTag(db: Db, from: string, to: string, source: ActivitySource): Promise<Mutation<{ games: number }>> {
  const target = cleanTag(to);
  if (!target) throw new ValidationError("The new name can't be empty.");
  const fromKey = tagKey(from);
  return retag(
    db,
    from,
    (tags) => {
      // Put the new name where the old one was, then let editTags drop a duplicate (merge).
      const replaced = tags.map((t) => (tagKey(t) === fromKey ? target : t));
      try {
        return editTags(replaced);
      } catch (e) {
        throw new ValidationError((e as Error).message);
      }
    },
    (n) => `Renamed tag ${from} to ${target} on ${n} ${n === 1 ? "game" : "games"}`,
    "game.tagRename",
    source,
  );
}

/** Remove a tag from every game. */
export async function removeTag(db: Db, name: string, source: ActivitySource): Promise<Mutation<{ games: number }>> {
  return retag(
    db,
    name,
    (tags) => editTags(tags, [], [name]),
    (n) => `Removed tag ${name} from ${n} ${n === 1 ? "game" : "games"}`,
    "game.tagRemove",
    source,
  );
}
