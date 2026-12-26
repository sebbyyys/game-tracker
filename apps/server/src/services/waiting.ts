/**
 * Play time a tracker saw before a game was started. It waits in the game's open "start playing" suggestion and goes on
 * the run however the game is started (lifecycle.ts), or on a later Steam sync for a game started without it
 * (steam/playtime-sync.ts).
 */
import { and, eq, isNull } from "drizzle-orm";
import { lifetimeMin, SOURCE_LABEL, type Completion, type DayMinutes, type Game, type PlaySource, type Playthrough, type Suggestion, type WaitingTime } from "@gt/core";
import { restoreOp, type UndoOp } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import { suggestions } from "../db/schema.ts";

export interface Waiting {
  row: typeof suggestions.$inferSelect;
  minutes: number;
  days: DayMinutes[];
  /** The lifetime play time before the first of these minutes. */
  beforeMin: number;
  src: { source: string; label: string };
}

export function waitingFrom(row: typeof suggestions.$inferSelect, today: string): Waiting {
  const p = row.payload as Suggestion["payload"];
  const minutes = Math.max(0, Math.round(p.playedMin ?? 0));
  const source = p.source ?? "steam";
  return {
    row,
    minutes,
    days: p.days?.length ? p.days : [{ date: today, minutes }],
    beforeMin: p.beforeMin ?? (p.steamPlaytimeMin ?? minutes) - minutes,
    src: { source, label: p.label ?? SOURCE_LABEL[source as PlaySource] ?? "a tracker" },
  };
}

const open = (gameId: number) => and(eq(suggestions.gameId, gameId), eq(suggestions.kind, "start_playing"), isNull(suggestions.resolvedAt));

/** The game's open "start playing" suggestion, locked for the change that takes it. */
export async function openWaiting(tx: Tx, gameId: number, today: string): Promise<Waiting | null> {
  const [row] = await tx.select().from(suggestions).where(open(gameId)).for("update");
  return row ? waitingFrom(row, today) : null;
}

/** The same, only to look. */
export async function peekWaiting(db: Db | Tx, gameId: number, today: string): Promise<Waiting | null> {
  const [row] = await db.select().from(suggestions).where(open(gameId));
  return row ? waitingFrom(row, today) : null;
}

/** Resolve the suggestion; undoing the change opens it again. */
export async function resolveWaiting(tx: Tx, w: Waiting, resolution: "accepted" | "dismissed", undo: UndoOp[]): Promise<void> {
  const values = { resolvedAt: new Date(), resolution };
  undo.push(restoreOp("suggestions", w.row, values));
  await tx.update(suggestions).set(values).where(eq(suggestions.id, w.row.id));
}

/** What a new run's clock starts at when `beforeMin` had been played before the minutes going onto it. */
export const clockBefore = (beforeMin: number, pts: readonly Pick<Playthrough, "playedMin">[], comps: readonly Pick<Completion, "playthroughId" | "playedMin">[]): number =>
  lifetimeMin({ steamPlaytimeMin: Math.max(0, beforeMin) }, pts, comps);

/** The waiting time of a game that can be started, as the game's page shows it. */
export async function waitingTimeFor(
  db: Db,
  { game, playthroughs, completions }: { game: Pick<Game, "id" | "status">; playthroughs: readonly Playthrough[]; completions: readonly Completion[] },
  today: string,
): Promise<WaitingTime | null> {
  const w = game.status === "playing" ? null : await peekWaiting(db, game.id, today);
  if (!w?.minutes) return null;
  return { source: w.src.label, minutes: w.minutes, days: w.days.map((d) => ({ date: d.date, minutes: d.minutes })), clockMin: clockBefore(w.beforeMin, playthroughs, completions) };
}
