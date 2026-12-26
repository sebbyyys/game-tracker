/**
 * Applies minutes a sync or tracker saw to one game: the one place that decides what play time does.
 *  - playing: added to the active run (one row per day per source);
 *  - backlog (and owned, when `requireOwned`): started right away ("auto", for a game with no earlier runs) or offered as a
 *    start-playing suggestion with a continue / new run choice ("ask", or any game with runs); nothing when "off";
 *  - completed: always the suggestion (its run is closed), never started on its own; Continue reopens the run (the
 *    completion stays), New run starts one;
 *  - anything else: nothing.
 * Used by the Steam play time sync and the third-party time sources. Undo ops go onto `undo`.
 */
import { and, eq } from "drizzle-orm";
import type { DayMinutes, PlaySource } from "@gt/core";
import { restoreOp, type UndoOp } from "../activity.ts";
import type { Tx } from "../db/client.ts";
import type { GameRow } from "../db/mappers.ts";
import { playthroughs } from "../db/schema.ts";
import { startContext, startFromSteam } from "../services/lifecycle.ts";
import { addSteamDays } from "../steam/steam-days.ts";
import { suggestStartPlaying } from "../steam/suggestions.ts";

export interface GainInput {
  game: Pick<GameRow, "id" | "status">;
  source: PlaySource;
  /** Words for the source in notes and suggestions ("Steam", "Prism"). */
  label: string;
  /** Minutes gained, and the days they were played on (sums to `delta`). */
  delta: number;
  parts: DayMinutes[];
  mode: "ask" | "auto" | "off";
  today: string;
  now: Date;
  timeZone: string;
  /** The game's lifetime play time before this gain (the clock of a new run when earlier runs exist). */
  beforeMin: number;
  /** The source's lifetime total after the gain, kept in a suggestion's payload. */
  totalMin: number;
  /** Backlog games only react when they are owned (Steam) and gained at least `minDelta` minutes. */
  backlogOk?: boolean;
  minDelta?: number;
  /** The user asked for this (the timer): a backlog game starts instead of being suggested. */
  explicit?: boolean;
}

export type GainResult = "session" | "started" | "suggested" | "none";

export async function applyGain(tx: Tx, o: GainInput, undo: UndoOp[]): Promise<GainResult> {
  if (o.delta <= 0 || (o.mode === "off" && !o.explicit)) return "none";
  const src = { source: o.source, label: o.label };
  const latest = o.parts[o.parts.length - 1]?.date ?? o.today;
  if (o.game.status === "playing") {
    const [pt] = await tx.select().from(playthroughs).where(and(eq(playthroughs.gameId, o.game.id), eq(playthroughs.active, true))).for("update");
    if (!pt) return "none";
    await addSteamDays(tx, pt.id, o.parts, undo, src);
    const lastPlayedOn = pt.lastPlayedOn && pt.lastPlayedOn > latest ? pt.lastPlayedOn : latest;
    const changes = { playedMin: pt.playedMin + o.delta, lastPlayedOn };
    undo.push(restoreOp("playthroughs", pt, changes));
    await tx.update(playthroughs).set(changes).where(eq(playthroughs.id, pt.id));
    return "session";
  }
  if (o.game.status === "completed" || (o.game.status === "backlog" && (o.backlogOk ?? true))) {
    if (o.delta < (o.minDelta ?? 1)) return "none";
    const sc = await startContext(tx, o.game.id, o.today);
    // Auto only starts a game with no earlier runs; one with runs asks (continue or new run). A timer always starts.
    if (o.game.status !== "completed" && (o.explicit || (o.mode === "auto" && !sc.hasRuns))) {
      await startFromSteam(tx, o.game.id, { today: o.today, extra: { minutes: o.delta, days: o.parts, beforeMin: o.beforeMin, src }, mode: o.explicit ? undefined : "new" }, undo);
      return "started";
    }
    const r = await suggestStartPlaying(tx, o.game, { delta: o.delta, steamPlaytimeMin: o.totalMin, beforeMin: o.beforeMin, parts: o.parts, ctx: sc, src }, { now: o.now, timeZone: o.timeZone });
    return r === "created" ? "suggested" : "none";
  }
  return "none";
}
