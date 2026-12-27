/**
 * "Pick for tonight": a few suggestions from what you're playing and your owned backlog, each with plain reasons.
 * Pure and deterministic for a given seed, so "Show others" (a new seed) reshuffles near-equal options
 * while the clear favourites stay on top.
 */
import { formatDuration } from "../durations.ts";
import { tagKey } from "../tags.ts";
import type { Game, Settings, TrackerData } from "../types.ts";

import { isBacklog, isPickEligible, lengthBucket } from "./backlog.ts";
import { playingRow } from "./playing.ts";
import { runLengthText, showsProgress } from "./progress.ts";
import { isFirstRun } from "./runs.ts";
import { nextOrder } from "./what-next.ts";

export type PickMode = "any" | "continue" | "new";

/** Runs well on Linux: ProtonDB platinum or gold, or Steam Deck verified or playable. Games with no data do not count. */
export const runsWellOnLinux = (g: Pick<Game, "protondbTier" | "deckStatus">): boolean =>
  g.protondbTier === "platinum" || g.protondbTier === "gold" || g.deckStatus === "verified" || g.deckStatus === "playable";

export interface PickOptions {
  /** Only games that run well on Linux (see runsWellOnLinux); games with no compatibility data are left out. */
  linux?: boolean;
  /** Time you have tonight, in minutes. Favours games you could finish (or nearly) in it. */
  minutes?: number | null;
  /** continue: only games you're playing; new: only the owned backlog. Default any. */
  mode?: PickMode;
  /** Only games with this tag. */
  tag?: string | null;
  /** 0 = the straight ranking; any other number reshuffles near-equal options. */
  seed?: number;
  /** How many suggestions (default 3). */
  count?: number;
}

export interface PickSuggestion {
  gameId: number;
  title: string;
  kind: "continue" | "new";
  /** Most important first. */
  reasons: string[];
  /** Left to play: remaining time for a game in progress, HLTB main for a new one. */
  minutesLeft: number | null;
  /** Finishable in the time given (false when no time was given). */
  fitsTonight: boolean;
  score: number;
}

/** Small deterministic PRNG (mulberry32) → [0, 1). */
function noise(seed: number, id: number): number {
  let t = (seed * 2654435761 + id * 40503) >>> 0;
  t = (t + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const NOISE = 18;

export function pickForTonight(data: TrackerData, settings: Settings, today: string, opts: PickOptions = {}): PickSuggestion[] {
  const mode = opts.mode ?? "any";
  const minutes = opts.minutes != null && opts.minutes > 0 ? opts.minutes : null;
  const wantTag = opts.tag?.trim() ? tagKey(opts.tag) : null;
  const games = new Map(data.games.map((g) => [g.id, g]));
  const tagged = (g: Game) => (wantTag === null || g.tags.some((t) => tagKey(t) === wantTag)) && (!opts.linux || runsWellOnLinux(g));
  const out: PickSuggestion[] = [];
  const progress = showsProgress(settings);

  if (mode !== "new") {
    for (const pt of data.playthroughs) {
      const game = games.get(pt.gameId);
      if (!pt.active || pt.onHold || !game || game.status !== "playing" || !tagged(game)) continue;
      const row = playingRow(pt, game, settings, today, isFirstRun(pt, data.playthroughs, data.completions));
      const left = row.hoursLeftMin;
      // With progress off, a game in progress is never measured against its length.
      const fits = progress && minutes !== null && left !== null && left <= minutes;
      const reasons: string[] = [];
      let score = 55;
      if (fits) {
        score += 30;
        reasons.push(left === 0 ? "You've reached your target: wrap it up tonight" : `You could finish it tonight (${formatDuration(left)} left)`);
      } else if (progress && left !== null) {
        if (minutes !== null && left <= minutes * 3) score += 12;
        reasons.push(`${formatDuration(left)} to go`);
      }
      if (progress && row.progress !== null && row.progress >= 0.75 && !fits) {
        score += 8;
        reasons.push(`${Math.round(row.progress * 100)}% done`);
      }
      if (row.stale) {
        score += 6;
        const idle = row.daysSincePlayed ?? row.daysActive;
        reasons.push(idle === null ? "Not played in a while" : `Not played for ${idle} days`);
      } else if (row.daysSincePlayed !== null && row.daysSincePlayed <= 3) {
        score += 10;
        reasons.push(row.daysSincePlayed === 0 ? "You played it today" : `Played ${row.daysSincePlayed === 1 ? "yesterday" : `${row.daysSincePlayed} days ago`}`);
      }
      if (!progress) {
        if (row.playedMin > 0) reasons.push(`${formatDuration(row.playedMin)} played`);
        const length = runLengthText(pt, game);
        if (length) reasons.push(length);
      }
      if (reasons.length === 0) reasons.push("In progress");
      out.push({ gameId: game.id, title: game.title, kind: "continue", reasons, minutesLeft: left, fitsTonight: fits, score });
    }
  }

  if (mode !== "continue") {
    // Places are the whole list's, so "Number 3" is the same game here and on the Backlog page, filtered or not.
    const ranks = nextOrder(data.games.filter(isPickEligible), settings, today).filter((r) => tagged(games.get(r.gameId)!));
    const scores = ranks.map((r) => r.score);
    const lo = Math.min(...scores);
    const hi = Math.max(...scores);
    for (const r of ranks) {
      const game = games.get(r.gameId)!;
      const main = game.hltbMainMin;
      const fits = minutes !== null && main !== null && main <= minutes;
      const reasons: string[] = [];
      let score = 45 * (hi === lo ? 1 : (r.score - lo) / (hi - lo));
      if (fits) {
        score += 25;
        reasons.push(`Short enough to finish tonight (${formatDuration(main)})`);
      } else if (minutes !== null && main !== null && main > minutes * 15) {
        score -= 10; // a 60-hour epic isn't tonight's best start when you have an hour
      }
      reasons.push(r.place === 1 ? "Top of your Next list" : `Number ${r.place} in your Next list`);
      if (game.priority === "High") reasons.push("High priority");
      const bucket = lengthBucket(main, settings);
      if (!fits && bucket) reasons.push(bucket.label);
      out.push({ gameId: game.id, title: game.title, kind: "new", reasons, minutesLeft: main, fitsTonight: fits, score });
    }
  }

  const seed = Math.trunc(opts.seed ?? 0);
  const keyed = out.map((s) => ({ s, k: s.score + (seed === 0 ? 0 : NOISE * noise(seed, s.gameId)) }));
  keyed.sort((a, b) => b.k - a.k || a.s.title.localeCompare(b.s.title));
  return keyed.slice(0, Math.max(1, opts.count ?? 3)).map((x) => x.s);
}

export interface CasePoolOptions {
  /** Time you have tonight, in minutes. When set, only games with a known main-story length that fits stay in. */
  minutes?: number | null;
  /** Only games with this tag. */
  tag?: string | null;
  /** Also include unowned backlog games (the wishlist). */
  includeWishlist?: boolean;
  /** Only games that run well on Linux (see runsWellOnLinux). */
  linux?: boolean;
}

export interface CaseEntry {
  gameId: number;
  title: string;
  /** Odds weight: the pick score, never below 1, so every game in the case can come up but higher scores more often. */
  weight: number;
  /** Length bucket label (e.g. "Short (under 10h)"), null when the length is unknown. */
  bucket: string | null;
  owned: boolean;
  hltbMainMin: number | null;
}

/** The pick score as if the game were owned (what `pickScore` gives owned backlog games), so a wishlist game can sit in the case. */
export function casePickScore(game: Game, settings: Settings): number {
  const points = settings.priorityPoints[game.priority ?? "Unset"] ?? 0;
  return points + (lengthBucket(game.hltbMainMin, settings)?.pickBonus ?? 0);
}

/**
 * The games a "case" can open to: owned backlog games (plus the wishlist when asked), narrowed by the time and tag filters.
 * Sorted by weight (highest first), then title. Pure; the random draw itself happens in the browser.
 */
export function casePool(data: TrackerData, settings: Settings, _today: string, opts: CasePoolOptions = {}): CaseEntry[] {
  const minutes = opts.minutes != null && opts.minutes > 0 ? opts.minutes : null;
  const wantTag = opts.tag?.trim() ? tagKey(opts.tag) : null;
  const out: CaseEntry[] = [];
  for (const g of data.games) {
    if (!isBacklog(g) || g.ongoing || (!g.owned && !opts.includeWishlist)) continue;
    if (wantTag !== null && !g.tags.some((t) => tagKey(t) === wantTag)) continue;
    if (opts.linux && !runsWellOnLinux(g)) continue;
    if (minutes !== null && (g.hltbMainMin === null || g.hltbMainMin > minutes)) continue;
    out.push({
      gameId: g.id,
      title: g.title,
      weight: Math.max(casePickScore(g, settings), 1),
      bucket: lengthBucket(g.hltbMainMin, settings)?.label ?? null,
      owned: g.owned,
      hltbMainMin: g.hltbMainMin,
    });
  }
  return out.sort((a, b) => b.weight - a.weight || a.title.localeCompare(b.title));
}
