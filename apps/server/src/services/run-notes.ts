/**
 * Dated notes on a run: your journal entries, plus editing or removing the Area history (`area` rows), which is written
 * by updatePlaythrough. Each change is one undoable activity; none of them touches the run itself.
 */
import { and, eq, isNull } from "drizzle-orm";
import type { RunNote } from "@gt/core";
import { changedValues, record, restoreOp, rowKey, toJsonRow, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { toRunNote, v, type RunNoteRow } from "../db/mappers.ts";
import { NotFoundError, ValidationError } from "./errors.ts";
import { requirePlaythrough } from "./lifecycle.ts";

const { games, playthroughs, runNotes } = schema;

const MAX_TEXT = 2000;

function noteText(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new ValidationError("Write something in the note first.");
  if (text.length > MAX_TEXT) throw new ValidationError(`A note can have at most ${MAX_TEXT} characters.`);
  return text;
}

function noteDate(value: unknown, today: string): string {
  const date = v.date(value, "Date") as string;
  if (date > today) throw new ValidationError("A note can't be dated in the future.");
  return date;
}

/** A note on a run of a game that isn't deleted, locked for the change. */
async function requireNote(tx: Tx, id: number): Promise<{ row: RunNoteRow; title: string }> {
  const [r] = await tx
    .select({ row: runNotes, title: games.title })
    .from(runNotes)
    .innerJoin(playthroughs, eq(playthroughs.id, runNotes.playthroughId))
    .innerJoin(games, eq(games.id, playthroughs.gameId))
    .where(and(eq(runNotes.id, id), isNull(games.deletedAt)))
    .for("update");
  if (!r) throw new NotFoundError("That note doesn't exist.");
  return r;
}

export interface AddRunNoteInput {
  text: string;
  /** Defaults to `today`. */
  notedOn?: string;
  today: string;
}

export async function addRunNote(db: Db, playthroughId: number, input: AddRunNoteInput, source: ActivitySource): Promise<Mutation<RunNote>> {
  const text = noteText(input.text);
  const notedOn = noteDate(input.notedOn ?? input.today, input.today);
  return db.transaction(async (tx) => {
    const { game } = await requirePlaythrough(tx, playthroughId);
    const [row] = await tx.insert(runNotes).values({ playthroughId, notedOn, kind: "note", text }).returning();
    const activityId = await record(tx, {
      action: "playthrough.noteAdd",
      summary: `Added a note to ${game.title}`,
      undo: [{ op: "delete", table: "runNotes", id: row!.id }],
      source,
      // Undoing whatever created the run must wait until the note is undone, or it would go with the run.
      parents: [rowKey("playthroughs", playthroughId)],
    });
    return { result: toRunNote(row!), activityId };
  });
}

/** Change the text and/or date. An Area history entry can be changed too; the run's Area box stays as it is. */
export async function updateRunNote(
  db: Db,
  id: number,
  patch: { text?: string; notedOn?: string },
  today: string,
  source: ActivitySource,
): Promise<Mutation<RunNote>> {
  const text = patch.text === undefined ? undefined : noteText(patch.text);
  const notedOn = patch.notedOn === undefined ? undefined : noteDate(patch.notedOn, today);
  return db.transaction(async (tx) => {
    const { row, title } = await requireNote(tx, id);
    const changes = changedValues(row, { text, notedOn });
    const undo: UndoOp[] = [];
    let updated = row;
    if (Object.keys(changes).length > 0) {
      undo.push(restoreOp("runNotes", row, changes));
      [updated] = (await tx.update(runNotes).set(changes).where(eq(runNotes.id, id)).returning()) as [RunNoteRow];
    }
    const activityId = await record(tx, {
      action: "playthrough.noteUpdate",
      summary: row.kind === "area" ? `Edited the area history of ${title}` : `Edited a note on ${title}`,
      undo,
      source,
      parents: [rowKey("playthroughs", row.playthroughId)],
    });
    return { result: toRunNote(updated), activityId };
  });
}

export async function deleteRunNote(db: Db, id: number, source: ActivitySource): Promise<Mutation<RunNote>> {
  return db.transaction(async (tx) => {
    const { row, title } = await requireNote(tx, id);
    await tx.delete(runNotes).where(eq(runNotes.id, id));
    const activityId = await record(tx, {
      action: "playthrough.noteDelete",
      summary: row.kind === "area" ? `Removed an entry from the area history of ${title}` : `Deleted a note on ${title}`,
      undo: [{ op: "insert", table: "runNotes", row: toJsonRow(row) }],
      source,
      parents: [rowKey("playthroughs", row.playthroughId)],
    });
    return { result: toRunNote(row), activityId };
  });
}
