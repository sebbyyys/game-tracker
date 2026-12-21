import { addDays, daysBetween } from "../dates.ts";
import type { RunStatus } from "./runs.ts";

export interface TimelineSession {
  id?: number;
  playedOn: string;
  minutes: number;
  note?: string | null;
  source?: string;
}

export interface TimelineUnlock {
  id?: number;
  name: string;
  unlockedOn: string | null;
}

export type TimelineMarkKind = "start" | "shelve" | "resume" | "end";

export interface TimelineMark {
  date: string;
  kind: TimelineMarkKind;
  label: string;
}

export interface TimelineDay {
  date: string;
  minutes: number;
  sessions: TimelineSession[];
  unlocks: TimelineUnlock[];
}

export interface RunTimeline {
  from: string;
  to: string;
  /** Every calendar day from `from` to `to`, so quiet days show as gaps. */
  days: TimelineDay[];
  /** The longest day, in minutes (bar height scale); 0 when nothing was played. */
  maxMin: number;
  marks: TimelineMark[];
}

/** A quiet stretch of this many days or more counts as the run being shelved. */
export const SHELVE_GAP_DAYS = 14;

const END_LABEL: Partial<Record<RunStatus, string>> = { completed: "Completed", mastered: "Mastered", dropped: "Dropped", shelved: "Shelved", stopped: "Stopped" };

/**
 * One run as a day-by-day timeline: minutes per day, achievements unlocked on each day (inside the run's span), and marks for
 * the start, the end, and the shelve/resume pairs found in long quiet stretches. Returns null when the run has no dated play
 * and no start date. `today` closes an open run.
 */
export function buildRunTimeline(opts: {
  sessions: readonly TimelineSession[];
  achievements?: readonly TimelineUnlock[];
  startedOn: string | null;
  endedOn: string | null;
  status: RunStatus;
  today: string;
  gapDays?: number;
}): RunTimeline | null {
  const gap = opts.gapDays ?? SHELVE_GAP_DAYS;
  const real = opts.sessions.filter((s) => Number.isFinite(s.minutes) && s.minutes > 0 && s.playedOn <= opts.today);
  const played = real.map((s) => s.playedOn).sort();
  if (!played.length && !opts.startedOn) return null;
  const open = opts.status === "playing";
  let from = [opts.startedOn, played[0]].filter((d): d is string => !!d).sort()[0]!;
  let to = open ? opts.today : [opts.endedOn, played[played.length - 1]].filter((d): d is string => !!d).sort().pop() ?? from;
  if (to < from) to = from;
  if (to > opts.today) to = opts.today;
  if (from > to) from = to;
  const byDay = new Map<string, TimelineDay>();
  const n = daysBetween(from, to);
  for (let i = 0; i <= n; i++) {
    const date = addDays(from, i);
    byDay.set(date, { date, minutes: 0, sessions: [], unlocks: [] });
  }
  for (const s of real) {
    const d = byDay.get(s.playedOn);
    if (!d) continue;
    d.minutes += s.minutes;
    d.sessions.push(s);
  }
  for (const a of opts.achievements ?? []) if (a.unlockedOn) byDay.get(a.unlockedOn)?.unlocks.push(a);
  const days = [...byDay.values()];
  const marks: TimelineMark[] = [];
  if (opts.startedOn) marks.push({ date: opts.startedOn < from ? from : opts.startedOn, kind: "start", label: "Started" });
  const playedDays = [...new Set(played)];
  for (let i = 1; i < playedDays.length; i++) {
    if (daysBetween(playedDays[i - 1]!, playedDays[i]!) >= gap) {
      marks.push({ date: playedDays[i - 1]!, kind: "shelve", label: "Shelved" });
      marks.push({ date: playedDays[i]!, kind: "resume", label: "Resumed" });
    }
  }
  const end = END_LABEL[opts.status];
  if (end && !open) marks.push({ date: to, kind: "end", label: end });
  marks.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { from, to, days, maxMin: days.reduce((m, d) => Math.max(m, d.minutes), 0), marks };
}
