/**
 * Splitting a run in two and merging it with the one before it. The rules are in @gt/core (calc/run-edit.ts), which the
 * dialogs preview with. Each is one transaction and one activity, and its Undo puts every row back as it was, ids and
 * timestamps included. The game itself (and its status) is not touched.
 */
import { asc, eq, inArray } from "drizzle-orm";
import { addHours, planMerge, planSplit, type Playthrough, type RunEditData, type SplitChoice } from "@gt/core";
import { changedValues, record, restoreOp, toJsonRow, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { toCompletion, toGame, toPlaySession, toPlaythrough, toRunNote, type CompletionRow, type PlaySessionRow, type PlaythroughRow, type RunNoteRow } from "../db/mappers.ts";
import { day } from "./edit-words.ts";
import { ValidationError } from "./errors.ts";
import { requirePlaythrough } from "./lifecycle.ts";

const { playthroughs, playSessions, runNotes, completions } = schema;

/** The run's game with every row a split or merge can read or write, all locked. */
async function loadRuns(tx: Tx, playthroughId: number, today: string) {
  const { game } = await requirePlaythrough(tx, playthroughId);
  const pts = await tx.select().from(playthroughs).where(eq(playthroughs.gameId, game.id)).orderBy(asc(playthroughs.id)).for("update");
  const ids = pts.map((p) => p.id);
  const done = await tx.select().from(completions).where(eq(completions.gameId, game.id)).orderBy(asc(completions.id)).for("update");
  const sessions = await tx.select().from(playSessions).where(inArray(playSessions.playthroughId, ids)).orderBy(asc(playSessions.id)).for("update");
  const notes = await tx.select().from(runNotes).where(inArray(runNotes.playthroughId, ids)).orderBy(asc(runNotes.id)).for("update");
  const data: RunEditData = {
    game: toGame(game),
    playthroughs: pts.map(toPlaythrough),
    completions: done.map(toCompletion),
    sessions: sessions.map(toPlaySession),
    notes: notes.map(toRunNote),
    today,
  };
  const byId = <T extends { id: number }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
  return { game, data, rows: { playthroughs: byId(pts), completions: byId(done), sessions: byId(sessions), notes: byId(notes) } };
}

// Each of these writes only what changes. `updatedAt` is part of what Undo restores, or undoing would stamp a new one.

async function setRun(tx: Tx, row: PlaythroughRow, values: Partial<typeof playthroughs.$inferInsert>, undo: UndoOp[]): Promise<PlaythroughRow> {
  const changes = changedValues(row, values);
  if (Object.keys(changes).length === 0) return row;
  undo.push(restoreOp("playthroughs", row, { ...changes, updatedAt: null }));
  const [u] = await tx.update(playthroughs).set(changes).where(eq(playthroughs.id, row.id)).returning();
  return u!;
}

async function setCompletion(tx: Tx, row: CompletionRow, values: Partial<typeof completions.$inferInsert>, undo: UndoOp[]) {
  const changes = changedValues(row, values);
  if (Object.keys(changes).length === 0) return;
  undo.push(restoreOp("completions", row, { ...changes, updatedAt: null }));
  await tx.update(completions).set(changes).where(eq(completions.id, row.id));
}

async function moveRows(tx: Tx, sessions: PlaySessionRow[], notes: RunNoteRow[], to: number, undo: UndoOp[]) {
  for (const s of sessions) undo.push(restoreOp("playSessions", s, { playthroughId: to }));
  if (sessions.length) await tx.update(playSessions).set({ playthroughId: to }).where(inArray(playSessions.id, sessions.map((s) => s.id)));
  for (const n of notes) {
    undo.push(restoreOp("runNotes", n, { playthroughId: to, updatedAt: null }));
    await tx.update(runNotes).set({ playthroughId: to }).where(eq(runNotes.id, n.id));
  }
}

export async function splitRun(
  db: Db,
  playthroughId: number,
  input: SplitChoice & { today: string },
  source: ActivitySource,
): Promise<Mutation<{ earlier: Playthrough; later: Playthrough }>> {
  return db.transaction(async (tx) => {
    const { game, data, rows } = await loadRuns(tx, playthroughId, input.today);
    const plan = planSplit(data, playthroughId, input);
    if (!plan.ok) throw new ValidationError(plan.reason);
    const undo: UndoOp[] = [];
    // The first part goes first: it stops being the active run before the second one is added.
    const earlier = await setRun(tx, rows.playthroughs.get(playthroughId)!, plan.earlier, undo);
    const [later] = await tx.insert(playthroughs).values({ gameId: game.id, ...plan.later }).returning();
    undo.push({ op: "delete", table: "playthroughs", id: later!.id });
    await moveRows(tx, plan.sessionIds.map((id) => rows.sessions.get(id)!), plan.noteIds.map((id) => rows.notes.get(id)!), later!.id, undo);
    for (const { id, ...values } of plan.moved) await setCompletion(tx, rows.completions.get(id)!, { ...values, playthroughId: later!.id }, undo);
    for (const { id, ...values } of plan.kept) await setCompletion(tx, rows.completions.get(id)!, values, undo);
    if (plan.newCompletion) {
      const [c] = await tx.insert(completions).values({ ...plan.newCompletion, playthroughId }).returning();
      undo.push({ op: "delete", table: "completions", id: c!.id });
    }
    const activityId = await record(tx, { action: "playthrough.split", summary: `Split ${plan.run.label} of ${game.title} on ${day(input.date)}`, undo, source });
    return { result: { earlier: toPlaythrough(earlier), later: toPlaythrough(later!) }, activityId };
  });
}

export async function mergeWithPreviousRun(db: Db, playthroughId: number, today: string, source: ActivitySource): Promise<Mutation<Playthrough>> {
  return db.transaction(async (tx) => {
    const { game, data, rows } = await loadRuns(tx, playthroughId, today);
    const plan = planMerge(data, playthroughId);
    if (!plan.ok) throw new ValidationError(plan.reason);
    const undo: UndoOp[] = [];
    // Undo runs backwards, so the order matters: the dropped run stops being active before the kept one may start to
    // be, it is deleted after everything has left it, and Undo brings it back before anything returns to it.
    let drop = rows.playthroughs.get(plan.dropId)!;
    if (drop.active) drop = await setRun(tx, drop, { active: false }, undo);
    const kept = await setRun(tx, rows.playthroughs.get(plan.keepId)!, plan.values, undo);
    for (const c of plan.combined) {
      const into = rows.sessions.get(c.keepId)!;
      const gone = rows.sessions.get(c.dropId)!;
      const changes = { minutes: c.minutes, note: c.note, hours: addHours(into.hours, gone.hours, c.minutes) };
      undo.push(restoreOp("playSessions", into, changes), { op: "insert", table: "playSessions", row: toJsonRow(gone) });
      await tx.update(playSessions).set(changes).where(eq(playSessions.id, into.id));
      await tx.delete(playSessions).where(eq(playSessions.id, gone.id));
    }
    await moveRows(tx, plan.sessionIds.map((id) => rows.sessions.get(id)!), plan.noteIds.map((id) => rows.notes.get(id)!), plan.keepId, undo);
    for (const { id, ...values } of plan.completions) await setCompletion(tx, rows.completions.get(id)!, { ...values, playthroughId: plan.keepId }, undo);
    await tx.delete(playthroughs).where(eq(playthroughs.id, drop.id));
    undo.push({ op: "insert", table: "playthroughs", row: toJsonRow(drop) });
    const activityId = await record(tx, { action: "playthrough.merge", summary: `Merged two runs of ${game.title}`, undo, source });
    return { result: toPlaythrough(kept), activityId };
  });
}
