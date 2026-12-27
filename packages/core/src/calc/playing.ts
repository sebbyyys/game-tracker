import { addDays, daysBetween } from "../dates.ts";
import { formatDuration } from "../durations.ts";
import { runTime } from "./runs.ts";
import type { StatSession } from "./run-stats.ts";
import type { Game, Playthrough, Settings, Target } from "../types.ts";

/** Now Playing table row for one active playthrough. All durations in minutes. */
export interface PlayingRow {
  playthroughId: number;
  gameId: number;
  title: string;
  platform: string | null;
  target: Target;
  startedOn: string | null;
  onHold: boolean;
  lastPlayedOn: string | null;
  currentArea: string | null;
  clockStartMin: number;
  /** This run's time: the game's clock (the larger of the logged time and Steam's total, see `playedSource`) minus `clockStartMin`. Drives progress and time left. */
  playedMin: number;
  /** The game's whole clock, earlier runs included ("Xh total"). */
  totalMin: number;
  /** Where `playedMin` comes from: Steam's play time, or the time logged on the playthrough. */
  playedSource: "steam" | "logged";
  /** The time logged on the playthrough itself (the editor's Played field). */
  loggedMin: number;
  targetMin: number | null;
  /** 0–1, capped at 1. */
  progress: number | null;
  /** Minutes still to play to reach the target (named after the sheet column). */
  hoursLeftMin: number | null;
  daysActive: number | null;
  daysSincePlayed: number | null;
  stale: boolean;
  /** Minutes a week since the run started. */
  paceMinPerWeek: number | null;
  estFinish: string | null;
}

/**
 * HLTB minutes for the playthrough's target ("Main" → main, "Main+Extra" → extra, "100%" → 100),
 * preferring the playthrough's own value and falling back to the game's.
 */
export function targetMinutes(pt: Playthrough, game: Game): number | null {
  switch (pt.target) {
    case "Main":
      return pt.hltbMainMin ?? game.hltbMainMin;
    case "Main+Extra":
      return pt.hltbExtraMin ?? game.hltbExtraMin;
    case "100%":
      return pt.hltb100Min ?? game.hltb100Min;
    default:
      return null;
  }
}

/** Pace is taken over at least this many days, so a first long evening doesn't read as a week's habit. */
const PACE_MIN_DAYS = 7;

/**
 * Minutes this run has had since its start day, which is what its pace is worked out from. Dated time counts from that
 * day on (never more than the run holds). A run with no dated time goes by its own logged time less the clock at the
 * start, unless it was last played before it started. Steam's total has no date, so it never counts by itself.
 */
function minutesSinceStart(pt: Playthrough, sessions: readonly StatSession[], runMin: number, today: string): number {
  const startedOn = pt.startedOn!;
  if (sessions.length) return Math.min(runMin, sessions.reduce((n, s) => (s.playedOn >= startedOn && s.playedOn <= today ? n + s.minutes : n), 0));
  if (pt.lastPlayedOn !== null && pt.lastPlayedOn < startedOn) return 0;
  return Math.max(0, pt.playedMin - pt.clockStartMin);
}

/**
 * Computes one Now Playing row:
 * - played (this run's time) = the larger of the logged time and Steam's total, minus the clock at the start; progress and time left use it
 *   (Steam's total only lifts a first run, or a run that started with a clock; see `runTime`)
 * - progress = played / target (≤ 1), null without a target > 0
 * - hoursLeftMin = max(0, target − played), null without a target
 * - daysActive = today − startedOn; daysSincePlayed = today − lastPlayedOn
 * - on-hold rows are never stale (and callers leave them out of time-left totals)
 * - stale when daysSincePlayed ≥ staleAfterDays, or, never played yet, when daysActive ≥ staleAfterDays
 * - paceMinPerWeek = time since the start day / max(daysActive, 7) × 7; null without a start date (or one still to come)
 *   and when nothing was played since then (see `minutesSinceStart`)
 * - estFinish = today + ceil(hoursLeft / pace × 7) days; today when nothing is left; null when pace or target unknown
 */
export function playingRow(pt: Playthrough, game: Game, settings: Settings, today: string, firstRun = true, sessions: readonly StatSession[] = []): PlayingRow {
  const time = runTime(pt, game.steamPlaytimeMin, firstRun);
  const useSteam = time.source === "steam";
  const playedMin = time.runMin;
  const targetMin = targetMinutes(pt, game);
  const progress = targetMin === null || targetMin <= 0 ? null : Math.min(1, Math.max(0, playedMin / targetMin));
  const hoursLeftMin = targetMin === null || game.ongoing ? null : Math.max(0, targetMin - playedMin);
  const daysActive = pt.startedOn === null ? null : daysBetween(pt.startedOn, today);
  const daysSincePlayed = pt.lastPlayedOn === null ? null : daysBetween(pt.lastPlayedOn, today);
  const idleDays = daysSincePlayed ?? daysActive;
  const stale = !pt.onHold && idleDays !== null && idleDays >= settings.staleAfterDays;

  const sinceStart = daysActive === null || daysActive < 0 ? 0 : minutesSinceStart(pt, sessions, playedMin, today);
  const paceMinPerWeek = sinceStart <= 0 ? null : (sinceStart / Math.max(daysActive!, PACE_MIN_DAYS)) * 7;

  let estFinish: string | null = null;
  if (hoursLeftMin === 0) estFinish = today;
  else if (hoursLeftMin !== null && paceMinPerWeek !== null) {
    estFinish = addDays(today, Math.ceil((hoursLeftMin / paceMinPerWeek) * 7));
  }

  return {
    playthroughId: pt.id,
    gameId: game.id,
    title: game.title,
    platform: game.platform,
    target: pt.target,
    startedOn: pt.startedOn,
    onHold: pt.onHold,
    lastPlayedOn: pt.lastPlayedOn,
    currentArea: pt.currentArea,
    clockStartMin: pt.clockStartMin,
    playedMin,
    totalMin: time.totalMin,
    playedSource: useSteam ? "steam" : "logged",
    loggedMin: pt.playedMin,
    targetMin,
    progress,
    hoursLeftMin,
    daysActive,
    daysSincePlayed,
    stale,
    paceMinPerWeek,
    estFinish,
  };
}

/** The playthrough field that holds the own-time override for a target (the PATCH body names). */
export const TARGET_OVERRIDE_FIELD = { Main: "hltbMain", "Main+Extra": "hltbExtra", "100%": "hltb100" } as const satisfies Record<Target, string>;

/**
 * Editing "time left" sets the playthrough's own target time to what is already played plus what is left,
 * so the left time reads back as entered. Null when the result would be a zero-length target.
 */
export function targetFromTimeLeft(playedMin: number, timeLeftMin: number): number | null {
  const target = Math.round(playedMin) + Math.round(timeLeftMin);
  return target > 0 ? target : null;
}

/** Counts and time left for a Now playing list. Games on hold are counted apart and never add to the time left. */
export function playingTotals(rows: readonly Pick<PlayingRow, "onHold" | "hoursLeftMin">[]): { active: number; onHold: number; leftMin: number } {
  let active = 0;
  let onHold = 0;
  let leftMin = 0;
  for (const r of rows) {
    if (r.onHold) onHold++;
    else {
      active++;
      leftMin += r.hoursLeftMin ?? 0;
    }
  }
  return { active, onHold, leftMin };
}

/** "3 games, 12h 05m left between them, 1 on hold". Without `showProgress` the time left is not mentioned. */
export function playingSummary(rows: readonly Pick<PlayingRow, "onHold" | "hoursLeftMin">[], showProgress = false): string {
  const t = playingTotals(rows);
  if (rows.length === 0) return "Nothing on the go.";
  const parts = [`${t.active} ${t.active === 1 ? "game" : "games"}`];
  if (showProgress && t.active > 0) parts[0] += `, ${formatDuration(t.leftMin)} left between them`;
  if (t.onHold > 0) parts.push(`${t.onHold} on hold`);
  return parts.join(", ");
}
