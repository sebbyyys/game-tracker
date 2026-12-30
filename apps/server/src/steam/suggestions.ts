/**
 * Suggestions: things Steam data suggests, shown until accepted or dismissed.
 *  - start_playing: a backlog or completed game gained play time on Steam or another tracker (payload.playedMin accumulates until resolved).
 *  - mark_complete: the story-finish achievement unlocked, or every achievement is unlocked.
 * At most one open suggestion per game and kind. A dismissed start_playing is not suggested again for 30 days;
 * a dismissed mark_complete is never suggested again for the same achievement (every-achievement: 30 days).
 */
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { formatDuration, isFirstRun, mergeDays, runTime, todayIn, type DayMinutes, type Game, type Suggestion } from "@gt/core";
import type { Db, Tx } from "../db/client.ts";
import { toCompletion, toGame, toPlaythrough, type GameRow } from "../db/mappers.ts";
import { completions, games, playthroughs, suggestions } from "../db/schema.ts";
import type { FullAchievement } from "../import/steam.ts";
import { startFromSteam } from "../services/lifecycle.ts";
import { ConflictError, NotFoundError } from "../services/errors.ts";
import { record, type ActivitySource, type UndoOp } from "../activity.ts";

export const DISMISS_DAYS = 30;
const DAY_MS = 86_400_000;

export const STORY_FINISH =
  /\b(beat|finish(ed)?|complete(d)?) the (main )?(game|story|campaign)\b|\bcredits\b|\bthe end\b|\bending\b|\bepilogue\b|\bfinal (boss|chapter|mission)\b/i;

type Payload = Suggestion["payload"];

const shortDate = (d: Date, tz: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: tz }).format(d);
const minutesText = (m: number) => (m >= 60 ? formatDuration(m) : `${m}m`);

const toSuggestion = (r: { s: typeof suggestions.$inferSelect; g: GameRow }): Suggestion => ({
  id: r.s.id,
  gameId: r.s.gameId,
  title: r.g.title,
  status: toGame(r.g).status,
  kind: r.s.kind as Suggestion["kind"],
  reason: r.s.reason,
  payload: r.s.payload as Payload,
  createdAt: r.s.createdAt.toISOString(),
});

/** Open suggestions still relevant to their game, newest first. */
export async function listSuggestions(db: Db): Promise<Suggestion[]> {
  const rows = await db
    .select({ s: suggestions, g: games })
    .from(suggestions)
    .innerJoin(games, eq(games.id, suggestions.gameId))
    .where(
      and(
        isNull(suggestions.resolvedAt),
        isNull(games.deletedAt),
        // A suggestion goes stale when the game moved on without it.
        sql`((${suggestions.kind} = 'start_playing' and ${games.status} in ('backlog', 'completed')) or (${suggestions.kind} = 'mark_complete' and ${games.status} <> 'completed'))`,
      ),
    )
    .orderBy(desc(suggestions.createdAt), desc(suggestions.id));
  return Promise.all(rows.map((r) => (r.s.kind === "mark_complete" ? withRunHours(db, toSuggestion(r), r.g) : toSuggestion(r))));
}

/** A "mark complete" suggestion pre-fills the finish window: with the run's time as it is now, not as it was made. */
async function withRunHours(db: Db, s: Suggestion, game: GameRow): Promise<Suggestion> {
  const pts = (await db.select().from(playthroughs).where(eq(playthroughs.gameId, game.id))).map(toPlaythrough);
  const active = pts.find((p) => p.active);
  if (!active) return s;
  const comps = (await db.select().from(completions).where(eq(completions.gameId, game.id))).map(toCompletion);
  return { ...s, payload: { ...s.payload, playedMin: runTime(active, game.steamPlaytimeMin, isFirstRun(active, pts, comps)).runMin } };
}

export async function dismissSuggestion(db: Db, id: number): Promise<{ id: number }> {
  const [row] = await db.update(suggestions).set({ resolvedAt: new Date(), resolution: "dismissed" }).where(and(eq(suggestions.id, id), isNull(suggestions.resolvedAt))).returning({ id: suggestions.id });
  if (!row) throw await missingOrResolved(db, id);
  return { id };
}

async function missingOrResolved(db: Db | Tx, id: number) {
  const [r] = await db.select({ id: suggestions.id }).from(suggestions).where(eq(suggestions.id, id));
  return r ? new ConflictError("That suggestion was already dealt with.") : new NotFoundError("That suggestion doesn't exist.");
}

/**
 * start_playing: starts the game like the Start playing button (undoable), with the Steam minutes gained as the clock.
 * mark_complete: only resolves the suggestion; the UI opens the Mark complete dialog and calls this once that succeeded.
 */
export async function acceptSuggestion(
  db: Db,
  id: number,
  ctx: { today: string; source: ActivitySource; mode?: "new" | "continue" },
): Promise<{ result: Game | { id: number }; activityId: number | null }> {
  const [row] = await db
    .select({ s: suggestions, g: games })
    .from(suggestions)
    .innerJoin(games, eq(games.id, suggestions.gameId))
    .where(and(eq(suggestions.id, id), isNull(games.deletedAt)));
  if (!row) throw new NotFoundError("That suggestion doesn't exist.");
  // Finishing the game already answers "Mark complete?", so saying so again is fine.
  if (row.s.kind === "mark_complete" && row.s.resolution === "accepted") return { result: { id }, activityId: null };
  if (row.s.resolvedAt) throw new ConflictError("That suggestion was already dealt with.");
  const resolve = async () => {
    const [done] = await db.update(suggestions).set({ resolvedAt: new Date(), resolution: "accepted" }).where(and(eq(suggestions.id, id), isNull(suggestions.resolvedAt))).returning({ id: suggestions.id });
    if (!done) throw await missingOrResolved(db, id);
  };
  if (row.s.kind === "mark_complete") {
    await resolve();
    return { result: { id }, activityId: null };
  }
  if (row.g.status === "playing") throw new ConflictError("That game is already being played.");
  const started = await db.transaction(async (tx) => {
    const undo: UndoOp[] = [];
    // Resolves the suggestion with the start, so undoing it brings the offer back.
    const { summary, game } = await startFromSteam(tx, row.g.id, { today: ctx.today, mode: ctx.mode }, undo);
    const activityId = await record(tx, { action: "game.startPlaying", summary, undo, source: ctx.source });
    return { game, activityId };
  });
  return { result: started.game, activityId: started.activityId };
}

// ---------------------------------------------------------------------------------------------------------------
// Creating suggestions (called inside the sync transactions)

/** "You played 3h 00m on Steam since 11 Dec.": since `day` (yyyy-mm-dd), the first one whose time is waiting. */
const playedReason = (minutes: number, label: string, day: string) => `You played ${minutesText(minutes)} on ${label} since ${shortDate(new Date(`${day}T12:00:00Z`), "UTC")}.`;

/**
 * Create or refresh the open "start playing" suggestion for a backlog game that gained `delta` minutes. The payload keeps
 * every pending minute and its per-day split, plus the Steam lifetime before the first pending gain (`beforeMin`), and
 * what the choice looks like (earlier runs, the default mode, the run Continue would reopen).
 */
export async function suggestStartPlaying(
  tx: Tx,
  game: { id: number },
  info: { delta: number; steamPlaytimeMin: number; beforeMin: number; parts: DayMinutes[]; ctx: { hasRuns: boolean; mode: "new" | "continue"; runLabel: string | null }; src?: { source: string; label: string } },
  ctx: { now: Date; timeZone: string },
): Promise<"created" | "updated" | "skipped"> {
  const label = info.src?.label ?? "Steam";
  const choice = { hasRuns: info.ctx.hasRuns, runMode: info.ctx.mode, ...(info.ctx.runLabel ? { runLabel: info.ctx.runLabel } : {}), ...(info.src && info.src.source !== "steam" ? { source: info.src.source } : {}), ...(info.src?.source === "generic" ? { label: info.src.label } : {}) };
  const [open] = await tx.select().from(suggestions).where(and(eq(suggestions.gameId, game.id), eq(suggestions.kind, "start_playing"), isNull(suggestions.resolvedAt)));
  if (open) {
    const prev = open.payload as Payload;
    const playedMin = (prev.playedMin ?? 0) + info.delta;
    const days = mergeDays(prev.days ?? [], info.parts);
    // An offer from before days were kept: the day it was made is the best there is.
    const first = prev.days?.length ? days[0]!.date : todayIn(ctx.timeZone, open.createdAt);
    await tx
      .update(suggestions)
      .set({ payload: { playedMin, steamPlaytimeMin: info.steamPlaytimeMin, beforeMin: prev.beforeMin ?? info.beforeMin, days, ...choice }, reason: playedReason(playedMin, label, first) })
      .where(eq(suggestions.id, open.id));
    return "updated";
  }
  const since = new Date(ctx.now.getTime() - DISMISS_DAYS * DAY_MS);
  const [dismissed] = await tx
    .select({ id: suggestions.id })
    .from(suggestions)
    .where(and(eq(suggestions.gameId, game.id), eq(suggestions.kind, "start_playing"), eq(suggestions.resolution, "dismissed"), gt(suggestions.resolvedAt, since)))
    .limit(1);
  if (dismissed) return "skipped";
  const made = await tx
    .insert(suggestions)
    .values({
      gameId: game.id,
      kind: "start_playing",
      reason: playedReason(info.delta, label, info.parts[0]?.date ?? todayIn(ctx.timeZone, ctx.now)),
      payload: { playedMin: info.delta, steamPlaytimeMin: info.steamPlaytimeMin, beforeMin: info.beforeMin, days: info.parts, ...choice },
    })
    .onConflictDoNothing()
    .returning({ id: suggestions.id });
  return made.length ? "created" : "skipped";
}

/**
 * After a game's achievements were synced: suggest completing it when every achievement is unlocked, or when a
 * newly unlocked one looks like the story's end. Only for playing and backlog games.
 */
export async function suggestCompletion(
  tx: Tx,
  game: GameRow,
  list: FullAchievement[],
  newlyUnlocked: FullAchievement[],
  ctx: { now: Date },
): Promise<boolean> {
  if (game.status === "completed") return false;
  let reason: string | null = null;
  let achievement: string | undefined;
  if (list.length >= 1 && list.every((a) => a.unlockedOn)) {
    reason = "You've unlocked every achievement.";
  } else {
    const hit = newlyUnlocked.find((a) => STORY_FINISH.test(a.name) || (a.description != null && STORY_FINISH.test(a.description)));
    if (hit) {
      achievement = hit.name;
      reason = `You unlocked “${hit.name}” on Steam.`;
    }
  }
  if (!reason) return false;

  const [open] = await tx.select({ id: suggestions.id }).from(suggestions).where(and(eq(suggestions.gameId, game.id), eq(suggestions.kind, "mark_complete"), isNull(suggestions.resolvedAt)));
  if (open) return false;
  const dismissed = and(eq(suggestions.gameId, game.id), eq(suggestions.kind, "mark_complete"), eq(suggestions.resolution, "dismissed"));
  const [blocked] = await tx
    .select({ id: suggestions.id })
    .from(suggestions)
    .where(
      achievement !== undefined
        ? and(dismissed, sql`${suggestions.payload}->>'achievement' = ${achievement}`)
        : and(dismissed, sql`${suggestions.payload}->>'achievement' is null`, gt(suggestions.resolvedAt, new Date(ctx.now.getTime() - DISMISS_DAYS * DAY_MS))),
    )
    .limit(1);
  if (blocked) return false;

  const [pt] = await tx.select({ playedMin: playthroughs.playedMin }).from(playthroughs).where(and(eq(playthroughs.gameId, game.id), eq(playthroughs.active, true)));
  const playedMin = pt?.playedMin ?? game.steamPlaytimeMin ?? undefined;
  const payload: Payload = { ...(playedMin !== undefined ? { playedMin } : {}), ...(achievement ? { achievement } : {}) };
  const made = await tx.insert(suggestions).values({ gameId: game.id, kind: "mark_complete", reason, payload }).onConflictDoNothing().returning({ id: suggestions.id });
  return made.length > 0;
}
