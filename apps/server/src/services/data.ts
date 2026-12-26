import { and, asc, count, desc, eq, gte, isNull, lte } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { record, type ActivitySource } from "../activity.ts";
import { todayIn, type PlaySource, type TrackerData } from "@gt/core";
import type { Db, Tx } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { toAchievement, toCompletion, toGame, toPlaythrough } from "../db/mappers.ts";
import { forgetPlayTimes } from "../steam/play-times.ts";
import { forgetUntracked } from "../steam/untracked.ts";

const { games, playthroughs, completions, achievements } = schema;

/** Everything the calculation module needs: non-deleted games and their children, ordered by id. */
export async function loadTrackerData(db: Db | Tx): Promise<TrackerData> {
  const live = isNull(games.deletedAt);
  const [g, p, c, a] = await Promise.all([
    db.select().from(games).where(live).orderBy(asc(games.id)),
    db
      .select({ row: playthroughs })
      .from(playthroughs)
      .innerJoin(games, eq(games.id, playthroughs.gameId))
      .where(live)
      .orderBy(asc(playthroughs.id)),
    db
      .select({ row: completions })
      .from(completions)
      .innerJoin(games, eq(games.id, completions.gameId))
      .where(live)
      .orderBy(asc(completions.id)),
    db
      .select({ row: achievements })
      .from(achievements)
      .innerJoin(games, eq(games.id, achievements.gameId))
      .where(live)
      .orderBy(asc(achievements.id)),
  ]);
  return {
    games: g.map(toGame),
    playthroughs: p.map((r) => toPlaythrough(r.row)),
    completions: c.map((r) => toCompletion(r.row)),
    achievements: a.map((r) => toAchievement(r.row)),
  };
}

/** The day each backlog game's row was made in the app, in the server's time zone (to tell an import day apart). */
export async function backlogCreatedDays(db: Db | Tx, timeZone: string): Promise<Map<number, string>> {
  const rows = await db
    .select({ id: games.id, createdAt: games.createdAt })
    .from(games)
    .where(and(isNull(games.deletedAt), eq(games.status, "backlog")));
  return new Map(rows.map((r) => [r.id, todayIn(timeZone, r.createdAt)]));
}

export interface SessionListItem {
  id: number;
  playedOn: string;
  minutes: number;
  note: string | null;
  source: PlaySource;
  /** Minutes per local hour of that day; left out when the time of day isn't known. */
  hours?: Record<string, number>;
  playthroughId: number;
  gameId: number;
  title: string;
}

/**
 * Logged play sessions of games that aren't deleted, newest first.
 * `from`/`to` are inclusive dates; `gameId` narrows to one game.
 */
export async function listSessions(db: Db | Tx, f: { from?: string; to?: string; gameId?: number } = {}): Promise<SessionListItem[]> {
  const { playSessions } = schema;
  const conds = [
    isNull(games.deletedAt),
    f.from ? gte(playSessions.playedOn, f.from) : undefined,
    f.to ? lte(playSessions.playedOn, f.to) : undefined,
    f.gameId != null ? eq(games.id, f.gameId) : undefined,
  ].filter(Boolean);
  const rows = await db
    .select({
      id: playSessions.id,
      playedOn: playSessions.playedOn,
      minutes: playSessions.minutes,
      note: playSessions.note,
      source: playSessions.source,
      hours: playSessions.hours,
      playthroughId: playSessions.playthroughId,
      gameId: games.id,
      title: games.title,
    })
    .from(playSessions)
    .innerJoin(playthroughs, eq(playthroughs.id, playSessions.playthroughId))
    .innerJoin(games, eq(games.id, playthroughs.gameId))
    .where(and(...conds))
    .orderBy(desc(playSessions.playedOn), desc(playSessions.id));
  return rows.map(({ hours, ...r }) => (hours ? { ...r, hours } : r)) as SessionListItem[];
}

export interface ResetCounts {
  games: number;
  completions: number;
  achievements: number;
  lookupItems: number;
  playthroughs: number;
  playSessions: number;
  runNotes: number;
  lists: number;
  listItems: number;
  suggestions: number;
  notifications: number;
  gamePrices: number;
  pricePoints: number;
  activity: number;
}

/** Row counts of everything "Start fresh" deletes (games = games not in the trash). */
export async function resetCounts(db: Db | Tx): Promise<ResetCounts> {
  const c = async (table: PgTable, where?: SQL): Promise<number> => {
    const [r] = (await db.select({ n: count() }).from(table as never).where(where)) as { n: number }[];
    return Number(r?.n ?? 0);
  };
  const s = schema;
  return {
    games: await c(s.games, isNull(s.games.deletedAt)),
    completions: await c(s.completions),
    achievements: await c(s.achievements),
    lookupItems: await c(s.lookupItems),
    playthroughs: await c(s.playthroughs),
    playSessions: await c(s.playSessions),
    runNotes: await c(s.runNotes),
    lists: await c(s.lists),
    listItems: await c(s.listItems),
    suggestions: await c(s.suggestions),
    notifications: await c(s.notifications),
    gamePrices: await c(s.gamePrices),
    pricePoints: await c(s.pricePoints),
    activity: await c(s.activity),
  };
}

/**
 * Delete every game and everything that hangs off it, in one transaction, with plain DELETEs (no DROP/TRUNCATE).
 * Keeps settings, auth sessions and the migrations table. Not undoable: the caller writes a backup first.
 * Afterwards a single "data.reset" activity (no undo) is the only log entry.
 */
export async function resetAllData(db: Db, source: ActivitySource): Promise<ResetCounts> {
  const s = schema;
  return db.transaction(async (tx) => {
    const counts = await resetCounts(tx);
    for (const t of [s.pricePoints, s.gamePrices, s.playSessions, s.runNotes, s.completions, s.achievements, s.suggestions, s.notifications, s.lookupItems, s.playthroughs, s.listItems, s.lists, s.games, s.activity]) {
      await tx.delete(t);
    }
    await forgetUntracked(tx);
    await forgetPlayTimes(tx);
    await record(tx, { action: "data.reset", summary: "Started fresh: deleted all games and lookup items", undo: null, source });
    return counts;
  });
}
