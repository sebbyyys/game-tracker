import { addDays, daysBetween } from "../dates.ts";
import type { Game, Playthrough, Settings, Target } from "../types.ts";

/** Now Playing table row for one active playthrough. All durations in minutes. */
export interface PlayingRow {
  playthroughId: number;
  gameId: number;
  title: string;
  platform: string | null;
  target: Target;
  startedOn: string | null;
  lastPlayedOn: string | null;
  currentArea: string | null;
  clockStartMin: number;
  playedMin: number;
  targetMin: number | null;
  /** 0–1, capped at 1. */
  progress: number | null;
  /** Minutes still to play to reach the target (named after the sheet column). */
  hoursLeftMin: number | null;
  daysActive: number | null;
  daysSincePlayed: number | null;
  stale: boolean;
  /** Minutes played per week since tracking started. */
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

/**
 * Computes one Now Playing row:
 * - progress = played / target (≤ 1), null without a target > 0
 * - hoursLeftMin = max(0, target − played), null without a target
 * - daysActive = today − startedOn; daysSincePlayed = today − lastPlayedOn
 * - stale when daysSincePlayed ≥ staleAfterDays, or, never played yet, when daysActive ≥ staleAfterDays
 * - paceMinPerWeek = (played − clockStart) / daysActive × 7; null when daysActive ≤ 0 or nothing played since start
 * - estFinish = today + ceil(hoursLeft / pace × 7) days; today when nothing is left; null when pace or target unknown
 */
export function playingRow(pt: Playthrough, game: Game, settings: Settings, today: string): PlayingRow {
  const targetMin = targetMinutes(pt, game);
  const progress = targetMin === null || targetMin <= 0 ? null : Math.min(1, Math.max(0, pt.playedMin / targetMin));
  const hoursLeftMin = targetMin === null ? null : Math.max(0, targetMin - pt.playedMin);
  const daysActive = pt.startedOn === null ? null : daysBetween(pt.startedOn, today);
  const daysSincePlayed = pt.lastPlayedOn === null ? null : daysBetween(pt.lastPlayedOn, today);
  const idleDays = daysSincePlayed ?? daysActive;
  const stale = idleDays !== null && idleDays >= settings.staleAfterDays;

  const trackedMin = pt.playedMin - pt.clockStartMin;
  const paceMinPerWeek = daysActive === null || daysActive <= 0 || trackedMin <= 0 ? null : (trackedMin / daysActive) * 7;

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
    lastPlayedOn: pt.lastPlayedOn,
    currentArea: pt.currentArea,
    clockStartMin: pt.clockStartMin,
    playedMin: pt.playedMin,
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
