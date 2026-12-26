import { daysBetween } from "../dates.ts";
import { namesOfRun } from "../names.ts";
import type { Completion, Game, Playthrough } from "../types.ts";

/** How a run stands. "stopped" is an old run that was closed without a result (moved back to the backlog). */
export type RunStatus = "playing" | "completed" | "mastered" | "dropped" | "shelved" | "stopped";

/** One playthrough of a game, from a playthrough record, a completion record or both. */
export interface Run {
  /** Stable key: `p<playthroughId>` or `c<completionId>` when there is no playthrough. */
  key: string;
  /** 1-based, in the order the runs were started. */
  number: number;
  name: string | null;
  /** The name, or "Run N". */
  label: string;
  playthroughId: number | null;
  completionId: number | null;
  status: RunStatus;
  startedOn: string | null;
  endedOn: string | null;
  /** Hours spent in this run only (minutes); null when unknown. */
  runMin: number | null;
  clockStartMin: number;
  score: number | null;
  review: string | null;
  storyOn: string | null;
  storyMin: number | null;
  /** Who you played it with. */
  playedWith: string[];
}

/** True when the playthrough is the game's first run: no other playthrough started before it and no other completion. */
export function isFirstRun(pt: Pick<Playthrough, "id" | "gameId">, playthroughs: readonly Pick<Playthrough, "id" | "gameId">[], completions: readonly Pick<Completion, "gameId" | "playthroughId">[]): boolean {
  if (playthroughs.some((p) => p.gameId === pt.gameId && p.id < pt.id)) return false;
  return !completions.some((c) => c.gameId === pt.gameId && c.playthroughId !== pt.id);
}

/**
 * This run's time. The clock holds the game's total; the run is what came after `clockStartMin`.
 * Steam's lifetime total lifts the run when it is the first run, or when the run started with a clock (so Steam's total
 * and the clock are on the same scale). A later run that started with 0 on the clock only counts the time logged on it.
 * `totalMin` is the time on the game's clock, `runMin` the time of this run.
 */
export function runTime(pt: Pick<Playthrough, "playedMin" | "clockStartMin">, steamMin: number | null | undefined, firstRun: boolean): { totalMin: number; runMin: number; source: "steam" | "logged" } {
  const steam = steamMin ?? 0;
  const useSteam = (firstRun || pt.clockStartMin > 0) && steam > pt.playedMin;
  const totalMin = useSteam ? steam : pt.playedMin;
  return { totalMin, runMin: Math.max(0, totalMin - pt.clockStartMin), source: useSteam ? "steam" : "logged" };
}

/** Everything played on a game so far: Steam's total, or the largest clock of a run, or finished-without-tracking times added up. */
export function lifetimeMin(game: Pick<Game, "steamPlaytimeMin">, playthroughs: readonly Pick<Playthrough, "playedMin">[], completions: readonly Pick<Completion, "playthroughId" | "playedMin">[]): number {
  const unlinked = completions.filter((c) => c.playthroughId === null).reduce((s, c) => s + (c.playedMin ?? 0), 0);
  return Math.max(game.steamPlaytimeMin ?? 0, unlinked, ...playthroughs.map((p) => p.playedMin));
}

/**
 * The completion a run was reopened from, if it was: one whose day, or story day, is the run's story day. Finishing
 * such a run changes that completion instead of adding one, so the game is counted once.
 */
export function continuedFrom<C extends { id: number; playthroughId: number | null; completedOn: string; storyOn?: string | null }>(
  pt: { id: number; storyOn?: string | null },
  completions: readonly C[],
): C | undefined {
  if (!pt.storyOn) return undefined;
  return completions
    .filter((c) => c.playthroughId === pt.id && (c.completedOn === pt.storyOn || c.storyOn === pt.storyOn))
    .sort((a, b) => b.completedOn.localeCompare(a.completedOn) || b.id - a.id)[0];
}

/**
 * The run's own time as it stood at the end of `date`: its time now, less what was played after that day. Null when it
 * can't be told: no time on the run, or no sessions to say what came after a day before the last one played.
 */
export function storyMinAt(date: string, runMin: number | null, sessions: readonly { playedOn: string; minutes: number }[], lastPlayedOn: string | null = null): number | null {
  if (runMin === null) return null;
  if (!sessions.length) return lastPlayedOn !== null && date < lastPlayedOn ? null : runMin;
  return Math.max(0, sessions.reduce((left, s) => (s.playedOn > date ? left - s.minutes : left), runMin));
}

const DAY_ORDER = "0000-00-00";

/** All runs of a game, oldest first. Completions without a playthrough are runs too. */
export function buildRuns(game: Pick<Game, "steamPlaytimeMin" | "status">, playthroughs: readonly Playthrough[], completions: readonly Completion[]): Run[] {
  const runs: Omit<Run, "number" | "label">[] = [];
  const byPt = new Map<number, Completion[]>();
  for (const c of completions) if (c.playthroughId !== null) byPt.set(c.playthroughId, [...(byPt.get(c.playthroughId) ?? []), c]);
  for (const pt of playthroughs) {
    const done = [...(byPt.get(pt.id) ?? [])].sort((a, b) => b.completedOn.localeCompare(a.completedOn) || b.id - a.id)[0] ?? null;
    const first = isFirstRun(pt, playthroughs, completions);
    const time = runTime(pt, game.steamPlaytimeMin, first);
    let status: RunStatus;
    if (pt.active) status = "playing";
    else if (done) status = done.hundredPercent ? "mastered" : "completed";
    else status = pt.result ?? "stopped";
    // A reopened run that was completed before reads as playing; its old completion is still its own run entry below.
    const finished = !pt.active && done !== null;
    runs.push({
      key: `p${pt.id}`,
      name: pt.name,
      playthroughId: pt.id,
      completionId: finished ? done.id : null,
      status,
      startedOn: finished ? (done.startedOn ?? pt.startedOn) : pt.startedOn,
      endedOn: finished ? done.completedOn : pt.active ? null : (pt.endedOn ?? pt.lastPlayedOn),
      runMin: finished ? (done.playedMin ?? time.runMin) : pt.active ? time.runMin : Math.max(0, pt.playedMin - pt.clockStartMin),
      clockStartMin: pt.clockStartMin,
      score: finished ? done.score : null,
      review: finished ? (done.notes ?? pt.review) : pt.review,
      storyOn: (finished ? done : pt).storyOn ?? null,
      storyMin: (finished ? done : pt).storyMin ?? null,
      playedWith: namesOfRun(pt, done),
    });
  }
  const linked = new Set(playthroughs.map((p) => p.id));
  for (const c of completions) {
    // Completions of a playthrough that is playing again, or already listed with it, are not extra runs.
    if (c.playthroughId !== null && linked.has(c.playthroughId)) continue;
    runs.push({
      key: `c${c.id}`,
      name: null,
      playthroughId: null,
      completionId: c.id,
      status: c.hundredPercent ? "mastered" : "completed",
      startedOn: c.startedOn,
      endedOn: c.completedOn,
      runMin: c.playedMin,
      clockStartMin: 0,
      score: c.score,
      review: c.notes,
      storyOn: c.storyOn ?? null,
      storyMin: c.storyMin ?? null,
      playedWith: namesOfRun(null, c),
    });
  }
  const sortKey = (r: Omit<Run, "number" | "label">) => r.startedOn ?? r.endedOn ?? DAY_ORDER;
  runs.sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || a.key.localeCompare(b.key, undefined, { numeric: true }));
  return runs.map((r, i) => ({ ...r, number: i + 1, label: r.name?.trim() || `Run ${i + 1}` }));
}

/** The finished run (completed or mastered) with the latest end date. Its score is the game's score. */
export function latestFinishedRun(runs: readonly Run[]): Run | null {
  const done = runs.filter((r) => r.status === "completed" || r.status === "mastered");
  return done.reduce<Run | null>((best, r) => (best === null || (r.endedOn ?? "") >= (best.endedOn ?? "") ? r : best), null);
}

/** Scored runs that came before the latest finished one, for the "Run 1: 8/10" hint beside a game's score. */
export function earlierScoredRuns(runs: readonly Run[]): Run[] {
  const latest = latestFinishedRun(runs);
  return runs.filter((r) => r.score !== null && r !== latest && (latest === null || r.number < latest.number));
}

export type StartMode = "new" | "continue";

/** The run "Continue" would reopen: the latest run that has a playthrough and is not playing now. */
export function continuableRun(runs: readonly Run[]): Run | null {
  const last = runs[runs.length - 1];
  return last && last.playthroughId !== null && last.status !== "playing" ? last : null;
}

/** Continue when the latest run is shelved (or stopped), or ended less than 30 days ago; otherwise a new run. */
export function defaultStartMode(runs: readonly Run[], today: string): StartMode {
  const run = continuableRun(runs);
  if (!run) return "new";
  if (run.status === "shelved" || run.status === "stopped") return "continue";
  return run.endedOn !== null && daysBetween(run.endedOn, today) < 30 ? "continue" : "new";
}
