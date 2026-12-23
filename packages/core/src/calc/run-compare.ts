import { daysBetween } from "../dates.ts";
import { runStats, type StatSession } from "./run-stats.ts";
import type { Run, RunStatus } from "./runs.ts";

/** One side of a comparison of two runs. */
export interface CompareRun {
  run: Pick<Run, "status" | "startedOn" | "endedOn" | "runMin" | "score">;
  /** Logged sessions of the run's playthrough; empty for a run without one. */
  sessions: readonly StatSession[];
  /** Achievements unlocked in the run; null when that can't be told. */
  achievements: number | null;
}

/** A run's numbers; null means unknown. An open run has no end date yet. */
export interface RunFigures {
  status: RunStatus;
  startedOn: string | null;
  endedOn: string | null;
  timeMin: number | null;
  /** Days from the start to the end (or today), both included. */
  spanDays: number | null;
  daysPlayed: number | null;
  avgSessionMin: number | null;
  score: number | null;
  achievements: number | null;
}

export type CompareNumber = "timeMin" | "spanDays" | "daysPlayed" | "avgSessionMin" | "score" | "achievements";

export interface RunComparison {
  a: RunFigures;
  b: RunFigures;
  /** b minus a; null when either side is unknown. */
  diff: Record<CompareNumber, number | null>;
}

function figures({ run, sessions, achievements }: CompareRun, today: string): RunFigures {
  const open = run.status === "playing";
  const stats = runStats(sessions, { today, open });
  const end = open ? today : run.endedOn;
  return {
    status: run.status,
    startedOn: run.startedOn,
    endedOn: open ? null : run.endedOn,
    // A closed run with no time at all was not tracked; an open one has simply not been played yet.
    timeMin: !open && run.runMin === 0 ? null : run.runMin,
    spanDays: run.startedOn && end && end >= run.startedOn ? daysBetween(run.startedOn, end) + 1 : null,
    daysPlayed: stats?.daysPlayed ?? null,
    avgSessionMin: stats?.avgSessionMin ?? null,
    score: run.score,
    achievements,
  };
}

/** Two runs side by side, with the plain difference of each number. */
export function compareRuns(a: CompareRun, b: CompareRun, today: string): RunComparison {
  const x = figures(a, today);
  const y = figures(b, today);
  const minus = (k: CompareNumber) => (x[k] === null || y[k] === null ? null : y[k] - x[k]);
  return {
    a: x,
    b: y,
    diff: { timeMin: minus("timeMin"), spanDays: minus("spanDays"), daysPlayed: minus("daysPlayed"), avgSessionMin: minus("avgSessionMin"), score: minus("score"), achievements: minus("achievements") },
  };
}
