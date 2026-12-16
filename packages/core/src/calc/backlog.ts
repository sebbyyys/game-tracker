import { yearOf } from "../dates.ts";
import type { Game, LengthBucket, PriorityKey, Settings } from "../types.ts";
import { UNSET_PRIORITY } from "../types.ts";

/** A backlog game's place in the "what to play next" list. */
export interface PickRank {
  gameId: number;
  score: number;
  /** Competition ranking: equal scores share a rank (1, 1, 3). */
  rank: number;
}

/** Everything the backlog table shows for one game. Durations in minutes. */
export interface BacklogRow {
  gameId: number;
  title: string;
  owned: boolean;
  /** backlog && !owned */
  wishlist: boolean;
  priority: PriorityKey;
  hltbMainMin: number | null;
  hltbExtraMin: number | null;
  hltb100Min: number | null;
  lengthBucket: string | null;
  pickScore: number | null;
  pickRank: number | null;
  completionistRatio: number | null;
  releaseAge: number | null;
}

/** Game is still unplayed (status "backlog"). */
export const isBacklog = (g: Game): boolean => g.status === "backlog";
/** Backlog game the user doesn't own yet. */
export const isWishlist = (g: Game): boolean => g.status === "backlog" && !g.owned;
/** Owned backlog game that can be finished: the only kind that gets a pick score. Ongoing games never finish, so they are left out. */
export const isPickEligible = (g: Game): boolean => g.status === "backlog" && g.owned && !g.ongoing;
/** A game you marked as never finishing; it stays out of totals, time to clear and picks. */
export const isOngoing = (g: Pick<Game, "ongoing">): boolean => g.ongoing === true;

/**
 * The bucket with the greatest `fromHours` ≤ main hours; null when main is null
 * (or shorter than every bucket's start).
 */
export function lengthBucket(hltbMainMin: number | null, settings: Settings): LengthBucket | null {
  if (hltbMainMin === null || !Number.isFinite(hltbMainMin)) return null;
  const hours = hltbMainMin / 60;
  let best: LengthBucket | null = null;
  for (const b of settings.lengthBuckets) {
    if (b.fromHours <= hours && (best === null || b.fromHours >= best.fromHours)) best = b;
  }
  return best;
}

/**
 * Owned backlog games only (else null):
 * priorityPoints[priority ?? "Unset"] + (length bucket's pickBonus, 0 when main is unknown).
 */
export function pickScore(game: Game, settings: Settings): number | null {
  if (!isPickEligible(game)) return null;
  const points = settings.priorityPoints[game.priority ?? UNSET_PRIORITY] ?? 0;
  return points + (lengthBucket(game.hltbMainMin, settings)?.pickBonus ?? 0);
}

/**
 * Ranks eligible games by score desc, then hltbMainMin asc (unknown last; 0 counts as unknown), then title, then id.
 * Equal scores share a rank (competition ranking 1, 1, 3) even though their order is still deterministic.
 * The Backlog table and the dashboard's Up next both list games in exactly this order.
 */
export function rankPicks(games: readonly Game[], settings: Settings): PickRank[] {
  const scored: { game: Game; score: number }[] = [];
  for (const game of games) {
    const score = pickScore(game, settings);
    if (score !== null) scored.push({ game, score });
  }
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      compareNullsLast(a.game.hltbMainMin || null, b.game.hltbMainMin || null) ||
      a.game.title.localeCompare(b.game.title) ||
      a.game.id - b.game.id,
  );
  const out: PickRank[] = [];
  scored.forEach(({ game, score }, i) => {
    const prev = out[i - 1];
    const rank = prev !== undefined && prev.score === score ? prev.rank : i + 1;
    out.push({ gameId: game.id, score, rank });
  });
  return out;
}

/** Ascending numeric compare with nulls after every number. */
export function compareNullsLast(a: number | null, b: number | null): number {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return a - b;
}

/** hltb100 / hltbMain; null when either is missing or main is 0. */
export function completionistRatio(game: Game): number | null {
  const { hltb100Min: full, hltbMainMin: main } = game;
  if (full === null || main === null || main === 0) return null;
  const r = full / main;
  return Number.isFinite(r) ? r : null;
}

/** yearOf(today) − releaseYear; null when the release year is unknown. */
export function releaseAge(game: Game, today: string): number | null {
  return game.releaseYear === null ? null : yearOf(today) - game.releaseYear;
}

/** Bundles every backlog-table value for one game. `ranks` is the output of rankPicks (array or map by gameId). */
export function backlogRow(
  game: Game,
  settings: Settings,
  today: string,
  ranks: readonly PickRank[] | ReadonlyMap<number, PickRank>,
): BacklogRow {
  const pick = isRankMap(ranks) ? ranks.get(game.id) : ranks.find((r) => r.gameId === game.id);
  return {
    gameId: game.id,
    title: game.title,
    owned: game.owned,
    wishlist: isWishlist(game),
    priority: game.priority ?? UNSET_PRIORITY,
    hltbMainMin: game.hltbMainMin,
    hltbExtraMin: game.hltbExtraMin,
    hltb100Min: game.hltb100Min,
    lengthBucket: lengthBucket(game.hltbMainMin, settings)?.label ?? null,
    pickScore: pickScore(game, settings),
    pickRank: pick?.rank ?? null,
    completionistRatio: completionistRatio(game),
    releaseAge: releaseAge(game, today),
  };
}

function isRankMap(r: readonly PickRank[] | ReadonlyMap<number, PickRank>): r is ReadonlyMap<number, PickRank> {
  return !Array.isArray(r);
}
