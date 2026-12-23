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

/** A journal note or an Area history entry of the run. */
export interface TimelineNote {
  id?: number;
  notedOn: string;
  kind: "note" | "area";
  text: string;
}

export type TimelineMarkKind = "start" | "shelve" | "resume" | "end";

export interface TimelineMark {
  date: string;
  kind: TimelineMarkKind;
  label: string;
  /** True for a mark guessed from a long quiet stretch rather than recorded; drawn lighter. */
  approx?: boolean;
}

/** A shelve or resume recorded in the change log. */
export interface TimelineEvent {
  date: string;
  kind: "shelve" | "resume";
  label?: string;
}

export interface TimelineDay {
  date: string;
  minutes: number;
  sessions: TimelineSession[];
  unlocks: TimelineUnlock[];
  notes: TimelineNote[];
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
 * the start, the end, and shelve/resume marks. Recorded `events` are used as they are; a long quiet stretch with no recorded event
 * in it still counts as a guessed shelve and resume (older runs), marked `approx`. Returns null when the run has no dated play
 * and no start date. `today` closes an open run. Notes sit on their day; they never widen the span, so one dated outside
 * it is left off.
 */
export function buildRunTimeline(opts: {
  sessions: readonly TimelineSession[];
  achievements?: readonly TimelineUnlock[];
  notes?: readonly TimelineNote[];
  startedOn: string | null;
  endedOn: string | null;
  status: RunStatus;
  today: string;
  gapDays?: number;
  /** Shelves and resumes of this run from the change log. */
  events?: readonly TimelineEvent[];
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
    byDay.set(date, { date, minutes: 0, sessions: [], unlocks: [], notes: [] });
  }
  for (const s of real) {
    const d = byDay.get(s.playedOn);
    if (!d) continue;
    d.minutes += s.minutes;
    d.sessions.push(s);
  }
  for (const a of opts.achievements ?? []) if (a.unlockedOn) byDay.get(a.unlockedOn)?.unlocks.push(a);
  for (const n of opts.notes ?? []) byDay.get(n.notedOn)?.notes.push(n);
  const days = [...byDay.values()];
  const marks: TimelineMark[] = [];
  if (opts.startedOn) marks.push({ date: opts.startedOn < from ? from : opts.startedOn, kind: "start", label: "Started" });
  const events = (opts.events ?? []).filter((e) => e.date >= from && e.date <= to);
  for (const e of events) marks.push({ date: e.date, kind: e.kind, label: e.label ?? (e.kind === "shelve" ? "Shelved" : "Resumed") });
  const playedDays = [...new Set(played)];
  for (let i = 1; i < playedDays.length; i++) {
    const a = playedDays[i - 1]!;
    const b = playedDays[i]!;
    if (daysBetween(a, b) >= gap && !events.some((e) => e.date >= a && e.date <= b)) {
      marks.push({ date: a, kind: "shelve", label: "Shelved", approx: true });
      marks.push({ date: b, kind: "resume", label: "Resumed", approx: true });
    }
  }
  const end = END_LABEL[opts.status];
  if (end && !open && !marks.some((m) => m.date === to && m.label === end)) marks.push({ date: to, kind: "end", label: end });
  marks.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { from, to, days, maxMin: days.reduce((m, d) => Math.max(m, d.minutes), 0), marks };
}
