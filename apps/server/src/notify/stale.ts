/**
 * Stale-game nudges. A game in Now playing that hasn't had a session for `staleAfterDays` gets one "Still playing …?"
 * notification per stale spell. It isn't repeated until the game is played again (and goes stale again) or twice the
 * threshold has passed. What was sent is kept in `meta` so a restart doesn't repeat it.
 */
import { and, eq, isNull } from "drizzle-orm";
import { daysBetween } from "@gt/core";
import type { Db } from "../db/client.ts";
import { games, meta, playthroughs } from "../db/schema.ts";

const KEY = "notify_stale";

export interface StaleCandidate {
  gameId: number;
  title: string;
  lastPlayedOn: string | null;
  startedOn: string | null;
}
/** Per game: the last-played date the nudge was sent for, and how many idle days it had then. */
export type StaleState = Record<string, { lastPlayedOn: string | null; sentIdle: number }>;
export interface StaleHit {
  gameId: number;
  title: string;
  idleDays: number;
}

/** Games in Now playing that are not on hold (an active run each), with the dates idleness is measured from. */
export async function staleCandidates(db: Db): Promise<StaleCandidate[]> {
  return db
    .select({ gameId: games.id, title: games.title, lastPlayedOn: playthroughs.lastPlayedOn, startedOn: playthroughs.startedOn })
    .from(playthroughs)
    .innerJoin(games, eq(games.id, playthroughs.gameId))
    .where(and(eq(playthroughs.active, true), eq(playthroughs.onHold, false), eq(games.status, "playing"), isNull(games.deletedAt)));
}

/** Which stale games to nudge now, and the state to keep. Games that aren't stale (any more) drop out of the state. */
export function planStale(cands: readonly StaleCandidate[], thresholdDays: number, today: string, state: StaleState): { send: StaleHit[]; state: StaleState } {
  const next: StaleState = {};
  const send: StaleHit[] = [];
  for (const c of cands) {
    const since = c.lastPlayedOn ?? c.startedOn;
    if (since === null) continue;
    const idle = daysBetween(since, today);
    if (idle < thresholdDays) continue;
    const prev = state[String(c.gameId)];
    const sameSpell = prev !== undefined && prev.lastPlayedOn === c.lastPlayedOn;
    if (sameSpell && !(idle >= thresholdDays * 2 && prev.sentIdle < thresholdDays * 2)) {
      next[String(c.gameId)] = prev;
      continue;
    }
    send.push({ gameId: c.gameId, title: c.title, idleDays: idle });
    next[String(c.gameId)] = { lastPlayedOn: c.lastPlayedOn, sentIdle: idle };
  }
  return { send, state: next };
}

export const staleBody = (idleDays: number) => `Last played ${idleDays} day${idleDays === 1 ? "" : "s"} ago.`;

export async function readStaleState(db: Db): Promise<StaleState> {
  const [row] = await db.select().from(meta).where(eq(meta.key, KEY));
  return row && row.value && typeof row.value === "object" && !Array.isArray(row.value) ? (row.value as StaleState) : {};
}
export async function writeStaleState(db: Db, state: StaleState): Promise<void> {
  await db.insert(meta).values({ key: KEY, value: state }).onConflictDoUpdate({ target: meta.key, set: { value: state } });
}
