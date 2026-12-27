import { addDays, daysBetween, isIsoDate } from "../dates.ts";
import { formatDuration } from "../durations.ts";
import { formatNumber } from "../format.ts";
import { playingRow, targetMinutes } from "./playing.ts";
import type { Run, RunStatus } from "./runs.ts";
import type { Game, Playthrough, Settings, Target } from "../types.ts";

// The pace chart of one run: played time added up day by day, the target length, and where the pace leads.
// The run's total, pace and finish date are never worked out again here: they come from playingRow (the run
// being played) or from the run itself (an ended one), so they match Now playing and the drawer.

export interface PaceSession {
  playedOn: string;
  minutes: number;
}

export interface PacePoint {
  date: string;
  /** Time dated on this day. */
  dayMin: number;
  /** The run's time at the end of this day. */
  totalMin: number;
}

/** What can be said about the run's finish. */
export type PaceState = "ongoing" | "no-length" | "ended" | "on-hold" | "reached" | "no-pace" | "projected";

export interface Pace {
  state: PaceState;
  status: RunStatus;
  totalMin: number;
  target: Target;
  /** The length aimed for; null for an ongoing game or when HowLongToBeat has no time. */
  targetMin: number | null;
  leftMin: number | null;
  paceMinPerWeek: number | null;
  /** Set only when state is "projected". */
  estFinish: string | null;
  /** Why there is no finish date, for state "no-pace". */
  noPaceReason: "no-start" | "started-today" | "nothing-logged" | "too-slow" | null;
  /** First and last day of the played line. */
  from: string;
  to: string;
  /** Time that has no date: the line starts here. */
  startMin: number;
  /** Dated time beyond the run's total (a total edited down, or time already on the clock). */
  overDatedMin: number;
  datedMin: number;
  /** One per day with dated play, oldest first. */
  points: PacePoint[];
}

export function runPace(opts: {
  run: Pick<Run, "status" | "runMin" | "startedOn" | "endedOn">;
  playthrough: Playthrough;
  game: Game;
  sessions: readonly PaceSession[];
  settings: Settings;
  today: string;
  firstRun: boolean;
}): Pace | null {
  const { run, playthrough: pt, game, today } = opts;
  const open = run.status === "playing";
  const row = open ? playingRow(pt, game, opts.settings, today, opts.firstRun, opts.sessions) : null;
  const totalMin = row ? row.playedMin : run.runMin;
  if (totalMin === null) return null;
  const length = game.ongoing ? null : targetMinutes(pt, game);
  const targetMin = length !== null && length > 0 ? length : null;

  const byDay = new Map<string, number>();
  for (const s of opts.sessions) {
    if (Number.isFinite(s.minutes) && s.minutes > 0 && s.playedOn <= today) byDay.set(s.playedOn, (byDay.get(s.playedOn) ?? 0) + s.minutes);
  }
  const days = [...byDay.keys()].sort();
  const datedMin = days.reduce((n, d) => n + byDay.get(d)!, 0);
  // Counted back from the total, so the line always ends on it: undated time sits at the start, and dated time
  // beyond the total is taken off the earliest days.
  let cum = totalMin - datedMin;
  const points = days.map((date) => {
    const dayMin = byDay.get(date)!;
    cum += dayMin;
    return { date, dayMin, totalMin: Math.max(0, cum) };
  });

  const first = [run.startedOn, days[0]].filter((d): d is string => !!d).sort()[0];
  let to = open ? today : ([run.endedOn, days[days.length - 1]].filter((d): d is string => !!d).sort().pop() ?? first ?? today);
  if (to > today) to = today;
  const from = first && first < to ? first : to;

  const leftMin = row ? row.hoursLeftMin : null;
  // A crawl can put the finish past year 9999, which is no date to draw.
  const finish = row?.estFinish && isIsoDate(row.estFinish) ? row.estFinish : null;
  const state: PaceState = game.ongoing
    ? "ongoing"
    : targetMin === null
      ? "no-length"
      : !row
        ? "ended"
        : pt.onHold
          ? "on-hold"
          : leftMin === 0
            ? "reached"
            : finish === null
              ? "no-pace"
              : "projected";

  return {
    state,
    status: run.status,
    totalMin,
    target: pt.target,
    targetMin,
    leftMin,
    paceMinPerWeek: row?.paceMinPerWeek ?? null,
    estFinish: state === "projected" ? finish : null,
    noPaceReason: state !== "no-pace" ? null : row!.estFinish !== null ? "too-slow" : row!.daysActive === null ? "no-start" : row!.daysActive <= 0 ? "started-today" : "nothing-logged",
    from,
    to,
    startMin: Math.max(0, totalMin - datedMin),
    overDatedMin: Math.max(0, datedMin - totalMin),
    datedMin,
    points,
  };
}

/** A chart needs two days to draw a line between. */
export const hasPaceChart = (p: Pace): boolean => p.points.length >= 2;

export type PaceMomentKind = "start" | "day" | "today" | "end" | "finish";

export interface PaceMoment extends PacePoint {
  kind: PaceMomentKind;
}

/** The moments the chart's readout steps through and its table lists, oldest first. */
export function paceMoments(p: Pace): PaceMoment[] {
  const out: PaceMoment[] = p.points.map((q) => ({ ...q, kind: "day" }));
  if (p.points[0]?.date !== p.from) out.unshift({ kind: "start", date: p.from, dayMin: 0, totalMin: p.startMin });
  if (out[out.length - 1]!.date !== p.to) out.push({ kind: p.status === "playing" ? "today" : "end", date: p.to, dayMin: 0, totalMin: p.totalMin });
  if (p.estFinish !== null) out.push({ kind: "finish", date: p.estFinish, dayMin: 0, totalMin: p.targetMin! });
  return out;
}

export interface PaceWindow {
  from: string;
  to: string;
  /** Where the projection line ends on the chart; null when there is none. */
  projectionEnd: { date: string; totalMin: number } | null;
  /** The finish is further off than the chart reaches. */
  clipped: boolean;
}

/** The dates the chart spans. A finish far beyond the history is cut off so the played line stays readable. */
export function paceWindow(p: Pace): PaceWindow {
  if (p.estFinish === null) return { from: p.from, to: p.to, projectionEnd: null, clipped: false };
  const maxAhead = Math.max(60, daysBetween(p.from, p.to) * 2);
  const ahead = daysBetween(p.to, p.estFinish);
  const clipped = ahead > maxAhead;
  const to = clipped ? addDays(p.to, maxAhead) : p.estFinish;
  const totalMin = clipped ? p.totalMin + ((p.targetMin! - p.totalMin) * maxAhead) / ahead : p.targetMin!;
  return { from: p.from, to, projectionEnd: { date: to, totalMin }, clipped };
}

const dateText = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });

/** Date ticks for the x axis, at most `max` of them: days for a short span, months or years for a long one. */
export function paceDateTicks(from: string, to: string, max: number): { date: string; label: string }[] {
  const span = daysBetween(from, to);
  const room = Math.max(2, Math.floor(max));
  if (span <= 62) {
    const step = [1, 2, 3, 7, 14, 21, 31].find((s) => Math.floor(span / s) + 1 <= room) ?? 62;
    return Array.from({ length: Math.floor(span / step) + 1 }, (_, i) => {
      const date = addDays(from, i * step);
      return { date, label: dateText(date, { day: "numeric", month: "short" }) };
    });
  }
  const starts: string[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  for (;;) {
    const date = `${y}-${String(m).padStart(2, "0")}-01`;
    if (date > to) break;
    if (date >= from) starts.push(date);
    if (++m > 12) {
      m = 1;
      y++;
    }
  }
  // Every month, quarter, half year or year(s), counted from January so the labels are round ones.
  const monthNo = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
  const every = [1, 2, 3, 4, 6, 12, 24, 60, 120].find((e) => starts.filter((d) => monthNo(d) % e === 0).length <= room) ?? 240;
  // Across years, January is written as its year ("Oct", "2027", "Apr"): a two-digit year reads like a day.
  const manyYears = from.slice(0, 4) !== to.slice(0, 4);
  return starts
    .filter((d) => monthNo(d) % every === 0)
    .map((date) => ({ date, label: every >= 12 || (manyYears && date.slice(5, 7) === "01") ? date.slice(0, 4) : dateText(date, { month: "short" }) }));
}

/** Round gridlines for the y axis, in minutes: 0 up to the first one at or above `maxMin`. */
export function paceHourTicks(maxMin: number, want = 4): number[] {
  const top = Math.max(maxMin, 30);
  const steps = [15, 30, 60, 120, 300, 600, 1200, 1500, 3000, 6000, 12000, 30000, 60000];
  const step = steps.find((s) => Math.ceil(top / s) <= want) ?? Math.ceil(top / want / 60000) * 60000;
  return Array.from({ length: Math.ceil(top / step) + 1 }, (_, i) => i * step);
}

/** A length in as few words as it takes: "26h", "26h 30m". */
export const paceHours = (min: number): string => (min % 60 === 0 ? `${formatNumber(min / 60)}h` : min < 60 ? `${Math.round(min)}m` : formatDuration(min));

const TARGET_NAME: Record<Target, string> = { Main: "Main", "Main+Extra": "Main + extra", "100%": "100%" };
export const paceTargetName = (t: Target): string => TARGET_NAME[t];

/** A finish date: "14 January", with the year when it could be mistaken, and only month and year when it is years off. */
export function paceFinishDate(date: string, today: string): string {
  const days = daysBetween(today, date);
  if (days >= 365) return dateText(date, { month: "long", year: "numeric" });
  return dateText(date, days >= 270 ? { day: "numeric", month: "long", year: "numeric" } : { day: "numeric", month: "long" });
}

const ENDED_WORD: Record<RunStatus, string> = { playing: "Playing", completed: "Finished", mastered: "Mastered", dropped: "Dropped", shelved: "Shelved", stopped: "Stopped" };
const NO_PACE = {
  "no-start": "there's no start date",
  "started-today": "the run started today",
  "nothing-logged": "nothing is logged yet",
  "too-slow": "the pace is too slow to put a date on it",
} as const;

/** The one plain sentence above the chart. */
export function paceSummary(p: Pace, today: string): string {
  const total = formatDuration(p.totalMin);
  if (p.state === "ongoing") return `${total} played. This game is ongoing, so there's no target or finish date.`;
  if (p.targetMin === null) return `${total} played. There's no HowLongToBeat time for ${paceTargetName(p.target)} yet.`;
  const target = `${paceTargetName(p.target)} (${paceHours(p.targetMin)})`;
  const diff = p.totalMin - p.targetMin;
  if (p.state === "ended") {
    const word = ENDED_WORD[p.status];
    if (diff === 0) return `${word} at ${total}, right on ${target}.`;
    const side = diff > 0 ? "over" : p.status === "completed" || p.status === "mastered" ? "under" : "short of";
    return `${word} at ${total}, ${formatDuration(Math.abs(diff))} ${side} ${target}.`;
  }
  if (p.state === "on-hold") {
    if (diff > 0) return `On hold at ${total}, ${formatDuration(diff)} past ${target}.`;
    return `On hold at ${total} of ${target}, so there's no finish date.`;
  }
  if (p.state === "reached") return diff > 0 ? `You're ${formatDuration(diff)} past ${target}.` : `You've reached ${target}.`;
  if (p.state === "no-pace") {
    // Time it already had can be from before the start, which doesn't count towards a pace.
    const why = p.noPaceReason === "nothing-logged" && p.totalMin > 0 ? "nothing is logged since the run started" : NO_PACE[p.noPaceReason!];
    return `${formatDuration(p.leftMin)} left to ${target}. No finish date yet, as ${why}.`;
  }
  return `At ${formatDuration(Math.round(p.paceMinPerWeek!))} a week you'd finish around ${paceFinishDate(p.estFinish!, today)}.`;
}
