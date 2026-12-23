/**
 * The "Get started" card on a new install. The record is written only when the first start really adds the example
 * games, so an install that existed before has none and never sees the card. It lives in `meta`, which restore and
 * "Start fresh" leave alone.
 */
import { eq, inArray, isNull } from "drizzle-orm";
import type { Db, Tx } from "../db/client.ts";
import { activity, achievements, completions, games, lookupItems, meta, playSessions, playthroughs, runNotes } from "../db/schema.ts";
import { rowKey, type StoredUndo } from "../activity.ts";
import { getSettings } from "./settings.ts";

export const SETUP_KEY = "setup";

/** `at` is the row's creation time: a restored backup reuses ids, so an id alone could point at a game of your own. */
interface Ref {
  id: number;
  at: string;
}

export interface SetupRecord {
  games: (Ref & { print: string })[];
  lookups: Ref[];
  /** The yearly goal the examples came with. */
  goal: number;
  goalSaved: boolean;
  hidden: boolean;
  /** Examples you chose to keep when you cleared the rest. */
  kept: number[];
}

export interface SetupStep {
  id: "games" | "steam" | "goal" | "examples";
  done: boolean;
  optional: boolean;
}

export interface SetupView {
  hidden: boolean;
  steps: SetupStep[];
  /** Example games still there (and not kept on purpose). `changed`: you have done something with it since. */
  examples: { id: number; title: string; changed: boolean }[];
  exampleLookupIds: number[];
}

type GameRow = typeof games.$inferSelect;

export async function readSetup(db: Db | Tx): Promise<SetupRecord | null> {
  const [row] = await db.select({ value: meta.value }).from(meta).where(eq(meta.key, SETUP_KEY));
  return (row?.value as SetupRecord | undefined) ?? null;
}

async function writeSetup(db: Db | Tx, value: SetupRecord): Promise<void> {
  await db.insert(meta).values({ key: SETUP_KEY, value }).onConflictDoUpdate({ target: meta.key, set: { value } });
}

const same = (row: { createdAt: Date }, ref: Ref) => row.createdAt.toISOString() === ref.at;

/**
 * What a game looked like, in the parts only you (or real play) change. Background lookups fill art, year, genre,
 * lengths and platform, so those are left out; hand edits to them show in the activity log.
 */
async function prints(db: Db | Tx, rows: GameRow[]): Promise<Map<number, string>> {
  const ids = rows.map((r) => r.id);
  if (!ids.length) return new Map();
  const runs = await db.select({ gameId: playthroughs.gameId, min: playthroughs.playedMin }).from(playthroughs).where(inArray(playthroughs.gameId, ids));
  const done = await db.select({ gameId: completions.gameId }).from(completions).where(inArray(completions.gameId, ids));
  return new Map(
    rows.map((g) => {
      const own = runs.filter((r) => r.gameId === g.id);
      const print = [g.title, g.status, g.priority, g.notes, g.tags, own.length, own.reduce((n, r) => n + r.min, 0), done.filter((c) => c.gameId === g.id).length];
      return [g.id, JSON.stringify(print)];
    }),
  );
}

/** Called right after the first start added the examples: everything in the tracker now is an example. */
export async function recordExamples(db: Db, lookupIdsBefore: number[] = []): Promise<void> {
  const rows = await db.select().from(games).orderBy(games.id);
  const print = await prints(db, rows);
  const lookups = await db.select({ id: lookupItems.id, createdAt: lookupItems.createdAt }).from(lookupItems).orderBy(lookupItems.id);
  await writeSetup(db, {
    games: rows.map((g) => ({ id: g.id, at: g.createdAt.toISOString(), print: print.get(g.id)! })),
    lookups: lookups.filter((l) => !lookupIdsBefore.includes(l.id)).map((l) => ({ id: l.id, at: l.createdAt.toISOString() })),
    goal: (await getSettings(db)).yearlyGoal,
    goalSaved: false,
    hidden: false,
    kept: [],
  });
}

/** You saved a yearly goal yourself (even the same number). */
export async function noteGoalSaved(db: Db): Promise<void> {
  const record = await readSetup(db);
  if (record && !record.goalSaved) await writeSetup(db, { ...record, goalSaved: true });
}

/** The example games that have a change by a person in the activity log (undone changes don't count). */
async function changedByHand(db: Db, ids: number[]): Promise<Set<number>> {
  const owner = new Map<string, number>(ids.map((id) => [rowKey("games", id), id]));
  const runs = await db.select({ id: playthroughs.id, gameId: playthroughs.gameId }).from(playthroughs).where(inArray(playthroughs.gameId, ids));
  for (const r of runs) owner.set(rowKey("playthroughs", r.id), r.gameId);
  if (runs.length) {
    const sessions = await db.select({ id: playSessions.id, run: playSessions.playthroughId }).from(playSessions).where(inArray(playSessions.playthroughId, runs.map((r) => r.id)));
    for (const s of sessions) owner.set(rowKey("playSessions", s.id), owner.get(rowKey("playthroughs", s.run))!);
    const notes = await db.select({ id: runNotes.id, run: runNotes.playthroughId }).from(runNotes).where(inArray(runNotes.playthroughId, runs.map((r) => r.id)));
    for (const n of notes) owner.set(rowKey("runNotes", n.id), owner.get(rowKey("playthroughs", n.run))!);
  }
  for (const r of await db.select({ id: completions.id, gameId: completions.gameId }).from(completions).where(inArray(completions.gameId, ids))) owner.set(rowKey("completions", r.id), r.gameId);
  for (const r of await db.select({ id: achievements.id, gameId: achievements.gameId }).from(achievements).where(inArray(achievements.gameId, ids))) owner.set(rowKey("achievements", r.id), r.gameId);

  const out = new Set<number>();
  const log = await db.select({ action: activity.action, source: activity.source, undo: activity.undo }).from(activity).where(isNull(activity.undoneAt));
  for (const a of log) {
    // Automatic work (the examples themselves, detail lookups, syncs) is not a change you made.
    if (a.source === "system" || a.source === "examples" || a.action === "details.fill" || a.action.startsWith("steam.")) continue;
    const undo = a.undo as StoredUndo | null;
    for (const key of [...(undo?.touched ?? []), ...(undo?.parents ?? [])]) {
      const id = owner.get(key);
      if (id !== undefined) out.add(id);
    }
  }
  return out;
}

/** Null when this isn't a new install. */
export async function setupView(db: Db, steam: boolean): Promise<SetupView | null> {
  const record = await readSetup(db);
  if (!record) return null;
  // Hidden for good: nothing left to work out.
  if (record.hidden) return { hidden: true, steps: [], examples: [], exampleLookupIds: [] };
  const refs = new Map(record.games.map((g) => [g.id, g]));

  const exampleIds = record.games.map((g) => g.id);
  const rows = exampleIds.length ? await db.select().from(games).where(inArray(games.id, exampleIds)).orderBy(games.id) : [];
  const present = rows.filter((g) => !g.deletedAt && same(g, refs.get(g.id)!) && !record.kept.includes(g.id));
  const print = await prints(db, present);
  const touched = present.length ? await changedByHand(db, present.map((g) => g.id)) : new Set<number>();

  // One more row than there are examples is enough to find a game of your own.
  const some = await db.select({ id: games.id, createdAt: games.createdAt }).from(games).where(isNull(games.deletedAt)).limit(record.games.length + 1);
  const added = some.some((g) => !refs.has(g.id) || !same(g, refs.get(g.id)!));

  const lookupRefs = new Map(record.lookups.map((l) => [l.id, l]));
  const lookups = record.lookups.length
    ? await db.select({ id: lookupItems.id, createdAt: lookupItems.createdAt }).from(lookupItems).where(inArray(lookupItems.id, record.lookups.map((l) => l.id)))
    : [];

  const steps: SetupStep[] = [
    { id: "games", done: added, optional: false },
    { id: "steam", done: steam, optional: true },
    { id: "goal", done: record.goalSaved || (await getSettings(db)).yearlyGoal !== record.goal, optional: false },
  ];
  if (present.length) steps.push({ id: "examples", done: false, optional: false });

  return {
    hidden: false,
    steps,
    examples: present.map((g) => ({ id: g.id, title: g.title, changed: print.get(g.id) !== refs.get(g.id)!.print || touched.has(g.id) })),
    exampleLookupIds: lookups.filter((l) => same(l, lookupRefs.get(l.id)!)).map((l) => l.id),
  };
}

/** Hide the card for good, or keep some examples (they stop being offered for clearing). No-op on an older install. */
export async function updateSetup(db: Db, change: { hidden?: boolean; keep?: number[] }): Promise<void> {
  const record = await readSetup(db);
  if (!record) return;
  await writeSetup(db, {
    ...record,
    hidden: record.hidden || !!change.hidden,
    kept: [...new Set([...record.kept, ...(change.keep ?? [])])],
  });
}
