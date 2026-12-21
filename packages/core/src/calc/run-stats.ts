import { addDays, daysBetween } from "../dates.ts";

/** What a run's stats need from one logged session. */
export interface StatSession {
  playedOn: string;
  minutes: number;
}

export interface RunStats {
  /** Distinct days with time logged. */
  daysPlayed: number;
  /** Logged sessions (one Steam day counts as one). */
  sessions: number;
  avgSessionMin: number;
  longestSessionMin: number;
  /** Hours per week over the run's span (at least one week, so a short burst isn't inflated). */
  hoursPerWeek: number;
  /** Most consecutive days with time logged. */
  longestStreak: number;
  /** Days since the last session; only for an open run (null when finished). */
  gapDays: number | null;
}

/** Stats for one run from its sessions. No sessions with time gives null (never NaN). `today` is needed for the gap and the open run's span. */
export function runStats(sessions: readonly StatSession[], opts: { today: string; open: boolean }): RunStats | null {
  const real = sessions.filter((s) => Number.isFinite(s.minutes) && s.minutes > 0);
  if (!real.length) return null;
  const days = [...new Set(real.map((s) => s.playedOn))].sort();
  const total = real.reduce((n, s) => n + s.minutes, 0);
  const first = days[0]!;
  const last = days[days.length - 1]!;
  const end = opts.open && opts.today > last ? opts.today : last;
  const spanDays = Math.max(7, daysBetween(first, end) + 1);
  let streak = 1;
  let best = 1;
  for (let i = 1; i < days.length; i++) {
    streak = days[i] === addDays(days[i - 1]!, 1) ? streak + 1 : 1;
    best = Math.max(best, streak);
  }
  return {
    daysPlayed: days.length,
    sessions: real.length,
    avgSessionMin: Math.round(total / real.length),
    longestSessionMin: Math.max(...real.map((s) => s.minutes)),
    hoursPerWeek: total / 60 / (spanDays / 7),
    longestStreak: best,
    gapDays: opts.open ? Math.max(0, daysBetween(last, opts.today)) : null,
  };
}
