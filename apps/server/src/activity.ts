/**
 * Change log + undo.
 *
 * Every mutating service records exactly one activity row inside its transaction. The row's `undo` jsonb holds
 * a {@link StoredUndo}: the inverse operations (in the order the action performed its changes; undo applies them in
 * reverse) plus the (table,id) pairs the action touched, used to refuse an undo that would clobber later changes.
 */
import { and, asc, desc, eq, getTableColumns, getTableName, gt, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { formatDuration, mergeDays, type Suggestion } from "@gt/core";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Db, Tx } from "./db/client.ts";
import * as schema from "./db/schema.ts";
import { mergeSkip, SKIPPABLE } from "./db/skip.ts";
import { currentUserId } from "./auth/context.ts";
import { clip, restoredText } from "./services/edit-words.ts";
import { ConflictError, NotFoundError } from "./services/errors.ts";

/** Whitelist of tables undo may touch: logical name → drizzle table. Never built from user input. */
export const UNDO_TABLES = {
  games: schema.games,
  playthroughs: schema.playthroughs,
  playSessions: schema.playSessions,
  runNotes: schema.runNotes,
  completions: schema.completions,
  achievements: schema.achievements,
  lookupItems: schema.lookupItems,
  settings: schema.settings,
  gamePrices: schema.gamePrices,
  pricePoints: schema.pricePoints,
  timeLinks: schema.timeLinks,
  timeChoices: schema.timeChoices,
  suggestions: schema.suggestions,
  lists: schema.lists,
  listItems: schema.listItems,
  steamWishlistItems: schema.steamWishlistItems,
} as const;
export type UndoTable = keyof typeof UNDO_TABLES;

/** Column values keyed by drizzle property name, JSON-safe (timestamps as ISO strings). */
export type JsonRow = Record<string, unknown>;

export type UndoOp =
  /** Restore previous column values of a row the action updated. */
  | { op: "update"; table: UndoTable; id: number; values: JsonRow }
  /** Remove a row the action inserted. */
  | { op: "delete"; table: UndoTable; id: number }
  /** Re-insert a row the action hard-deleted, with its original id. */
  | { op: "insert"; table: UndoTable; row: JsonRow }
  /** Clear deleted_at on a soft-deleted game. */
  | { op: "undelete"; table: "games"; id: number };

/** Shape stored in activity.undo. */
export interface StoredUndo {
  ops: UndoOp[];
  /** `table:id` pairs written by the action. */
  touched: string[];
  /** `table:id` pairs the action depends on without writing (e.g. the game an achievement was added to). */
  parents: string[];
}

/** Every mutating service returns its result together with the id of the activity row it recorded. */
export interface Mutation<T> {
  result: T;
  activityId: number;
}

/** Who made the change: "ui", "api", "cli", "import", "system", ... */
export type ActivitySource = string;

export interface RecordInput {
  /** Machine-readable action name, e.g. "game.create", "session.add". */
  action: string;
  /** Plain-language summary shown in toasts and the activity log. */
  summary: string;
  /** Inverse operations, or null when the action cannot be undone. */
  undo: UndoOp[] | null;
  source: ActivitySource;
  /** Extra rows this action depends on (see {@link StoredUndo.parents}). */
  parents?: string[];
}

export interface ActivityEntry {
  id: number;
  at: string;
  action: string;
  summary: string;
  source: string;
  /** Display name of the person who did it, or null (API token, Steam sync, imports, older entries). */
  by: string | null;
  undoneAt: string | null;
  /** True if the activity has undo operations and has not been undone yet (later changes may still block it). */
  undoable: boolean;
}

/** Actions after which no earlier activity can be undone (they replace data wholesale). */
const isBarrier = (action: string) => action === "backup.restore" || action.startsWith("import");

export const rowKey = (table: UndoTable, id: number): string => `${table}:${id}`;

function opKey(op: UndoOp): string {
  if (op.op === "insert") return rowKey(op.table, Number(op.table === "gamePrices" ? op.row.gameId : op.row.id));
  return rowKey(op.table, op.id);
}

/** Record an activity row; returns its id. */
export async function record(tx: Tx | Db, input: RecordInput): Promise<number> {
  const ops = input.undo ?? [];
  const stored: StoredUndo | null =
    ops.length > 0
      ? { ops, touched: [...new Set(ops.map(opKey))], parents: [...new Set(input.parents ?? [])] }
      : null;
  const [row] = await tx
    .insert(schema.activity)
    .values({ action: input.action, summary: input.summary, undo: stored, source: input.source, userId: currentUserId() })
    .returning({ id: schema.activity.id });
  return row!.id;
}

// ---------------------------------------------------------------------------------------------------------------
// JSON <-> row conversion

/** Make a row JSON-safe: Dates become ISO strings. */
export function toJsonRow(row: object): JsonRow {
  const out: JsonRow = {};
  for (const [k, v] of Object.entries(row)) out[k] = v instanceof Date ? v.toISOString() : v;
  return out;
}

/** Convert stored JSON values back to what drizzle expects for the table's columns (timestamps → Date). */
export function fromJsonRow(table: PgTable, values: JsonRow): Record<string, unknown> {
  const cols = getTableColumns(table) as Record<string, PgColumn>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    const col = cols[k];
    if (!col) throw new Error(`Unknown column ${k} in ${getTableName(table)}`);
    out[k] = col.dataType === "date" && typeof v === "string" ? new Date(v) : v;
  }
  return out;
}

const sameValue = (a: unknown, b: unknown) =>
  JSON.stringify(a instanceof Date ? a.toISOString() : a) === JSON.stringify(b instanceof Date ? b.toISOString() : b);

/** The subset of `values` that differs from `row`. */
export function changedValues<T extends object>(row: object, values: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) continue;
    if (!sameValue((row as Record<string, unknown>)[k], v)) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

/** An "update" undo op restoring the columns of `row` that `values` is about to overwrite. */
export function restoreOp(table: UndoTable, row: { id: number }, values: object): UndoOp {
  const prev: JsonRow = {};
  for (const k of Object.keys(values)) prev[k] = (row as Record<string, unknown>)[k];
  return { op: "update", table, id: row.id, values: toJsonRow(prev) };
}

// ---------------------------------------------------------------------------------------------------------------
// Applying undo

/** Automatic achievement reads made this soon after a Steam import are its doing. */
const IMPORT_READ_MS = 3600_000;

type IdTable = PgTable & { id: PgColumn };
const tableOf = (name: UndoTable): IdTable => {
  const t = UNDO_TABLES[name];
  if (!t) throw new Error(`Unknown table ${String(name)}`);
  return t as unknown as IdTable;
};
/** game_prices is keyed by game_id (one row per game) and steam_wishlist_items by app_id; undo ops address them by that. */
const idColumn = (name: UndoTable, t: IdTable): PgColumn =>
  name === "gamePrices" ? schema.gamePrices.gameId : name === "steamWishlistItems" ? schema.steamWishlistItems.appId : t.id;

/**
 * After inserting rows with explicit ids into identity columns, move the sequence past the highest id.
 * Table names come from drizzle table objects, never from input.
 */
export async function resetIdSequences(tx: Tx | Db, tables: PgTable[]): Promise<void> {
  for (const t of tables) {
    const cols = getTableColumns(t) as Record<string, PgColumn>;
    if (!cols.id || t === schema.settings) continue;
    const name = getTableName(t).replace(/"/g, '""');
    await tx.execute(
      sql.raw(
        `select setval(pg_get_serial_sequence('"${name}"', 'id'), coalesce((select max(id) from "${name}"), 0) + 1, false)`,
      ),
    );
  }
}

/**
 * Only one suggestion per game and kind can be open. When a newer one opened while this one was resolved, the newer
 * one's play time joins it, so it can open again.
 */
async function foldNewerSuggestion(tx: Tx, id: number): Promise<void> {
  const s = schema.suggestions;
  const [old] = await tx.select().from(s).where(eq(s.id, id));
  if (!old) return;
  const [newer] = await tx.select().from(s).where(and(eq(s.gameId, old.gameId), eq(s.kind, old.kind), isNull(s.resolvedAt), ne(s.id, id)));
  if (!newer) return;
  await tx.delete(s).where(eq(s.id, newer.id));
  if (old.kind !== "start_playing") return;
  const a = old.payload as Suggestion["payload"];
  const b = newer.payload as Suggestion["payload"];
  const playedMin = (a.playedMin ?? 0) + (b.playedMin ?? 0);
  await tx
    .update(s)
    .set({
      payload: { ...b, playedMin, beforeMin: a.beforeMin ?? b.beforeMin, days: mergeDays(a.days ?? [], b.days ?? []) },
      reason: old.reason.replace(/^You played .+? on /, `You played ${formatDuration(playedMin)} on `),
    })
    .where(eq(s.id, id));
}

async function applyOp(tx: Tx, op: UndoOp): Promise<void> {
  const t = tableOf(op.table);
  const idCol = idColumn(op.table, t);
  switch (op.op) {
    case "update":
      if (op.table === "suggestions" && op.values.resolvedAt === null) await foldNewerSuggestion(tx, op.id);
      await tx
        .update(t)
        .set(fromJsonRow(t, op.values) as never)
        .where(eq(idCol, op.id));
      return;
    case "delete":
      await tx.delete(t).where(eq(idCol, op.id));
      return;
    case "insert":
      if (op.table === "listItems") {
        // Put back on the list by hand since: it is there already, so there is nothing to restore.
        await tx.insert(schema.listItems).values(fromJsonRow(t, op.row) as never).onConflictDoNothing({ target: [schema.listItems.listId, schema.listItems.gameId] });
      } else await tx.insert(t).values(fromJsonRow(t, op.row) as never);
      await resetIdSequences(tx, [t]);
      return;
    case "undelete":
      await tx.update(schema.games).set({ deletedAt: null }).where(eq(schema.games.id, op.id));
      return;
  }
}

function parseStored(v: unknown): StoredUndo | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Partial<StoredUndo>;
  if (!Array.isArray(s.ops) || s.ops.length === 0) return null;
  return { ops: s.ops, touched: s.touched ?? s.ops.map(opKey), parents: s.parents ?? [] };
}

/** Rows the action created (undo deletes them): later actions depending on them block the undo. */
const createdKeys = (s: StoredUndo) => s.ops.filter((o) => o.op === "delete").map(opKey);
/** Rows the action deleted (undo restores them). */
const removedKeys = (s: StoredUndo) => s.ops.filter((o) => o.op === "insert" || o.op === "undelete").map(opKey);

export interface UndoResult {
  undoneActivityId: number;
  action: string;
  summary: string;
  /** What is back, in words for a toast. */
  message?: string;
}

/** The value when one field came back ("Undone. The priority of Hades is High again."), else what was undone. */
async function undoneText(tx: Tx, summary: string, ops: UndoOp[]): Promise<string> {
  // The Area box's history rows travel with it; they are not a second thing that came back.
  const main = ops.filter((o) => o.table !== "runNotes");
  const op = main[0];
  if (main.length === 1 && op?.op === "update" && (op.table === "games" || op.table === "completions" || op.table === "playthroughs")) {
    const g = schema.games;
    const from = tx.select({ title: g.title, status: g.status, owned: g.owned, paidMinor: g.paidMinor, paidCurrency: g.paidCurrency }).from(g);
    const [row] =
      op.table === "games"
        ? await from.where(eq(g.id, op.id))
        : op.table === "completions"
          ? await from.innerJoin(schema.completions, eq(schema.completions.gameId, g.id)).where(eq(schema.completions.id, op.id))
          : await from.innerJoin(schema.playthroughs, eq(schema.playthroughs.gameId, g.id)).where(eq(schema.playthroughs.id, op.id));
    const text = row && restoredText(op.table, row.title, row, op.values);
    if (text) return text;
  }
  return `Undone: ${clip(summary, 90)}`;
}

/**
 * Undo one activity. Refuses if it is already undone or not undoable, or if a later, still-applied activity
 * - wrote any row this one wrote, or
 * - depends on a row this one created (e.g. an achievement added to a game this one created), or
 * - deleted a row this one depends on (e.g. the playthrough a deleted completion pointed to), or
 * - replaced data wholesale (backup restore, import).
 * Two automatic changes are the exception, and are marked undone too: a details fill on a game this one created goes with
 * that game, and the achievement reads a Steam import set off are undone before the import is.
 */
export async function undo(db: Db, activityId: number, source: ActivitySource): Promise<Mutation<UndoResult>> {
  return db.transaction(async (tx) => {
    const [a] = await tx.select().from(schema.activity).where(eq(schema.activity.id, activityId)).for("update");
    if (!a) throw new NotFoundError("That change isn't in the activity log.");
    if (a.undoneAt) throw new ConflictError("This change was already undone.");
    const stored = parseStored(a.undo);
    if (!stored) throw new ConflictError("This change can't be undone.");

    const mine = new Set(stored.touched);
    const created = new Set(createdKeys(stored));
    const needs = new Set(stored.parents);
    const later = await tx
      .select()
      .from(schema.activity)
      .where(and(gt(schema.activity.id, a.id), isNull(schema.activity.undoneAt)))
      .orderBy(asc(schema.activity.id));
    const goneToo: number[] = [];
    const reads: StoredUndo[] = [];
    for (const b of later) {
      if (isBarrier(b.action)) {
        throw new ConflictError(`Can't undo "${a.summary}" because the data was replaced afterwards ("${b.summary}").`);
      }
      const s = parseStored(b.undo);
      if (!s) continue;
      if (b.action === "details.fill" && s.touched.every((k) => created.has(k))) {
        goneToo.push(b.id);
        continue;
      }
      if (
        a.action === "steam.import" &&
        b.action === "steam.achievements" &&
        b.source === "system" &&
        b.at.getTime() - a.at.getTime() < IMPORT_READ_MS &&
        [...s.touched, ...s.parents].some((k) => mine.has(k) || created.has(k))
      ) {
        reads.push(s);
        goneToo.push(b.id);
        // A later change to a row the read wrote still blocks, as one to the import's own rows would.
        for (const k of s.touched) mine.add(k);
        continue;
      }
      if (
        s.touched.some((k) => mine.has(k)) ||
        s.parents.some((k) => created.has(k)) ||
        removedKeys(s).some((k) => needs.has(k))
      ) {
        throw new ConflictError(
          `Can't undo "${a.summary}" because a later change ("${b.summary}") affected the same data. Undo that one first.`,
        );
      }
    }

    for (const read of [...reads].reverse()) for (const op of [...read.ops].reverse()) await applyOp(tx, op);
    // Without what was read, those games count as never read: they are read again, as they would have been.
    const unread = reads.flatMap((r) => r.parents.map((k) => Number(k.split(":")[1])));
    if (unread.length) await tx.update(schema.games).set({ achievementsSyncedAt: null }).where(inArray(schema.games.id, unread));
    for (const op of [...stored.ops].reverse()) await applyOp(tx, op);
    // Undoing an automatic fill means "not this": the lookup must not fill those fields again.
    if (a.action === "details.fill") {
      for (const op of stored.ops) {
        if (op.op !== "update" || op.table !== "games") continue;
        const names = SKIPPABLE.filter((k) => k in op.values);
        if (names.length === 0) continue;
        const [g] = await tx.select({ skip: schema.games.detailsSkip }).from(schema.games).where(eq(schema.games.id, op.id));
        if (g) await tx.update(schema.games).set({ detailsSkip: mergeSkip(g.skip, names) }).where(eq(schema.games.id, op.id));
      }
    }
    await tx.update(schema.activity).set({ undoneAt: new Date() }).where(inArray(schema.activity.id, [a.id, ...goneToo]));
    const id = await record(tx, { action: "undo", summary: `Undid: ${a.summary}`, undo: null, source });
    const message = await undoneText(tx, a.summary, stored.ops);
    return { result: { undoneActivityId: a.id, action: a.action, summary: a.summary, message }, activityId: id };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Reading

function toEntry(r: typeof schema.activity.$inferSelect, by: string | null = null): ActivityEntry {
  return {
    id: r.id,
    at: r.at.toISOString(),
    action: r.action,
    summary: r.summary,
    source: r.source,
    by,
    undoneAt: r.undoneAt ? r.undoneAt.toISOString() : null,
    undoable: !r.undoneAt && parseStored(r.undo) !== null,
  };
}

/** Kinds of change, by the first part of the action name ("game.update" → "game"). */
export const ACTIVITY_AREAS = ["game", "session", "playthrough", "completion", "achievement", "list", "lookup", "settings", "profile", "import", "backup", "undo"] as const;
export type ActivityArea = (typeof ACTIVITY_AREAS)[number];

export interface ActivityFilter {
  limit?: number;
  /** Only entries with a smaller id (paging cursor). */
  before?: number;
  /** Case-insensitive text in the summary. */
  q?: string;
  source?: string;
  area?: ActivityArea;
  /** Inclusive local dates (yyyy-mm-dd) in `timeZone`. */
  from?: string;
  to?: string;
  timeZone?: string;
}

/** Newest first. `limit` is capped at 500, or 100 000 when `all` (CSV export). */
export async function listActivity(db: Db, opts: ActivityFilter = {}, all = false): Promise<ActivityEntry[]> {
  const cap = all ? 100_000 : 500;
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 50), 1), cap);
  const a = schema.activity;
  const tz = opts.timeZone ?? "UTC";
  const localDate = sql`(${a.at} at time zone ${tz})::date`;
  const conds = [
    opts.before != null ? lt(a.id, opts.before) : undefined,
    opts.q?.trim() ? sql`${a.summary} ilike ${`%${opts.q.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`}` : undefined,
    opts.source ? eq(a.source, opts.source) : undefined,
    opts.area ? sql`(${a.action} = ${opts.area} or ${a.action} like ${`${opts.area}.%`})` : undefined,
    opts.from ? sql`${localDate} >= ${opts.from}::date` : undefined,
    opts.to ? sql`${localDate} <= ${opts.to}::date` : undefined,
  ].filter(Boolean);
  const rows = await db
    .select({ r: a, by: schema.users.displayName })
    .from(a)
    .leftJoin(schema.users, eq(schema.users.id, a.userId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(a.id))
    .limit(limit);
  return rows.map((x) => toEntry(x.r, x.by));
}

/** One CSV cell: quoted when it has to be, and text that looks like a formula is defused. Numbers are never formulas. */
export function csvCell(v: string | number | null | undefined): string {
  let s = v == null ? "" : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; // a spreadsheet must not run it as a formula
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180 CSV: a header row and CRLF line ends, every cell through csvCell. */
export function toCsv(head: readonly string[], rows: readonly (string | number | null | undefined)[][]): string {
  return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** RFC 4180 CSV of activity entries (header row; CRLF; formula-looking cells defused for spreadsheets). */
export function activityCsv(items: ActivityEntry[], timeZone: string): string {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  const local = (iso: string) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day} ${p.hour === "24" ? "00" : p.hour}:${p.minute}:${p.second}`;
  };
  const head = ["id", "time", "time_utc", "action", "summary", "source", "undone"];
  return toCsv(head, items.map((i) => [i.id, local(i.at), i.at, i.action, i.summary, i.source, i.undoneAt ? local(i.undoneAt) : ""]));
}

export async function getActivity(db: Db, id: number): Promise<ActivityEntry> {
  const [r] = await db
    .select({ r: schema.activity, by: schema.users.displayName })
    .from(schema.activity)
    .leftJoin(schema.users, eq(schema.users.id, schema.activity.userId))
    .where(eq(schema.activity.id, id));
  if (!r) throw new NotFoundError("That change isn't in the activity log.");
  return toEntry(r.r, r.by);
}

/** A real pause or return of a run, read from the change log: the run was shelved, or reopened with Continue. */
export interface RunEvent {
  playthroughId: number;
  kind: "shelve" | "resume";
  /** Local date (in `timeZone`) of the change. */
  date: string;
  label: string;
}

/**
 * The shelve and resume events of one game's runs, oldest first, from entries that are still in force (undone ones are skipped).
 * "Shelved" is a run shelved from Now Playing; "Back to backlog" a run closed by moving the game back; "Resumed" a run reopened
 * with Continue. Dropping, completing and starting a new run are not events here (the run's own dates cover them).
 */
export async function listRunEvents(db: Db, gameId: number, timeZone: string): Promise<RunEvent[]> {
  const a = schema.activity;
  const mine = new Set((await db.select({ id: schema.playthroughs.id }).from(schema.playthroughs).where(eq(schema.playthroughs.gameId, gameId))).map((r) => r.id));
  if (!mine.size) return [];
  const rows = await db
    .select({ action: a.action, undo: a.undo, d: sql<string>`((${a.at} at time zone ${timeZone})::date)::text` })
    .from(a)
    .where(
      and(
        isNull(a.undoneAt),
        sql`${a.action} in ('game.shelve', 'game.bulkShelve', 'game.toBacklog', 'game.startPlaying')`,
        sql`${a.undo} -> 'touched' @> ${JSON.stringify([rowKey("games", gameId)])}::jsonb`,
      ),
    )
    .orderBy(asc(a.id));
  const out: RunEvent[] = [];
  for (const r of rows) {
    const s = parseStored(r.undo);
    if (!s) continue;
    // The undo op of a playthrough change holds its previous values: that is how a close is told from a reopen.
    for (const op of s.ops) {
      if (op.op !== "update" || op.table !== "playthroughs" || !mine.has(op.id)) continue;
      if (r.action === "game.shelve" || r.action === "game.bulkShelve") out.push({ playthroughId: op.id, kind: "shelve", date: r.d, label: "Shelved" });
      else if (r.action === "game.toBacklog" && op.values.active === true) out.push({ playthroughId: op.id, kind: "shelve", date: r.d, label: "Back to backlog" });
      else if (r.action === "game.startPlaying" && op.values.active === false && op.values.result !== undefined) out.push({ playthroughId: op.id, kind: "resume", date: r.d, label: "Resumed" });
    }
  }
  return out;
}
