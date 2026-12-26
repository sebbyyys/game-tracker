import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  similarTitleKey,
  titleKey,
  type GameStatus,
  type ImportPlan,
  type PlannedAchievement,
  type PlannedCompletion,
  type PlannedGame,
  type PlannedLookup,
  type PlannedPlaythrough,
} from "@gt/core/server";
import type { Db, Tx } from "../db/client.ts";
import { paidCurrencies } from "../services/price.ts";
import {
  achievements,
  activity,
  completions,
  games,
  lookupItems,
  playSessions,
  playthroughs,
  settings,
} from "../db/schema.ts";

/**
 * Writes an ImportPlan (see core/import/seed.ts) to the database in one transaction.
 *
 * - replace: wipes games and everything hanging off them (plus the lookup queue), then inserts the plan.
 *   Settings are only touched with `includeSettings`; auth sessions, activity and meta are kept.
 * - merge: matches planned games to existing (non-deleted) games by title_key and only ever adds:
 *   missing rows are inserted, empty fields are filled, status only moves forward. Never overwrites a
 *   value the user already has with an imported one, so re-running the same import is a no-op.
 */

export type ImportMode = "replace" | "merge";

export interface ImportOptions {
  mode: ImportMode;
  /** Write plan.settings (when present) over the stored settings. */
  includeSettings?: boolean;
  /** activity.source, e.g. "ui", "cli", "examples". Default "ui". */
  source?: string;
  /** What was imported, for the activity log summary (e.g. a file name). Default "data". */
  label?: string;
}

export interface ImportResult {
  mode: ImportMode;
  created: { games: number; playthroughs: number; completions: number; achievements: number; lookup: number };
  updated: { games: number };
  /** Plain-language notes about planned rows that were not written (already present, or conflicting). */
  skipped: string[];
  warnings: string[];
  nearDuplicates: { a: string; b: string }[];
  /** Non-deleted games per status, read back from the database after the import. */
  counts: { backlog: number; playing: number; completed: number };
  settingsWritten: boolean;
}

type GameRow = typeof games.$inferSelect;
type PlaythroughRow = typeof playthroughs.$inferSelect;
type CompletionRow = typeof completions.$inferSelect;
type AchievementRow = typeof achievements.$inferSelect;
type LookupRow = typeof lookupItems.$inferSelect;

const STATUS_RANK: Record<GameStatus, number> = { backlog: 0, playing: 1, completed: 2 };
const rank = (s: string): number => STATUS_RANK[s as GameStatus] ?? 0;

/** DATE columns come back as strings from both drivers, but be defensive. */
const isoDay = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);

/** Keys of `planned` whose existing value is null and planned value is not. */
function fillNulls<T extends Record<string, unknown>>(
  existing: Record<string, unknown>,
  planned: T,
  fields: readonly (keyof T & string)[],
): Partial<T> {
  const patch: Partial<T> = {};
  for (const f of fields) {
    if (existing[f] == null && planned[f] != null) patch[f] = planned[f];
  }
  return patch;
}

const isEmpty = (o: object): boolean => Object.keys(o).length === 0;

const GAME_FILL_FIELDS = [
  "releaseYear",
  "platform",
  "genre",
  "priority",
  "hltbMainMin",
  "hltbExtraMin",
  "hltb100Min",
  "addedOn",
  "notes",
  "backloggdUrl",
  "hltbUrl",
] as const;
const PLAYTHROUGH_FILL_FIELDS = ["startedOn", "currentArea", "lastPlayedOn", "notes", "hltbMainMin", "hltbExtraMin", "hltb100Min"] as const;
const COMPLETION_FILL_FIELDS = ["startedOn", "playedMin", "score", "hundredPercent", "recommend", "notes", "hltbMainMin"] as const;
const ACHIEVEMENT_FILL_FIELDS = ["description", "unlockedOn", "rarityPct", "notes"] as const;
const LOOKUP_FILL_FIELDS = ["hltbMainMin", "hltbExtraMin", "hltb100Min", "matchedAs", "matchPct", "notes"] as const;

const lookupKey = (name: string, status: string) => `${name.trim().toLocaleLowerCase("en")}\u0000${status}`;
const achievementKey = (name: string) => name.trim().toLocaleLowerCase("en");

function groupBy<T, K>(rows: T[], key: (r: T) => K): Map<K, T[]> {
  const m = new Map<K, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}

export async function applyImportPlan(db: Db, plan: ImportPlan, opts: ImportOptions): Promise<ImportResult> {
  return db.transaction((tx) => writePlan(tx, plan, opts));
}

async function writePlan(tx: Tx, plan: ImportPlan, opts: ImportOptions): Promise<ImportResult> {
  const now = new Date();
  const result: ImportResult = {
    mode: opts.mode,
    created: { games: 0, playthroughs: 0, completions: 0, achievements: 0, lookup: 0 },
    updated: { games: 0 },
    skipped: [],
    warnings: [...plan.warnings],
    nearDuplicates: [...plan.nearDuplicates],
    counts: { backlog: 0, playing: 0, completed: 0 },
    settingsWritten: false,
  };
  const dup = { games: 0, completions: 0, achievements: 0, lookup: 0 };

  if (opts.mode === "replace") {
    // Children first (FKs cascade anyway, but explicit is clearer and cheaper).
    await tx.delete(playSessions);
    await tx.delete(completions);
    await tx.delete(achievements);
    await tx.delete(playthroughs);
    await tx.delete(lookupItems);
    await tx.delete(games);
  }

  // ---- Snapshot of what already exists (empty after a replace) ----
  const existingGames = await tx.select().from(games).where(isNull(games.deletedAt)).orderBy(games.id);
  const gameByKey = new Map<string, GameRow>();
  for (const g of existingGames) if (!gameByKey.has(g.titleKey)) gameByKey.set(g.titleKey, g);
  const existingIds = existingGames.map((g) => g.id);
  const ptByGame = groupBy<PlaythroughRow, number>(
    existingIds.length ? await tx.select().from(playthroughs).where(inArray(playthroughs.gameId, existingIds)) : [],
    (r) => r.gameId,
  );
  const compByGame = groupBy<CompletionRow, number>(
    existingIds.length ? await tx.select().from(completions).where(inArray(completions.gameId, existingIds)) : [],
    (r) => r.gameId,
  );
  const achByGame = groupBy<AchievementRow, number>(
    existingIds.length ? await tx.select().from(achievements).where(inArray(achievements.gameId, existingIds)) : [],
    (r) => r.gameId,
  );

  // Near-duplicates between imported titles and titles already in the library (merge only).
  if (opts.mode === "merge" && existingGames.length) {
    const looseExisting = new Map<string, string>();
    for (const g of existingGames) if (!looseExisting.has(similarTitleKey(g.title))) looseExisting.set(similarTitleKey(g.title), g.title);
    const seen = new Set(result.nearDuplicates.map((p) => [titleKey(p.a), titleKey(p.b)].sort().join("\u0000")));
    for (const p of plan.games) {
      if (gameByKey.has(p.key)) continue;
      const other = looseExisting.get(similarTitleKey(p.game.title));
      if (other === undefined || titleKey(other) === p.key) continue;
      const id = [titleKey(other), p.key].sort().join("\u0000");
      if (seen.has(id)) continue;
      seen.add(id);
      result.nearDuplicates.push({ a: other, b: p.game.title });
    }
  }

  // ---- Games and their children ----
  const finalGameIdByKey = new Map<string, number>();
  for (const g of existingGames) if (!finalGameIdByKey.has(g.titleKey)) finalGameIdByKey.set(g.titleKey, g.id);

  // A price with no currency takes the one you use.
  const currency = plan.games.some((p) => p.game.paidMinor !== null && !p.game.paidCurrency) ? (await paidCurrencies(tx)).preferred : null;

  for (const item of plan.games) {
    const planned = item.game.paidMinor === null || item.game.paidCurrency ? item : { ...item, game: { ...item.game, paidCurrency: currency } };
    const existing = gameByKey.get(planned.key);
    if (!existing) {
      const gameId = await insertGame(tx, planned, now);
      result.created.games++;
      finalGameIdByKey.set(planned.key, gameId);
      await writeChildren(tx, planned, gameId, null, planned.game.status, [], [], [], result, dup);
      continue;
    }

    // Matched: fill gaps, move status forward only.
    const patch: Partial<typeof games.$inferInsert> = fillNulls(existing, planned.game, GAME_FILL_FIELDS);
    if (existing.paidMinor === null && planned.game.paidMinor !== null) Object.assign(patch, { paidMinor: planned.game.paidMinor, paidCurrency: planned.game.paidCurrency });
    let status = existing.status;
    if (rank(planned.game.status) > rank(existing.status)) {
      status = planned.game.status;
      patch.status = status;
      patch.statusChangedAt = now;
    }
    if (!isEmpty(patch)) {
      await tx.update(games).set(patch).where(eq(games.id, existing.id));
      result.updated.games++;
    }
    const created = await writeChildren(
      tx,
      planned,
      existing.id,
      existing.status,
      status,
      ptByGame.get(existing.id) ?? [],
      compByGame.get(existing.id) ?? [],
      achByGame.get(existing.id) ?? [],
      result,
      dup,
    );
    if (isEmpty(patch) && !created) dup.games++;
  }

  // ---- Lookup queue ----
  const existingLookup: LookupRow[] = opts.mode === "merge" ? await tx.select().from(lookupItems) : [];
  const lookupByKey = new Map<string, LookupRow>();
  for (const l of existingLookup) if (!lookupByKey.has(lookupKey(l.name, l.status))) lookupByKey.set(lookupKey(l.name, l.status), l);
  for (const item of plan.lookup) {
    const k = lookupKey(item.name, item.status);
    const linked = linkedGameId(item, finalGameIdByKey);
    const existing = lookupByKey.get(k);
    if (existing) {
      const patch: Partial<typeof lookupItems.$inferInsert> = fillNulls(existing, item, LOOKUP_FILL_FIELDS);
      if (existing.gameId == null && linked != null) patch.gameId = linked;
      if (!isEmpty(patch)) await tx.update(lookupItems).set(patch).where(eq(lookupItems.id, existing.id));
      else dup.lookup++;
      continue;
    }
    const [row] = await tx
      .insert(lookupItems)
      .values({ ...item, gameId: linked })
      .returning();
    if (row) lookupByKey.set(k, row);
    result.created.lookup++;
  }

  // ---- Settings ----
  if (opts.includeSettings && plan.settings) {
    await tx
      .insert(settings)
      .values({ id: 1, data: plan.settings })
      .onConflictDoUpdate({ target: settings.id, set: { data: plan.settings, updatedAt: now } });
    result.settingsWritten = true;
  }

  // ---- Summary ----
  if (dup.games) result.skipped.push(`${plural(dup.games, "game was", "games were")} already up to date.`);
  if (dup.completions) result.skipped.push(`${plural(dup.completions, "completion", "completions")} already existed.`);
  if (dup.achievements) result.skipped.push(`${plural(dup.achievements, "achievement", "achievements")} already existed.`);
  if (dup.lookup) result.skipped.push(`${plural(dup.lookup, "lookup item", "lookup items")} already existed.`);

  const rows = await tx
    .select({ status: games.status, n: sql<number>`count(*)::int` })
    .from(games)
    .where(isNull(games.deletedAt))
    .groupBy(games.status);
  for (const r of rows) {
    if (r.status === "backlog" || r.status === "playing" || r.status === "completed") result.counts[r.status] = Number(r.n);
  }

  const c = plan.counts;
  await tx.insert(activity).values({
    action: "import",
    summary: `Imported ${opts.label ?? "data"}${opts.mode === "replace" ? " (replacing everything)" : ""}: ${c.backlog} backlog, ${c.playing} playing, ${c.completed} completed`,
    undo: null,
    source: opts.source ?? "ui",
  });

  return result;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Lookup items marked Added/Duplicate point at the library game they matched. */
function linkedGameId(item: PlannedLookup, ids: Map<string, number>): number | null {
  if (item.status !== "Added" && item.status !== "Duplicate") return null;
  return ids.get(titleKey(item.matchedAs ?? item.name)) ?? ids.get(titleKey(item.name)) ?? null;
}

async function insertGame(tx: Tx, planned: PlannedGame, now: Date): Promise<number> {
  const [row] = await tx
    .insert(games)
    .values({ ...planned.game, titleKey: titleKey(planned.game.title), statusChangedAt: now })
    .returning({ id: games.id });
  if (!row) throw new Error(`Could not insert "${planned.game.title}".`);
  return row.id;
}

async function insertPlaythrough(tx: Tx, gameId: number, pt: PlannedPlaythrough, active: boolean): Promise<number> {
  const [row] = await tx
    .insert(playthroughs)
    .values({ ...pt, gameId, active })
    .returning({ id: playthroughs.id });
  if (!row) throw new Error("Could not insert a playthrough.");
  return row.id;
}

/** Merge a planned playthrough into an existing one: max played time, fill empty fields. */
function playthroughPatch(existing: PlaythroughRow, planned: PlannedPlaythrough): Partial<typeof playthroughs.$inferInsert> {
  const patch: Partial<typeof playthroughs.$inferInsert> = fillNulls(existing, planned, PLAYTHROUGH_FILL_FIELDS);
  if (planned.playedMin > existing.playedMin) patch.playedMin = planned.playedMin;
  if (!existing.playedWith.length && planned.playedWith?.length) patch.playedWith = planned.playedWith;
  return patch;
}

/** Names from the file go on a run only where it has none. */
async function fillRunNames(tx: Tx, playthroughId: number, names: string[] | undefined): Promise<boolean> {
  if (!names?.length) return false;
  const rows = await tx
    .update(playthroughs)
    .set({ playedWith: names })
    .where(and(eq(playthroughs.id, playthroughId), sql`cardinality(${playthroughs.playedWith}) = 0`))
    .returning({ id: playthroughs.id });
  return rows.length > 0;
}

/**
 * Playthrough, completions and achievements for one game. `prevStatus` is the existing game's status before the
 * import (null for a new game), `status` the status after it. Returns whether anything was inserted or changed.
 */
async function writeChildren(
  tx: Tx,
  planned: PlannedGame,
  gameId: number,
  prevStatus: string | null,
  status: string,
  existingPts: PlaythroughRow[],
  existingComps: CompletionRow[],
  existingAchs: AchievementRow[],
  result: ImportResult,
  dup: { completions: number; achievements: number },
): Promise<boolean> {
  let changed = false;
  const title = planned.game.title;
  const active = existingPts.find((p) => p.active);

  // Playthrough a new completion should link to (a closed playthrough), resolved lazily.
  let closedPtId: number | null = null;
  let closedPtPending: PlannedPlaythrough | null = null;

  const pt = planned.playthrough;
  if (status === "playing") {
    if (pt?.active) {
      if (!active) {
        await insertPlaythrough(tx, gameId, pt, true);
        result.created.playthroughs++;
        changed = true;
      } else {
        const patch = playthroughPatch(active, pt);
        if (!isEmpty(patch)) {
          await tx.update(playthroughs).set(patch).where(eq(playthroughs.id, active.id));
          changed = true;
        }
      }
    }
  } else if (status === "completed") {
    if (pt?.active) {
      result.skipped.push(`"${title}" is already completed, so its now-playing row was not imported.`);
    }
    if (active && prevStatus === "playing") {
      // The game just moved to completed: close its open playthrough and attach new completions to it.
      const patch = { ...(pt && !pt.active ? playthroughPatch(active, pt) : {}), active: false };
      await tx.update(playthroughs).set(patch).where(eq(playthroughs.id, active.id));
      closedPtId = active.id;
      changed = true;
    } else if (pt && !pt.active) {
      closedPtPending = pt; // inserted only if a completion is actually created
    }
  }

  // Completions: one per (game, completed_on).
  const compByDate = new Map<string, CompletionRow | PlannedCompletion>();
  for (const c of existingComps) compByDate.set(isoDay(c.completedOn) ?? "", c);
  for (const c of planned.completions) {
    const existing = compByDate.get(c.completedOn);
    if (existing) {
      if ("id" in existing) {
        const patch: Partial<typeof completions.$inferInsert> = fillNulls(existing, c, COMPLETION_FILL_FIELDS);
        let named = false;
        if (existing.playthroughId !== null) named = await fillRunNames(tx, existing.playthroughId, c.playedWith);
        else if (!existing.playedWith.length && c.playedWith?.length) patch.playedWith = c.playedWith;
        if (!isEmpty(patch)) await tx.update(completions).set(patch).where(eq(completions.id, existing.id));
        if (named || !isEmpty(patch)) changed = true;
        else dup.completions++;
      } else {
        result.skipped.push(`"${title}" lists two completions on ${c.completedOn}; kept the first.`);
      }
      continue;
    }
    if (closedPtId == null && closedPtPending) {
      closedPtId = await insertPlaythrough(tx, gameId, closedPtPending, false);
      result.created.playthroughs++;
      closedPtPending = null;
    }
    // Names stay on the run when the completion has one.
    if (closedPtId != null) await fillRunNames(tx, closedPtId, c.playedWith);
    const [row] = await tx
      .insert(completions)
      .values({ ...c, ...(closedPtId != null ? { playedWith: [] } : {}), gameId, playthroughId: closedPtId })
      .returning();
    compByDate.set(c.completedOn, row ?? c);
    result.created.completions++;
    changed = true;
  }

  // Achievements: one per (game, lower(name)).
  const achByName = new Map<string, AchievementRow | PlannedAchievement>();
  for (const a of existingAchs) achByName.set(achievementKey(a.name), a);
  for (const a of planned.achievements) {
    const k = achievementKey(a.name);
    const existing = achByName.get(k);
    if (existing) {
      if ("id" in existing) {
        const patch: Partial<typeof achievements.$inferInsert> = fillNulls(existing, a, ACHIEVEMENT_FILL_FIELDS);
        // Unlocking only ever moves forward.
        if (existing.status === "Locked" && a.status === "Unlocked") patch.status = "Unlocked";
        if (existing.status === "Locked" && a.status !== "Unlocked") delete patch.unlockedOn;
        if (!isEmpty(patch)) {
          await tx.update(achievements).set(patch).where(eq(achievements.id, existing.id));
          changed = true;
        } else dup.achievements++;
      }
      continue;
    }
    const [row] = await tx
      .insert(achievements)
      .values({ ...a, gameId })
      .returning();
    achByName.set(k, row ?? a);
    result.created.achievements++;
    changed = true;
  }

  return changed;
}

/** Number of rows in the games table, soft-deleted ones included. */
export async function countGames(db: Db | Tx): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(games);
  return Number(row?.n ?? 0);
}
