import { daysBetween, yearOf } from "../dates.ts";
import { completionNames } from "../names.ts";
import type { Achievement, Completion, Game, Playthrough, Recommend, Settings } from "../types.ts";
import { achievementsLabel, achievementTotals } from "./achievements.ts";

export type PaceFlag = "slow" | "fast";

/** Completed table row for one completion. Durations in minutes. */
export interface CompletedRow {
  completionId: number;
  gameId: number;
  title: string;
  platform: string | null;
  startedOn: string | null;
  completedOn: string;
  /** Days from start to finish, both days counted; null without a start date. */
  daysToFinish: number | null;
  year: number;
  playedMin: number | null;
  /** The time when the story was finished; null when it wasn't noted. */
  storyMin: number | null;
  hltbMainUsed: number | null;
  /** Story time (else time played) / HLTB main (1.0 = exactly HLTB). */
  paceVsHltb: number | null;
  paceFlag: PaceFlag | null;
  score: number | null;
  ratingLabel: string | null;
  stars: number | null;
  daysAgo: number;
  hundredPercent: boolean | null;
  recommend: Recommend | null;
  achievementsLabel: string;
  /** Who you played it with. */
  playedWith: string[];
}

/** played / hltbMain; null when either is missing or main is 0. */
export function paceVsHltb(playedMin: number | null, hltbMainMin: number | null): number | null {
  if (playedMin === null || hltbMainMin === null || hltbMainMin === 0) return null;
  const r = playedMin / hltbMainMin;
  return Number.isFinite(r) ? r : null;
}

/** "slow" above 1.25, "fast" below 0.90, otherwise null. */
export function paceFlag(ratio: number | null): PaceFlag | null {
  if (ratio === null) return null;
  if (ratio > 1.25) return "slow";
  if (ratio < 0.9) return "fast";
  return null;
}

/** Label of the score band with the greatest fromScore ≤ score; null for no score (or below every band). */
export function ratingLabel(score: number | null, settings: Settings): string | null {
  if (score === null) return null;
  let best: { label: string; fromScore: number } | null = null;
  for (const b of settings.scoreBands) {
    if (b.fromScore <= score && (best === null || b.fromScore >= best.fromScore)) best = b;
  }
  return best?.label ?? null;
}

/** Math.round(score / 2), clamped to 0–5; null for no score. 9 → 5, 7 → 4, 1 → 1. */
export function stars(score: number | null): number | null {
  if (score === null || !Number.isFinite(score)) return null;
  return Math.min(5, Math.max(0, Math.round(score / 2)));
}

/**
 * Computes one Completed row. hltbMainUsed = completion override ?? game main;
 * achievementsLabel counts the given achievements that belong to this game.
 */
export function completedRow(
  completion: Completion,
  game: Game,
  settings: Settings,
  today: string,
  achievements: readonly Achievement[] = [],
  playthroughs: readonly Playthrough[] = [],
): CompletedRow {
  const hltbMainUsed = completion.hltbMainMin ?? game.hltbMainMin;
  // The main length is the story's, so the story time is what stands against it.
  const pace = paceVsHltb(completion.storyMin ?? completion.playedMin, hltbMainUsed);
  const own = achievementTotals(achievements.filter((a) => a.gameId === game.id));
  return {
    completionId: completion.id,
    gameId: game.id,
    title: game.title,
    platform: game.platform,
    startedOn: completion.startedOn,
    completedOn: completion.completedOn,
    daysToFinish: completion.startedOn === null ? null : Math.max(1, daysBetween(completion.startedOn, completion.completedOn) + 1),
    year: yearOf(completion.completedOn),
    playedMin: completion.playedMin,
    storyMin: completion.storyMin ?? null,
    hltbMainUsed,
    paceVsHltb: pace,
    paceFlag: paceFlag(pace),
    score: completion.score,
    ratingLabel: ratingLabel(completion.score, settings),
    stars: stars(completion.score),
    daysAgo: daysBetween(completion.completedOn, today),
    hundredPercent: completion.hundredPercent,
    recommend: completion.recommend,
    achievementsLabel: achievementsLabel(own),
    playedWith: completionNames(completion, playthroughs),
  };
}
