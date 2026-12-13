import { and, asc, desc, eq, gte, isNull, lte } from "drizzle-orm";
import type { TrackerData } from "@gt/core";
import type { Db, Tx } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { toAchievement, toCompletion, toGame, toPlaythrough } from "../db/mappers.ts";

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

export interface SessionListItem {
  id: number;
  playedOn: string;
  minutes: number;
  note: string | null;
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
      playthroughId: playSessions.playthroughId,
      gameId: games.id,
      title: games.title,
    })
    .from(playSessions)
    .innerJoin(playthroughs, eq(playthroughs.id, playSessions.playthroughId))
    .innerJoin(games, eq(games.id, playthroughs.gameId))
    .where(and(...conds))
    .orderBy(desc(playSessions.playedOn), desc(playSessions.id));
  return rows as SessionListItem[];
}
