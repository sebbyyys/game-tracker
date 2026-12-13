/**
 * "Pick for tonight": a few suggestions from what you're playing and your owned backlog, each with plain reasons.
 * Pure and deterministic for a given seed, so "Show others" (a new seed) reshuffles near-equal options
 * while the clear favourites stay on top.
 */
import { formatDuration } from "../durations.ts";
import { tagKey } from "../tags.ts";
import type { Game, Settings, TrackerData } from "../types.ts";

import { lengthBucket, rankPicks } from "./backlog.ts";
import { playingRow } from "./playing.ts";

export type PickMode = "any" | "continue" | "new";

export interface PickOptions {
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
  const tagged = (g: Game) => wantTag === null || g.tags.some((t) => tagKey(t) === wantTag);
  const out: PickSuggestion[] = [];

  if (mode !== "new") {
    for (const pt of data.playthroughs) {
      const game = games.get(pt.gameId);
      if (!pt.active || !game || game.status !== "playing" || !tagged(game)) continue;
      const row = playingRow(pt, game, settings, today);
      const left = row.hoursLeftMin;
      const fits = minutes !== null && left !== null && left <= minutes;
      const reasons: string[] = [];
      let score = 55;
      if (fits) {
        score += 30;
        reasons.push(left === 0 ? "You've reached your target: wrap it up tonight" : `You could finish it tonight (${formatDuration(left)} left)`);
      } else if (left !== null) {
        if (minutes !== null && left <= minutes * 3) score += 12;
        reasons.push(`${formatDuration(left)} to go`);
      }
      if (row.progress !== null && row.progress >= 0.75 && !fits) {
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
      if (reasons.length === 0) reasons.push("In progress");
      out.push({ gameId: game.id, title: game.title, kind: "continue", reasons, minutesLeft: left, fitsTonight: fits, score });
    }
  }

  if (mode !== "continue") {
    const ranks = rankPicks(data.games.filter(tagged), settings);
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
      reasons.push(r.rank === 1 ? "Top of your pick list" : `Pick rank ${r.rank}`);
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
