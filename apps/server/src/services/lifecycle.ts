/**
 * Game lifecycle: backlog → playing → completed (and back), sessions, playthroughs and completions.
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import {
  buildRuns,
  continuableRun,
  continuedFrom,
  defaultStartMode,
  earlierMin,
  firstRunClockMin,
  formatDuration,
  isFirstRun,
  lifetimeMin,
  liftedRun,
  outsideRunText,
  RUN_RESULTS,
  runDays,
  runTime,
  storyMinAt,
  TARGETS,
  type Completion,
  type DayMinutes,
  type Game,
  type Playthrough,
  type Recommend,
  type RunResult,
  type Target,
} from "@gt/core";
import {
  changedValues,
  record,
  restoreOp,
  rowKey,
  toJsonRow,
  type ActivitySource,
  type Mutation,
  type StoredUndo,
  type UndoOp,
} from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import {
  completionPatchValues,
  playthroughPatchValues,
  toCompletion,
  toGame,
  toPlaySession,
  toPlaythrough,
  v,
  type CompletionPatch,
  type CompletionRow,
  type GameRow,
  type PlaySession,
  type PlaythroughPatch,
  type PlaythroughRow,
} from "../db/mappers.ts";
import { addSteamDays } from "../steam/steam-days.ts";
import { editSummary } from "./edit-words.ts";
import { ConflictError, isServiceError, NotFoundError, ValidationError } from "./errors.ts";
import { requireGameRow } from "./games.ts";
import { clockBefore, openWaiting, resolveWaiting, type Waiting } from "./waiting.ts";

const { activity, games, playthroughs, playSessions, runNotes, completions, suggestions } = schema;

async function activePlaythrough(tx: Tx, gameId: number): Promise<PlaythroughRow | undefined> {
  const [pt] = await tx
    .select()
    .from(playthroughs)
    .where(and(eq(playthroughs.gameId, gameId), eq(playthroughs.active, true)))
    .for("update");
  return pt;
}

/** Load a playthrough whose game is not deleted. */
export async function requirePlaythrough(tx: Tx, id: number): Promise<{ pt: PlaythroughRow; game: GameRow }> {
  const [r] = await tx
    .select({ pt: playthroughs, game: games })
    .from(playthroughs)
    .innerJoin(games, eq(games.id, playthroughs.gameId))
    .where(and(eq(playthroughs.id, id), isNull(games.deletedAt)))
    .for("update");
  if (!r) throw new NotFoundError("That playthrough doesn't exist.");
  return r;
}

async function setGame(tx: Tx, row: GameRow, values: Partial<typeof games.$inferInsert>, undo: UndoOp[]) {
  const changes = changedValues(row, values);
  if (changes.status !== undefined) changes.statusChangedAt = new Date();
  if (Object.keys(changes).length === 0) return row;
  undo.push(restoreOp("games", row, changes));
  const [u] = await tx.update(games).set(changes).where(eq(games.id, row.id)).returning();
  return u!;
}

async function setPlaythrough(
  tx: Tx,
  row: PlaythroughRow,
  values: Partial<typeof playthroughs.$inferInsert>,
  undo: UndoOp[],
) {
  const changes = changedValues(row, values);
  if (Object.keys(changes).length === 0) return row;
  undo.push(restoreOp("playthroughs", row, changes));
  const [u] = await tx.update(playthroughs).set(changes).where(eq(playthroughs.id, row.id)).returning();
  return u!;
}

// ---------------------------------------------------------------------------------------------------------------

export interface StartPlayingInput {
  target: Target;
  platform?: string | null;
  /** Defaults to the first day of the waiting time that goes on the run, else `today`. */
  startedOn?: string;
  /**
   * Minutes already on the game's clock. Default 0, or the game's lifetime total for a "new" run.
   * (Ignored when continuing.)
   */
  clockStartMin?: number;
  /**
   * "new": a new run (its clock starts at the lifetime total unless `clockStartMin` is given).
   * "continue": reopen the latest run that isn't playing, keeping its hours. Without a mode: a new run with the clock as given.
   */
  mode?: "new" | "continue";
  /** Optional run name, e.g. "100%". */
  name?: string | null;
  /**
   * Play time a tracker saw before this start (the game's open "start playing" suggestion) goes on the run. false starts
   * without it and dismisses the suggestion. Default true.
   */
  waitingTime?: boolean;
  /** A waiting day to leave out, because you are logging that day yourself. */
  skipWaitingDay?: string;
  today: string;
}

export interface LifecycleResult {
  game: Game;
  playthrough: Playthrough | null;
}

/** backlog → playing, or completed → playing as a replay (sets playedBefore). */
export async function startPlaying(
  db: Db,
  gameId: number,
  input: StartPlayingInput,
  source: ActivitySource,
): Promise<Mutation<LifecycleResult>> {
  validateStart(input);
  return db.transaction(async (tx) => {
    const undo: UndoOp[] = [];
    const { result, summary } = await startByHand(tx, gameId, input, undo);
    const activityId = await record(tx, { action: "game.startPlaying", summary, undo, source });
    return { result, activityId };
  });
}

function validateStart(input: StartPlayingInput) {
  v.oneOf(TARGETS)(input.target, "Target");
  v.date(input.startedOn ?? input.today, "Started on");
  if (input.clockStartMin !== undefined) v.minutes(input.clockStartMin, "Clock at start");
  if (input.name !== undefined) v.optText(input.name, "Run name");
  if (input.platform !== undefined) v.optText(input.platform, "Platform");
  if (input.skipWaitingDay !== undefined) v.date(input.skipWaitingDay, "Day");
}

/** A start you asked for: the time a tracker already saw goes on the run, unless `waitingTime` is false. */
async function startByHand(tx: Tx, gameId: number, input: StartPlayingInput, undo: UndoOp[]) {
  const waiting = await openWaiting(tx, gameId, input.today);
  if (!waiting || input.waitingTime === false) {
    const started = await startPlayingIn(tx, gameId, input, undo);
    if (waiting) await resolveWaiting(tx, waiting, "dismissed", undo);
    return started;
  }
  const taken = input.skipWaitingDay === undefined ? waiting : without(waiting, input.skipWaitingDay);
  return startWithTime(tx, gameId, input, { waiting, times: [taken], say: true }, undo);
}

const without = (w: Waiting, day: string): Time => {
  const days = w.days.filter((d) => d.date !== day);
  return { ...w, days, minutes: days.reduce((n, d) => n + d.minutes, 0) };
};

/** Play time that goes onto a run as it starts. */
interface Time {
  minutes: number;
  days: DayMinutes[];
  /** The lifetime play time before these minutes. */
  beforeMin: number;
  src: { source: string; label: string };
}

/**
 * Start a game with play time already seen: the waiting time, and what a sync or the timer has just seen. The one place
 * that decides the clock then: with no clock given, a "new" run starts at the lifetime before all of it, and the game's
 * first run by `firstRunClockMin` of that lifetime, so the run holds exactly those minutes on top. A clock given is kept
 * as it is.
 */
async function startWithTime(
  tx: Tx,
  gameId: number,
  input: StartPlayingInput,
  { waiting, times, say }: { waiting: Waiting | null; times: Time[]; /** Name the waiting time in the summary. */ say: boolean },
  undo: UndoOp[],
) {
  const ctx = await startContext(tx, gameId, input.today);
  const beforeMin = Math.min(...times.map((t) => t.beforeMin));
  const clockStartMin =
    input.clockStartMin ??
    (!ctx.hasRuns
      ? firstRunClockMin(ctx.game.playedBefore || ctx.game.status === "completed", beforeMin)
      : input.mode === "new"
        ? clockBefore(beforeMin, ctx.pts, ctx.comps)
        : undefined);
  const startedOn = input.startedOn ?? waiting?.days[0]?.date;
  const started = await startPlayingIn(tx, gameId, { ...input, clockStartMin, startedOn }, undo);
  let pt = started.result.playthrough!;
  for (const t of times) pt = await addTime(tx, pt.id, t, input.today, undo);
  let summary = started.summary;
  if (waiting) {
    await resolveWaiting(tx, waiting, "accepted", undo);
    const taken = times[0]!.minutes;
    if (say && taken > 0) summary += `, with ${formatDuration(taken)} from ${waiting.src.label}`;
  }
  return { result: { game: started.result.game, playthrough: pt }, summary };
}

/** Put play time on a run: its minutes, one row per day for its source, and the last played day. */
async function addTime(tx: Tx, ptId: number, t: Pick<Time, "minutes" | "days" | "src">, today: string, undo: UndoOp[]): Promise<Playthrough> {
  const [row] = await tx.select().from(playthroughs).where(eq(playthroughs.id, ptId)).for("update");
  if (!t.minutes) return toPlaythrough(row!);
  const latest = t.days[t.days.length - 1]?.date ?? today;
  const lastPlayedOn = row!.lastPlayedOn && row!.lastPlayedOn > latest ? row!.lastPlayedOn : latest;
  const updated = await setPlaythrough(tx, row!, { playedMin: row!.playedMin + t.minutes, lastPlayedOn }, undo);
  await addSteamDays(tx, ptId, t.days, undo, t.src);
  return toPlaythrough(updated);
}

/** The start itself, inside a caller's transaction; undo ops are appended to `undo` and the caller records the activity. */
export async function startPlayingIn(
  tx: Tx,
  gameId: number,
  input: StartPlayingInput,
  undo: UndoOp[],
): Promise<{ result: LifecycleResult; summary: string }> {
  const target = v.oneOf(TARGETS)(input.target, "Target") as Target;
  const startedOn = v.date(input.startedOn ?? input.today, "Started on") as string;
  const clockStartMin = input.clockStartMin === undefined ? undefined : (v.minutes(input.clockStartMin, "Clock at start") as number);
  const name = input.name === undefined ? undefined : v.optText(input.name, "Run name");
  const platform = input.platform === undefined ? undefined : v.optText(input.platform, "Platform");
  {
    const row = await requireGameRow(tx, gameId, true);
    if (row.status === "playing") throw new ConflictError("This game is already being played.");
    const replay = row.status === "completed";
    const values: Partial<typeof games.$inferInsert> = { status: "playing" };
    if (platform !== undefined) values.platform = platform;
    if (replay) values.playedBefore = true;
    const game = await setGame(tx, row, values, undo);
    // A stray active playthrough (inconsistent data) would violate the unique index; close it first.
    const stray = await activePlaythrough(tx, gameId);
    if (stray) await setPlaythrough(tx, stray, { active: false }, undo);
    const runRows = await tx.select().from(playthroughs).where(eq(playthroughs.gameId, gameId));
    const compRows = await tx.select().from(completions).where(eq(completions.gameId, gameId));
    if (input.mode === "continue") {
      const runs = buildRuns(toGame(game), runRows.map(toPlaythrough), compRows.map(toCompletion));
      const last = continuableRun(runs);
      if (!last) throw new ValidationError("There is no earlier run to continue.");
      const old = runRows.find((r) => r.id === last.playthroughId)!;
      const reopened = await setPlaythrough(tx, old, { active: true, result: null, endedOn: null, onHold: false, ...(name === undefined ? {} : { name }) }, undo);
      return { result: { game: toGame(game), playthrough: toPlaythrough(reopened) }, summary: `Continued ${last.label} of ${game.title}` };
    }
    const clock =
      clockStartMin ??
      (!runRows.length && !compRows.length
        ? firstRunClockMin(game.playedBefore, game.steamPlaytimeMin)
        : input.mode === "new"
          ? lifetimeMin(toGame(game), runRows.map(toPlaythrough), compRows.map(toCompletion))
          : 0);
    const [pt] = await tx
      .insert(playthroughs)
      .values({ gameId, active: true, target, startedOn, clockStartMin: clock, playedMin: clock, name: name ?? null })
      .returning();
    undo.push({ op: "delete", table: "playthroughs", id: pt!.id });
    return {
      result: { game: toGame(game), playthrough: toPlaythrough(pt!) },
      summary: replay || runRows.length > 0 ? `Started a new run of ${game.title}` : `Started playing ${game.title}`,
    };
  }
}

/** What the Start playing choice looks like for a game: its runs, the default mode and the run "Continue" would reopen. */
export async function startContext(tx: Tx, gameId: number, today: string) {
  const [g] = await tx.select().from(games).where(eq(games.id, gameId));
  if (!g) throw new NotFoundError("That game doesn't exist.");
  const pts = (await tx.select().from(playthroughs).where(eq(playthroughs.gameId, gameId))).map(toPlaythrough);
  const comps = (await tx.select().from(completions).where(eq(completions.gameId, gameId))).map(toCompletion);
  const runs = buildRuns(toGame(g), pts, comps);
  const last = continuableRun(runs);
  return { game: toGame(g), pts, comps, runs, hasRuns: runs.length > 0, runLabel: last?.label ?? null, mode: defaultStartMode(runs, today) };
}

/**
 * Start a game because Steam or another tracker showed `extra` new time (an auto-start, the timer), or because its
 * suggestion was accepted (no `extra`: the time is the waiting one). "continue" reopens the latest run; "new" starts a
 * run whose clock is the lifetime before the gain, so the run holds exactly the gained minutes. Waiting time goes on the
 * same run, once. `mode` defaults to the dialog's default.
 */
export async function startFromSteam(
  tx: Tx,
  gameId: number,
  o: { today: string; extra?: Time; mode?: "new" | "continue"; /** The day play began, when `extra` is older than today. */ startedOn?: string },
  undo: UndoOp[],
): Promise<{ ptId: number; summary: string; game: Game }> {
  const waiting = await openWaiting(tx, gameId, o.today);
  const times: Time[] = [...(waiting ? [waiting] : []), ...(o.extra ? [o.extra] : [])];
  if (!times.length) throw new ConflictError("That suggestion was already dealt with.");
  const mode = o.mode ?? (await startContext(tx, gameId, o.today)).mode;
  // Without waiting time the start day is today, as it always was.
  const input: StartPlayingInput = { target: "Main", today: o.today, mode, startedOn: o.startedOn };
  // Accepting a suggestion says no more than the start itself.
  const { result, summary } = await startWithTime(tx, gameId, input, { waiting, times, say: !!o.extra }, undo);
  return { ptId: result.playthrough.id, summary, game: result.game };
}

export interface AddSessionInput {
  minutes: number;
  /** Defaults to `today`. */
  playedOn?: string;
  note?: string | null;
  today: string;
}

export interface SessionResult {
  session: PlaySession;
  playthrough: Playthrough;
}

/** The completion a finished run stands in: its latest one. */
async function completionOfRun(tx: Tx, playthroughId: number): Promise<CompletionRow | undefined> {
  const [c] = await tx.select().from(completions).where(eq(completions.playthroughId, playthroughId)).orderBy(desc(completions.completedOn), desc(completions.id)).limit(1).for("update");
  return c;
}

/** Time logged on a run that is over has to be on a day of that run. */
async function checkDayInRun(tx: Tx, pt: PlaythroughRow, done: CompletionRow | undefined, day: string, today: string) {
  if (pt.active) return;
  const sessions = await tx.select({ playedOn: playSessions.playedOn }).from(playSessions).where(eq(playSessions.playthroughId, pt.id));
  const { from, to } = runDays({ ...pt, sessions }, done ? [done] : [], today);
  if ((from && day < from) || day > to) throw new ValidationError(outsideRunText(from, to));
}

/**
 * A finished run's clock changed (`playedMin`, and `steamMin` when Steam's total moved too): its completion's hours
 * follow when they are still the ones the app filled in, which is the run as it is shown (Steam's total may lift it) or
 * the logged time. Hours you typed yourself stay, and they never drop below the story time.
 */
export async function followRunHours(
  tx: Tx,
  o: { game: GameRow; pt: PlaythroughRow; done: CompletionRow; playedMin: number; steamMin?: number; clockStartMin?: number },
  undo: UndoOp[],
) {
  const runs = await tx.select({ id: playthroughs.id, gameId: playthroughs.gameId }).from(playthroughs).where(eq(playthroughs.gameId, o.game.id));
  const all = await tx.select({ gameId: completions.gameId, playthroughId: completions.playthroughId }).from(completions).where(eq(completions.gameId, o.game.id));
  const first = isFirstRun(o.pt, runs, all);
  const run = (playedMin: number, clockStartMin: number, steam: number | null) => runTime({ playedMin, clockStartMin }, steam, first).runMin;
  const logged = (playedMin: number, clockStartMin: number) => Math.max(0, playedMin - clockStartMin);
  const clock = o.clockStartMin ?? o.pt.clockStartMin;
  const hours =
    o.done.playedMin === run(o.pt.playedMin, o.pt.clockStartMin, o.game.steamPlaytimeMin)
      ? run(o.playedMin, clock, o.steamMin ?? o.game.steamPlaytimeMin)
      : o.done.playedMin === logged(o.pt.playedMin, o.pt.clockStartMin)
        ? logged(o.playedMin, clock)
        : null;
  if (hours === null || hours === o.done.playedMin || hours < (o.done.storyMin ?? 0)) return;
  undo.push(restoreOp("completions", o.done, { playedMin: hours, updatedAt: null }));
  await tx.update(completions).set({ playedMin: hours }).where(eq(completions.id, o.done.id));
}

/**
 * Story hours of a run whose time went from `was` to `now`: kept when they were typed and still fit, else (too many, or
 * the app's own figure for their day) worked out again for that day.
 */
function storyAfter(
  o: { storyOn: string | null; storyMin: number | null },
  was: number,
  now: number,
  sessions: readonly { playedOn: string; minutes: number }[],
  lastPlayedOn: string | null,
): number | null {
  if (o.storyMin === null) return null;
  const at = (run: number) => (o.storyOn === null ? run : storyMinAt(o.storyOn, run, sessions, lastPlayedOn));
  const filled = o.storyOn !== null && o.storyMin === at(was);
  return o.storyMin <= now && !filled ? o.storyMin : at(now) || null;
}

/**
 * Take off a run the Steam time that was played before it (`earlierMin`): the clock it started at goes up by that much,
 * so the game's total stays and the run shows what was played on it. Its completion's filled-in hours follow.
 */
export async function leaveOutEarlier(db: Db, id: number, source: ActivitySource): Promise<Mutation<Playthrough>> {
  return db.transaction(async (tx) => {
    const undo: UndoOp[] = [];
    const { pt, game } = await requirePlaythrough(tx, id);
    const pts = (await tx.select().from(playthroughs).where(eq(playthroughs.gameId, game.id))).map(toPlaythrough);
    const comps = (await tx.select().from(completions).where(eq(completions.gameId, game.id))).map(toCompletion);
    const run = toPlaythrough(pt);
    const amount = earlierMin(run, game, pts, comps);
    if (amount === null) throw new ConflictError("There is no time from before this run to leave out.");
    const sessions = await tx.select().from(playSessions).where(eq(playSessions.playthroughId, id));
    const was = runTime(run, game.steamPlaytimeMin, isFirstRun(run, pts, comps)).runMin;
    const story = (o: { storyOn: string | null; storyMin: number | null }) => storyAfter(o, was, was - amount, sessions, pt.lastPlayedOn);
    const changes = { playedMin: pt.playedMin + amount, clockStartMin: pt.clockStartMin + amount, storyMin: story(pt) };

    let done = pt.active ? undefined : await completionOfRun(tx, id);
    const carried = pt.active ? continuedFrom(run, comps) : undefined;
    if (carried) [done] = await tx.select().from(completions).where(eq(completions.id, carried.id)).for("update");
    if (done) {
      // Story first: the completion's hours never drop below it.
      const storyMin = story(done);
      if (storyMin !== done.storyMin) {
        undo.push(restoreOp("completions", done, { storyMin, updatedAt: null }));
        await tx.update(completions).set({ storyMin }).where(eq(completions.id, done.id));
      }
      await followRunHours(tx, { game, pt, done: { ...done, storyMin }, playedMin: changes.playedMin, clockStartMin: changes.clockStartMin }, undo);
    }
    undo.push(restoreOp("playthroughs", pt, { ...changes, updatedAt: null }));
    const [updated] = await tx.update(playthroughs).set(changes).where(eq(playthroughs.id, id)).returning();
    const activityId = await record(tx, { action: "playthrough.leaveOutEarlier", summary: `Left the ${formatDuration(amount)} from before the run out of ${game.title}`, undo, source });
    return { result: toPlaythrough(updated!), activityId };
  });
}

export async function addSession(
  db: Db,
  playthroughId: number,
  input: AddSessionInput,
  source: ActivitySource,
): Promise<Mutation<SessionResult>> {
  const minutes = v.minutes(input.minutes, "Time played") as number;
  if (minutes <= 0) throw new ValidationError("A session must be longer than 0 minutes.");
  const playedOn = v.date(input.playedOn ?? input.today, "Played on") as string;
  const note = v.optText(input.note, "Note");
  return db.transaction(async (tx) => {
    const { pt, game } = await requirePlaythrough(tx, playthroughId);
    const done = pt.active ? undefined : await completionOfRun(tx, pt.id);
    await checkDayInRun(tx, pt, done, playedOn, input.today);
    const [s] = await tx.insert(playSessions).values({ playthroughId, playedOn, minutes, note }).returning();
    const undo: UndoOp[] = [{ op: "delete", table: "playSessions", id: s!.id }];
    const lastPlayedOn = pt.lastPlayedOn && pt.lastPlayedOn > playedOn ? pt.lastPlayedOn : playedOn;
    const updated = await setPlaythrough(tx, pt, { playedMin: pt.playedMin + minutes, lastPlayedOn }, undo);
    if (done) await followRunHours(tx, { game, pt, done, playedMin: updated.playedMin }, undo);
    const activityId = await record(tx, {
      action: "session.add",
      summary: `Added ${formatDuration(minutes)} to ${game.title}`,
      undo,
      source,
    });
    return { result: { session: toPlaySession(s!), playthrough: toPlaythrough(updated) }, activityId };
  });
}

/** Remove a session and take its minutes off the playthrough. */
export async function deleteSession(db: Db, sessionId: number, source: ActivitySource): Promise<Mutation<Playthrough>> {
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(playSessions).where(eq(playSessions.id, sessionId)).for("update");
    if (!s) throw new NotFoundError("That session doesn't exist.");
    const { pt, game } = await requirePlaythrough(tx, s.playthroughId);
    await tx.delete(playSessions).where(eq(playSessions.id, sessionId));
    const undo: UndoOp[] = [{ op: "insert", table: "playSessions", row: toJsonRow(s) }];
    const [latest] = await tx
      .select({ playedOn: playSessions.playedOn })
      .from(playSessions)
      .where(eq(playSessions.playthroughId, pt.id))
      .orderBy(desc(playSessions.playedOn))
      .limit(1);
    const lastPlayedOn = pt.lastPlayedOn === s.playedOn && latest ? latest.playedOn : pt.lastPlayedOn;
    const updated = await setPlaythrough(
      tx,
      pt,
      { playedMin: Math.max(0, pt.playedMin - s.minutes), lastPlayedOn },
      undo,
    );
    const done = pt.active ? undefined : await completionOfRun(tx, pt.id);
    if (done) await followRunHours(tx, { game, pt, done, playedMin: updated.playedMin }, undo);
    const activityId = await record(tx, {
      action: "session.delete",
      summary: `Removed a ${formatDuration(s.minutes)} session from ${game.title}`,
      undo,
      source,
    });
    return { result: toPlaythrough(updated), activityId };
  });
}

/** Change the minutes and/or day of a hand-logged session. Steam rows are read-only. */
export async function updateSession(
  db: Db,
  sessionId: number,
  patch: { minutes?: number; playedOn?: string; note?: string | null },
  today: string,
  source: ActivitySource,
): Promise<Mutation<SessionResult>> {
  const minutes = patch.minutes === undefined ? undefined : (v.minutes(patch.minutes, "Time played") as number);
  if (minutes !== undefined && minutes <= 0) throw new ValidationError("A session must be longer than 0 minutes.");
  const playedOn = patch.playedOn === undefined ? undefined : (v.date(patch.playedOn, "Played on") as string);
  if (playedOn && playedOn > today) throw new ValidationError("Played on can't be in the future.");
  const note = patch.note === undefined ? undefined : v.optText(patch.note, "Note");
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(playSessions).where(eq(playSessions.id, sessionId)).for("update");
    if (!s) throw new NotFoundError("That session doesn't exist.");
    if (s.source !== "manual") throw new ConflictError(`${s.source === "steam" ? "Steam" : "Tracked"} time can't be edited. Log your own time on top of it instead.`);
    const { pt, game } = await requirePlaythrough(tx, s.playthroughId);
    const next = { minutes: minutes ?? s.minutes, playedOn: playedOn ?? s.playedOn, note: note === undefined ? s.note : note };
    const done = pt.active ? undefined : await completionOfRun(tx, pt.id);
    if (next.playedOn !== s.playedOn) await checkDayInRun(tx, pt, done, next.playedOn, today);
    // A time of day belongs to the day and length it was recorded with (typed time has none, but a restored file might).
    const moved = next.minutes !== s.minutes || next.playedOn !== s.playedOn;
    const changes = moved && s.hours ? { ...next, hours: null } : next;
    const undo: UndoOp[] = [{ op: "update", table: "playSessions", id: s.id, values: { minutes: s.minutes, playedOn: s.playedOn, note: s.note, ...("hours" in changes ? { hours: s.hours } : {}) } }];
    await tx.update(playSessions).set(changes).where(eq(playSessions.id, s.id));
    const [latest] = await tx.select({ playedOn: playSessions.playedOn }).from(playSessions).where(eq(playSessions.playthroughId, pt.id)).orderBy(desc(playSessions.playedOn)).limit(1);
    let lastPlayedOn = pt.lastPlayedOn === s.playedOn && latest ? latest.playedOn : pt.lastPlayedOn;
    if (!lastPlayedOn || lastPlayedOn < next.playedOn) lastPlayedOn = next.playedOn;
    const updated = await setPlaythrough(tx, pt, { playedMin: Math.max(0, pt.playedMin - s.minutes + next.minutes), lastPlayedOn }, undo);
    if (done) await followRunHours(tx, { game, pt, done, playedMin: updated.playedMin }, undo);
    const [row] = await tx.select().from(playSessions).where(eq(playSessions.id, s.id));
    const activityId = await record(tx, { action: "session.update", summary: `Changed a logged session of ${game.title} to ${formatDuration(next.minutes)}`, undo, source });
    return { result: { session: toPlaySession(row!), playthrough: toPlaythrough(updated) }, activityId };
  });
}

/**
 * Did a box change put this entry's text in the box? Only such an entry may be rewritten. One that a change stored to
 * keep the value it was replacing, or one edited by hand since, may be the only copy of its text. Read from the activity
 * log (the last change still standing that wrote the entry), so nothing extra is stored.
 */
async function setByBoxChange(tx: Tx, note: { id: number; text: string }) {
  const [last] = await tx
    .select({ action: activity.action, undo: activity.undo })
    .from(activity)
    .where(and(isNull(activity.undoneAt), sql`${activity.undo} -> 'touched' @> ${JSON.stringify([rowKey("runNotes", note.id)])}::jsonb`))
    .orderBy(desc(activity.id))
    .limit(1);
  if (last?.action !== "playthrough.update") return false;
  const box = (last.undo as StoredUndo).ops.find((o) => o.op === "update" && o.table === "playthroughs");
  // An entry holding what that change replaced is a kept old value, not what it typed.
  return box?.op === "update" && note.text !== String(box.values.currentArea ?? "").trim();
}

/**
 * The dated history of a run's "Area" box. Call it in the transaction that changes current_area, with the run as it was
 * before. An old value the history doesn't end with is stored first, and a correction made the same day rewrites the
 * entry. Where that isn't certain it adds an entry instead: a duplicate is fine, lost text is not.
 */
async function noteAreaChange(tx: Tx, before: PlaythroughRow, area: string | null, today: string, undo: UndoOp[]) {
  const was = before.currentArea?.trim() ?? "";
  const now = area?.trim() ?? "";
  if (was === now) return;
  const [latest] = await tx
    .select()
    .from(runNotes)
    .where(and(eq(runNotes.playthroughId, before.id), eq(runNotes.kind, "area")))
    .orderBy(desc(runNotes.notedOn), desc(runNotes.id))
    .limit(1);
  const add = async (text: string, notedOn: string) => {
    const [row] = await tx.insert(runNotes).values({ playthroughId: before.id, notedOn, kind: "area", text }).returning({ id: runNotes.id });
    undo.push({ op: "delete", table: "runNotes", id: row!.id });
  };
  // Never filled in, or put in the box by an import: keep the old value.
  const keep = was !== "" && latest?.text.trim() !== was;
  if (keep) {
    // Dated when it was last true, but not before the entry it follows, nor later than today.
    let on = before.lastPlayedOn ?? before.startedOn ?? today;
    if (latest && on < latest.notedOn) on = latest.notedOn;
    await add(was, on > today ? today : on);
  }
  if (!now) return;
  if (!keep && was && latest?.notedOn === today && (await setByBoxChange(tx, latest))) {
    undo.push(restoreOp("runNotes", latest, { text: now }));
    await tx.update(runNotes).set({ text: now }).where(eq(runNotes.id, latest.id));
  } else {
    await add(now, today);
  }
}

interface StoryCheck {
  storyOn: string | null;
  storyMin: number | null;
  startedOn: string | null;
  completedOn: string | null;
  /** Null when the total isn't known. */
  totalMin: number | null;
}

/**
 * What a story day and story hours must fit. With `changed` (the fields an edit touches), a rule is only checked when one
 * of its sides is among them, so odd older data never blocks an unrelated edit.
 */
function checkStory(s: StoryCheck, today: string, changed?: readonly string[]) {
  const touched = (...keys: string[]) => !changed || keys.some((k) => changed.includes(k));
  const { storyOn, storyMin, startedOn, completedOn, totalMin } = s;
  if (storyOn) {
    if (touched("storyOn") && storyOn > today) throw new ValidationError("The story can't be finished in the future.");
    if (startedOn && touched("storyOn", "startedOn") && storyOn < startedOn) throw new ValidationError("The story can't be finished before the start date.");
    if (completedOn && touched("storyOn", "completedOn") && storyOn > completedOn) throw new ValidationError("The story can't be finished after the completion date.");
  }
  if (storyMin !== null && totalMin !== null && touched("storyMin", "playedMin", "clockStartMin") && storyMin > totalMin) {
    throw new ValidationError(`Story hours can't be more than the ${formatDuration(totalMin)} played.`);
  }
}

/** The story rules for an edited run. A change to its story is written to the completion that shows it too. */
async function checkRunStory(tx: Tx, game: GameRow, before: PlaythroughRow, after: PlaythroughRow, changed: string[], today: string, undo: UndoOp[]) {
  const pts = (await tx.select().from(playthroughs).where(eq(playthroughs.gameId, game.id))).map(toPlaythrough);
  const rows = await tx.select().from(completions).where(eq(completions.gameId, game.id)).orderBy(desc(completions.completedOn), desc(completions.id)).for("update");
  // A finished run shows its completion's story; a run being played only shares it when it carries on from one.
  const done = before.active ? continuedFrom(before, rows) : rows.find((c) => c.playthroughId === before.id);
  if (before.active && done && after.storyOn === null) {
    throw new ValidationError("This run carries on from a finished game, so its story day can be changed but not removed.");
  }
  const total = runTime(toPlaythrough(after), game.steamPlaytimeMin, isFirstRun(toPlaythrough(after), pts, rows.map(toCompletion))).runMin;
  checkStory({ storyOn: after.storyOn, storyMin: after.storyMin, startedOn: after.startedOn, completedOn: done?.completedOn ?? null, totalMin: total || null }, today, changed);
  const story = { ...(changed.includes("storyOn") ? { storyOn: after.storyOn } : {}), ...(changed.includes("storyMin") ? { storyMin: after.storyMin } : {}) };
  if (!done) return;
  const changes = changedValues(done, story);
  if (!Object.keys(changes).length) return;
  checkStory({ ...done, ...changes, totalMin: done.playedMin || null }, today, Object.keys(changes));
  undo.push(restoreOp("completions", done, { ...changes, updatedAt: null }));
  await tx.update(completions).set(changes).where(eq(completions.id, done.id));
}

export async function updatePlaythrough(
  db: Db,
  id: number,
  patch: PlaythroughPatch,
  today: string,
  source: ActivitySource,
): Promise<Mutation<Playthrough>> {
  const values = playthroughPatchValues(patch);
  return db.transaction(async (tx) => {
    const { pt, game } = await requirePlaythrough(tx, id);
    const undo: UndoOp[] = [];
    const updated = await setPlaythrough(tx, pt, values, undo);
    if (updated.playedMin < updated.clockStartMin) {
      throw new ValidationError("Time played can't be less than the clock at the start.");
    }
    if (values.currentArea !== undefined) await noteAreaChange(tx, pt, updated.currentArea, today, undo);
    const changed = Object.keys(changedValues(pt, values));
    if (changed.some((k) => ["storyOn", "storyMin", "startedOn", "playedMin", "clockStartMin"].includes(k))) {
      await checkRunStory(tx, game, pt, updated, changed, today, undo);
    }
    const activityId = await record(tx, {
      action: "playthrough.update",
      summary: editSummary("playthroughs", game.title, pt, changedValues(pt, values), `Edited the playthrough of ${game.title}`),
      undo,
      source,
    });
    return { result: toPlaythrough(updated), activityId };
  });
}

/** Delete a finished playthrough, its sessions and its notes. The current (active) playthrough can't be deleted. */
export async function deletePlaythrough(db: Db, id: number, source: ActivitySource): Promise<Mutation<Playthrough>> {
  return db.transaction(async (tx) => {
    const { pt, game } = await requirePlaythrough(tx, id);
    if (pt.active) {
      throw new ConflictError("This is the current playthrough. Move the game to the backlog before deleting it.");
    }
    const linked = await tx.select().from(completions).where(eq(completions.playthroughId, id));
    const sessions = await tx.select().from(playSessions).where(eq(playSessions.playthroughId, id));
    const notes = await tx.select().from(runNotes).where(eq(runNotes.playthroughId, id));
    // Inverse ops in the order the effects happen; undo applies them in reverse
    // (re-insert playthrough, then its notes and sessions, then relink completions).
    // A completion that stays behind keeps who you played with: it has no run to read them from any more.
    const handDown = pt.playedWith.length > 0 && linked.length > 0;
    const undo: UndoOp[] = [
      ...linked.map((c): UndoOp => ({ op: "update", table: "completions", id: c.id, values: { playthroughId: id, ...(handDown ? { playedWith: c.playedWith } : {}) } })),
      ...sessions.map((s): UndoOp => ({ op: "insert", table: "playSessions", row: toJsonRow(s) })),
      ...notes.map((n): UndoOp => ({ op: "insert", table: "runNotes", row: toJsonRow(n) })),
      { op: "insert", table: "playthroughs", row: toJsonRow(pt) },
    ];
    if (handDown) await tx.update(completions).set({ playedWith: pt.playedWith }).where(eq(completions.playthroughId, id));
    await tx.delete(playthroughs).where(eq(playthroughs.id, id));
    const activityId = await record(tx, {
      action: "playthrough.delete",
      summary: `Deleted a playthrough of ${game.title}`,
      undo,
      source,
    });
    return { result: toPlaythrough(pt), activityId };
  });
}

// ---------------------------------------------------------------------------------------------------------------

function checkOrder(startedOn: string | null | undefined, completedOn: string) {
  if (startedOn && startedOn > completedOn) throw new ValidationError("The start date can't be after the finish date.");
}

export interface MarkCompleteInput {
  /** Defaults to the active playthrough's start (null when there is none). */
  startedOn?: string | null;
  /** Defaults to `today`. */
  completedOn?: string;
  /** Defaults to the active playthrough's playedMin (null when finished without tracking). */
  playedMin?: number | null;
  score?: number | null;
  hundredPercent?: boolean | null;
  recommend?: Recommend | null;
  notes?: string | null;
  hltbMainMin?: number | null;
  /** Both default to the run's. */
  storyOn?: string | null;
  storyMin?: number | null;
  /** Who you played with. Default: the run's. */
  playedWith?: string[];
  today: string;
}

export interface CompleteResult {
  game: Game;
  completion: Completion;
  playthrough: Playthrough | null;
}

/** playing → completed (closes the active playthrough), or backlog → completed ("finished without tracking"). */
export async function markComplete(
  db: Db,
  gameId: number,
  input: MarkCompleteInput,
  source: ActivitySource,
): Promise<Mutation<CompleteResult>> {
  completionValues(input);
  return db.transaction(async (tx) => {
    const undo: UndoOp[] = [];
    const result = await markCompleteIn(tx, gameId, input, undo);
    await settleSuggestions(tx, gameId, undo);
    const activityId = await record(tx, {
      action: "game.complete",
      summary: `Completed ${result.game.title}`,
      undo,
      source,
    });
    return { result, activityId };
  });
}

/**
 * Finishing a game answers what Steam was asking about it: "Mark complete?" is done, and "Start playing?" was about time
 * from before the finish. Undo brings "Mark complete?" back; the other one stays answered, since a newer one may exist by
 * then (the time it held is in Steam's total on the game either way).
 */
async function settleSuggestions(tx: Tx, gameId: number, undo: UndoOp[]) {
  const open = await tx.select().from(suggestions).where(and(eq(suggestions.gameId, gameId), isNull(suggestions.resolvedAt)));
  for (const s of open) {
    const values = { resolvedAt: new Date(), resolution: "accepted" };
    if (s.kind === "mark_complete") undo.push(restoreOp("suggestions", s, values));
    await tx.update(suggestions).set(values).where(eq(suggestions.id, s.id));
  }
}

function completionValues(input: MarkCompleteInput) {
  return completionPatchValues({
    startedOn: input.startedOn,
    completedOn: input.completedOn ?? input.today,
    playedMin: input.playedMin,
    score: input.score,
    hundredPercent: input.hundredPercent,
    recommend: input.recommend,
    notes: input.notes,
    hltbMainMin: input.hltbMainMin,
    storyOn: input.storyOn,
    storyMin: input.storyMin,
    playedWith: input.playedWith,
  });
}

/** The completion itself, inside a caller's transaction; undo ops are appended to `undo` and the caller records the activity. */
export async function markCompleteIn(tx: Tx, gameId: number, input: MarkCompleteInput, undo: UndoOp[]): Promise<CompleteResult> {
  const values = completionValues(input);
  const row = await requireGameRow(tx, gameId, true);
  if (row.status === "completed") throw new ConflictError("This game is already completed.");
  let pt = await activePlaythrough(tx, gameId);
  // A run carried on from a completion changes that one; what isn't given stays as it was on it.
  const from = pt ? continuedFrom(pt, await tx.select().from(completions).where(eq(completions.playthroughId, pt.id)).for("update")) : undefined;
  const startedOn = input.startedOn === undefined ? (from ? from.startedOn : (pt?.startedOn ?? null)) : (values.startedOn ?? null);
  checkOrder(startedOn, values.completedOn!);
  // This run's time: the clock minus what was on it when the run started. A story time kept from the run can be ahead of
  // it (the story window reads Steam's total), and then raises it rather than stopping the game from being completed.
  const playedMin = input.playedMin !== undefined ? (values.playedMin ?? null) : pt ? Math.max(0, pt.playedMin - pt.clockStartMin, input.storyMin === null ? 0 : (pt.storyMin ?? 0)) : null;
  const storyOn = input.storyOn === undefined ? (pt?.storyOn ?? null) : (values.storyOn ?? null);
  const storyMin = input.storyMin === undefined ? (pt?.storyMin ?? null) : (values.storyMin ?? null);
  checkStory({ storyOn, storyMin, startedOn, completedOn: values.completedOn!, totalMin: playedMin || null }, input.today);
  // Who you played with stays on the run when there is one; only a completion without a run holds its own.
  const { playedWith, ...fields } = values;
  if (pt) pt = await setPlaythrough(tx, pt, { active: false, ...(playedWith ? { playedWith } : {}) }, undo);
  const set = { ...fields, ...(!pt && playedWith ? { playedWith } : {}), startedOn, completedOn: values.completedOn!, playedMin, storyOn, storyMin };
  let c = from;
  if (from) {
    const changes = changedValues(from, set);
    if (Object.keys(changes).length) {
      undo.push(restoreOp("completions", from, { ...changes, updatedAt: null }));
      [c] = await tx.update(completions).set(changes).where(eq(completions.id, from.id)).returning();
    }
  } else {
    [c] = await tx.insert(completions).values({ ...set, gameId, playthroughId: pt?.id ?? null }).returning();
    undo.push({ op: "delete", table: "completions", id: c!.id });
  }
  const game = await setGame(tx, row, { status: "completed" }, undo);
  return { game: toGame(game), completion: toCompletion(c!), playthrough: pt ? toPlaythrough(pt) : null };
}

export interface PastRunInput {
  ended: "completed" | RunResult;
  startedOn?: string | null;
  endedOn: string;
  playedMin?: number | null;
  /** Finished runs only. */
  score?: number | null;
  hundredPercent?: boolean | null;
  name?: string | null;
  /** Steam's lifetime total already holds this run: take its hours off the run that total lifts. */
  inSteamTotal?: boolean;
  today: string;
}

/**
 * A run from before, added by hand: a closed playthrough, with its completion when it was finished. The game's status and
 * the run being played stay as they are. No other run may show different hours unless `inSteamTotal` says so.
 */
export async function addPastRun(db: Db, gameId: number, input: PastRunInput, source: ActivitySource): Promise<Mutation<{ game: Game; playthrough: Playthrough; completion: Completion | null }>> {
  const ended = v.oneOf(["completed", ...RUN_RESULTS])(input.ended, "How it ended") as PastRunInput["ended"];
  const endedOn = v.date(input.endedOn, "Ended on") as string;
  if (endedOn > input.today) throw new ValidationError("A past run can't end in the future.");
  const startedOn = input.startedOn == null ? null : (v.date(input.startedOn, "Started on") as string);
  if (startedOn && startedOn > endedOn) throw new ValidationError("The start date can't be after the end date.");
  const minutes = input.playedMin == null ? null : (v.minutes(input.playedMin, "Hours") as number);
  const finished = ended === "completed";
  if (!finished && (input.score != null || input.hundredPercent)) throw new ValidationError("Only a finished run has a score or 100%.");
  const name = v.optText(input.name, "Run name");
  const values = finished ? completionValues({ today: input.today, startedOn, completedOn: endedOn, playedMin: minutes, score: input.score, hundredPercent: input.hundredPercent }) : null;
  return db.transaction(async (tx) => {
    const undo: UndoOp[] = [];
    const row = await requireGameRow(tx, gameId, true);
    const ptRows = await tx.select().from(playthroughs).where(eq(playthroughs.gameId, gameId)).for("update");
    const compRows = await tx.select().from(completions).where(eq(completions.gameId, gameId)).orderBy(desc(completions.completedOn), desc(completions.id)).for("update");
    const pts = ptRows.map(toPlaythrough);
    const comps = compRows.map(toCompletion);
    const game = toGame(row);
    // What each run shows of Steam's total now: the run being played, and a finished one with no hours of its own.
    const lifted = pts.flatMap((pt) => {
      const time = runTime(pt, game.steamPlaytimeMin, isFirstRun(pt, pts, comps));
      const done = comps.find((c) => c.playthroughId === pt.id);
      return time.source === "steam" && (pt.active || (done && done.playedMin === null)) ? [{ id: pt.id, totalMin: time.totalMin }] : [];
    });
    const target = input.inSteamTotal ? liftedRun(game, pts, comps) : undefined;
    // Only what nobody logged comes off: the time on the run itself stays.
    const take = target ? Math.min(minutes ?? 0, (game.steamPlaytimeMin ?? 0) - target.playedMin) : 0;
    if (target && take > 0) {
      const before = ptRows.find((r) => r.id === target.id)!;
      const after = { playedMin: before.playedMin + take, clockStartMin: before.clockStartMin + take };
      const done = compRows.find((c) => c.playthroughId === before.id);
      if (done) await followRunHours(tx, { game: row, pt: before, done, ...after }, undo);
      await setPlaythrough(tx, before, after, undo);
    }

    const [pt] = await tx
      .insert(playthroughs)
      .values({
        gameId,
        active: false,
        target: input.hundredPercent ? "100%" : "Main",
        startedOn,
        clockStartMin: 0,
        playedMin: minutes ?? 0,
        lastPlayedOn: endedOn,
        result: ended === "completed" ? null : ended,
        endedOn: finished ? null : endedOn,
        name,
      })
      .returning();
    undo.push({ op: "delete", table: "playthroughs", id: pt!.id });
    let completion: Completion | null = null;
    if (values) {
      const [c] = await tx.insert(completions).values({ ...values, completedOn: endedOn, gameId, playthroughId: pt!.id }).returning();
      undo.push({ op: "delete", table: "completions", id: c!.id });
      completion = toCompletion(c!);
    }

    // A second completion stops Steam's total lifting an earlier run: keep its hours as they were on screen.
    const nowPts = (await tx.select().from(playthroughs).where(eq(playthroughs.gameId, gameId))).map(toPlaythrough);
    const nowComps = completion ? [...comps, completion] : comps;
    for (const was of lifted) {
      const now = nowPts.find((p) => p.id === was.id)!;
      if (now.clockStartMin === 0 && !isFirstRun(now, nowPts, nowComps)) {
        const [old] = await tx.select().from(playthroughs).where(eq(playthroughs.id, was.id));
        await setPlaythrough(tx, old!, { playedMin: Math.max(old!.playedMin, was.totalMin) }, undo);
      }
    }

    const updated = await setGame(tx, row, { playedBefore: true }, undo);
    const word = new Date(`${endedOn}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
    const activityId = await record(tx, { action: "playthrough.add", summary: `Added a past run of ${row.title}, ${finished ? "finished" : ended} on ${word}`, undo, source });
    return { result: { game: toGame(updated), playthrough: toPlaythrough(pt!), completion }, activityId };
  });
}

export interface EndRunInput {
  result: RunResult;
  /** Defaults to `today`. */
  endedOn?: string;
  today: string;
}

/** playing → backlog as a dropped or shelved run: the playthrough is closed with a result and an end date. */
export async function endRun(db: Db, gameId: number, input: EndRunInput, source: ActivitySource): Promise<Mutation<LifecycleResult>> {
  validateEnd(input);
  return db.transaction(async (tx) => {
    const undo: UndoOp[] = [];
    const result = await endRunIn(tx, gameId, input, undo);
    const activityId = await record(tx, {
      action: input.result === "dropped" ? "game.drop" : "game.shelve",
      summary: input.result === "dropped" ? `Dropped ${result.game.title}` : `Shelved ${result.game.title}`,
      undo,
      source,
    });
    return { result, activityId };
  });
}

function validateEnd(input: EndRunInput) {
  v.oneOf(RUN_RESULTS)(input.result, "Result");
  v.date(input.endedOn ?? input.today, "Ended on");
}

async function endRunIn(tx: Tx, gameId: number, input: EndRunInput, undo: UndoOp[]): Promise<LifecycleResult> {
  const endedOn = input.endedOn ?? input.today;
  const row = await requireGameRow(tx, gameId, true);
  const pt = await activePlaythrough(tx, gameId);
  if (row.status !== "playing" || !pt) throw new ConflictError("Only a game that is being played can be dropped or shelved.");
  if (pt.startedOn && pt.startedOn > endedOn) throw new ValidationError("The end date can't be before the start date.");
  const closed = await setPlaythrough(tx, pt, { active: false, result: input.result, endedOn }, undo);
  const game = await setGame(tx, row, { status: "backlog" }, undo);
  return { game: toGame(game), playthrough: toPlaythrough(closed) };
}

export type BulkRunAction = "shelve" | "drop" | "complete";

/**
 * Shelve, drop or complete several games that are being played, in one transaction and one undoable activity.
 * `date` is the end or completion date (default today). One game that can't be changed fails the whole batch.
 */
export async function bulkRunAction(db: Db, ids: number[], action: BulkRunAction, opts: { date?: string; today: string }, source: ActivitySource): Promise<Mutation<{ count: number }>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) throw new ValidationError("Select at least one game.");
  const date = opts.date ?? opts.today;
  v.date(date, "Date");
  return db.transaction(async (tx) => {
    const undo: UndoOp[] = [];
    for (const id of unique.sort((a, b) => a - b)) {
      try {
        if (action === "complete") await markCompleteIn(tx, id, { completedOn: date, today: opts.today }, undo);
        else await endRunIn(tx, id, { result: action === "drop" ? "dropped" : "shelved", endedOn: date, today: opts.today }, undo);
      } catch (e) {
        // With several games picked, the message has to say which one it is about.
        if (isServiceError(e)) {
          const [game] = await tx.select({ title: games.title }).from(games).where(and(eq(games.id, id), isNull(games.deletedAt)));
          if (game) e.message = `${game.title}: ${e.message}`;
        }
        throw e;
      }
    }
    const n = `${unique.length} ${unique.length === 1 ? "game" : "games"}`;
    const word = action === "complete" ? "Completed" : action === "drop" ? "Dropped" : "Shelved";
    const activityId = await record(tx, { action: action === "complete" ? "game.bulkComplete" : action === "drop" ? "game.bulkDrop" : "game.bulkShelve", summary: `${word} ${n}`, undo, source });
    return { result: { count: unique.length }, activityId };
  });
}

/**
 * A completed game goes back to Now playing to be finished to 100%: the latest completion's run is reopened with the
 * story noted on it. The completion stays as it is until the run is finished, so the year it counts in doesn't move yet.
 */
export async function continueFor100(db: Db, gameId: number, today: string, source: ActivitySource): Promise<Mutation<LifecycleResult>> {
  return db.transaction(async (tx) => {
    const undo: UndoOp[] = [];
    const row = await requireGameRow(tx, gameId, true);
    if (row.status !== "completed") throw new ConflictError("Only a completed game can be continued for 100%.");
    const runRows = await tx.select().from(playthroughs).where(eq(playthroughs.gameId, gameId)).for("update");
    const compRows = await tx.select().from(completions).where(eq(completions.gameId, gameId)).orderBy(desc(completions.completedOn), desc(completions.id)).for("update");
    const [c] = compRows;
    if (!c) throw new ConflictError("This game has no completion to carry on from.");
    if (c.hundredPercent) throw new ConflictError("This game is already at 100%.");
    const game = await setGame(tx, row, { status: "playing", playedBefore: true }, undo);
    const stray = runRows.find((r) => r.active && r.id !== c.playthroughId);
    if (stray) await setPlaythrough(tx, stray, { active: false }, undo);

    const old = runRows.find((r) => r.id === c.playthroughId);
    const logged = old ? runTime(toPlaythrough(old), row.steamPlaytimeMin, isFirstRun(toPlaythrough(old), runRows.map(toPlaythrough), compRows.map(toCompletion))).runMin : 0;
    const noted = c.storyOn !== null || c.storyMin !== null;
    const story = { storyOn: c.storyOn ?? c.completedOn, storyMin: noted ? c.storyMin : (c.playedMin ?? (logged || null)) };
    let pt: PlaythroughRow;
    if (old) {
      // Hours typed on the completion can be more than the run logged: the run carries on from them.
      const playedMin = Math.max(old.playedMin, old.clockStartMin + (c.playedMin ?? 0));
      pt = await setPlaythrough(tx, old, { active: true, result: null, endedOn: null, onHold: false, target: "100%", playedMin, ...story }, undo);
    } else {
      const [added] = await tx
        .insert(playthroughs)
        .values({ gameId, active: true, target: "100%", startedOn: c.startedOn, clockStartMin: 0, playedMin: c.playedMin ?? 0, playedWith: c.playedWith, ...story })
        .returning();
      pt = added!;
      // From here on the names are the run's.
      const link = { playthroughId: pt.id, playedWith: [] };
      undo.push({ op: "delete", table: "playthroughs", id: pt.id }, restoreOp("completions", c, { ...link, updatedAt: null }));
      await tx.update(completions).set(link).where(eq(completions.id, c.id));
    }
    let summary = `Continued ${game.title} for 100%`;
    let playthrough = toPlaythrough(pt);
    // Play seen since it was finished goes on the reopened run, as with any other start.
    const waiting = await openWaiting(tx, gameId, today);
    if (waiting) {
      playthrough = await addTime(tx, pt.id, waiting, today, undo);
      await resolveWaiting(tx, waiting, "accepted", undo);
      if (waiting.minutes > 0) summary += `, with ${formatDuration(waiting.minutes)} from ${waiting.src.label}`;
    }
    const activityId = await record(tx, { action: "game.startPlaying", summary, undo, source });
    return { result: { game: toGame(game), playthrough }, activityId };
  });
}

/** playing → backlog (the playthrough is closed and kept as history), or completed → backlog on request. */
export async function moveToBacklog(db: Db, gameId: number, source: ActivitySource): Promise<Mutation<LifecycleResult>> {
  return db.transaction(async (tx) => {
    const row = await requireGameRow(tx, gameId, true);
    if (row.status === "backlog") throw new ConflictError("This game is already in the backlog.");
    const undo: UndoOp[] = [];
    let pt = await activePlaythrough(tx, gameId);
    if (pt) pt = await setPlaythrough(tx, pt, { active: false }, undo);
    const game = await setGame(tx, row, { status: "backlog" }, undo);
    const activityId = await record(tx, {
      action: "game.toBacklog",
      summary: `Moved ${game.title} back to the backlog`,
      undo,
      source,
    });
    return { result: { game: toGame(game), playthrough: pt ? toPlaythrough(pt) : null }, activityId };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Completions

async function requireCompletion(tx: Tx, id: number): Promise<{ c: CompletionRow; game: GameRow }> {
  const [r] = await tx
    .select({ c: completions, game: games })
    .from(completions)
    .innerJoin(games, eq(games.id, completions.gameId))
    .where(and(eq(completions.id, id), isNull(games.deletedAt)))
    .for("update");
  if (!r) throw new NotFoundError("That completion doesn't exist.");
  return r;
}

export async function updateCompletion(
  db: Db,
  id: number,
  patch: CompletionPatch,
  today: string,
  source: ActivitySource,
): Promise<Mutation<Completion>> {
  const values = completionPatchValues(patch);
  return db.transaction(async (tx) => {
    const { c, game } = await requireCompletion(tx, id);
    checkOrder(values.startedOn === undefined ? c.startedOn : values.startedOn, values.completedOn ?? c.completedOn);
    const { playedWith, ...fields } = values;
    const changes = changedValues(c, c.playthroughId === null ? values : fields);
    const after = { ...c, ...changes };
    checkStory({ ...after, totalMin: after.playedMin || null }, today, Object.keys(changes));
    const undo: UndoOp[] = [];
    let updated = c;
    // Who you played with is changed where it is kept: on the run, when the completion has one.
    let names = { before: c.playedWith, changed: {} as { playedWith?: string[] } };
    if (c.playthroughId !== null && playedWith !== undefined) {
      const [run] = await tx.select().from(playthroughs).where(eq(playthroughs.id, c.playthroughId)).for("update");
      names = { before: run!.playedWith, changed: changedValues(run!, { playedWith }) };
      await setPlaythrough(tx, run!, names.changed, undo);
    }
    // A run carrying on from this completion is found by its story day, so the two move together.
    if (c.playthroughId !== null && ["storyOn", "storyMin", "completedOn"].some((k) => k in changes)) {
      const [pt] = await tx.select().from(playthroughs).where(and(eq(playthroughs.id, c.playthroughId), eq(playthroughs.active, true))).for("update");
      if (pt && continuedFrom(pt, [c])) {
        await setPlaythrough(tx, pt, { storyOn: after.storyOn ?? after.completedOn, ...("storyMin" in changes ? { storyMin: after.storyMin } : {}) }, undo);
      }
    }
    if (Object.keys(changes).length > 0) {
      undo.push(restoreOp("completions", c, changes));
      [updated] = (await tx.update(completions).set(changes).where(eq(completions.id, id)).returning()) as [
        CompletionRow,
      ];
    }
    const activityId = await record(tx, {
      action: "completion.update",
      summary: editSummary("completions", game.title, { ...c, playedWith: names.before }, { ...changes, ...names.changed }, `Edited the completion of ${game.title}`),
      undo,
      source,
    });
    return { result: toCompletion(updated), activityId };
  });
}

/** Set the score of several completions at once (one undoable activity). `score: null` clears it. */
export async function bulkUpdateCompletions(db: Db, ids: number[], patch: { score: number | null }, source: ActivitySource): Promise<Mutation<{ count: number }>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) throw new ValidationError("Select at least one completed game.");
  const values = completionPatchValues({ score: patch.score });
  return db.transaction(async (tx) => {
    const undo: UndoOp[] = [];
    for (const id of unique.sort((a, b) => a - b)) {
      const { c } = await requireCompletion(tx, id);
      const changes = changedValues(c, values);
      if (Object.keys(changes).length === 0) continue;
      undo.push(restoreOp("completions", c, changes));
      await tx.update(completions).set(changes).where(eq(completions.id, id));
    }
    const n = `${unique.length} ${unique.length === 1 ? "game" : "games"}`;
    const activityId = await record(tx, { action: "completion.bulkUpdate", summary: patch.score === null ? `Cleared the score of ${n}` : `Scored ${n} ${patch.score}/10`, undo, source });
    return { result: { count: unique.length }, activityId };
  });
}

/** Delete a completion record. The game's status is left as is (use moveToBacklog to change it). */
export async function deleteCompletion(db: Db, id: number, source: ActivitySource): Promise<Mutation<Completion>> {
  return db.transaction(async (tx) => {
    const { c, game } = await requireCompletion(tx, id);
    await tx.delete(completions).where(eq(completions.id, id));
    const activityId = await record(tx, {
      action: "completion.delete",
      summary: `Deleted a completion of ${game.title}`,
      undo: [{ op: "insert", table: "completions", row: toJsonRow(c) }],
      source,
      parents: c.playthroughId != null ? [rowKey("playthroughs", c.playthroughId)] : [],
    });
    return { result: toCompletion(c), activityId };
  });
}
