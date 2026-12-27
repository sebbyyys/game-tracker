/**
 * "What next": a second ranking of the backlog that looks beyond the pick score. It weighs priority, how short the game is
 * against the hours you play a week, how long it has been waiting, whether you own it and (for wishlist games) its price.
 * Pure: the same games, settings and day always give the same list.
 */
import { daysBetween } from "../dates.ts";
import { formatDuration } from "../durations.ts";
import type { Game, Settings, WhatNextWeights } from "../types.ts";
import { UNSET_PRIORITY } from "../types.ts";

export const DEFAULT_WHAT_NEXT: WhatNextWeights = { priority: 1, length: 1, waiting: 0.5, owned: 1, price: 0.5 };

/** The bits of a game the ranking reads. */
export type WhatNextGame = Pick<Game, "id" | "title" | "owned" | "ongoing" | "priority" | "hltbMainMin" | "addedOn" | "playedBefore">;

/** What a store charges now; only wishlist (unowned) games have one. */
export interface WhatNextPrice {
  cutPct: number | null;
  currentMinor: number | null;
}

export interface WhatNextEntry {
  gameId: number;
  /** 0 to 100. */
  score: number;
  /** Up to three, strongest first ("Short: 8h", "High priority", "Waiting 2 years"). */
  reasons: string[];
  /** Competition rank (1, 1, 3). */
  rank: number;
}

const PRIORITY_SCORE = { High: 100, Medium: 65, Low: 30, [UNSET_PRIORITY]: 45 } as const;
/** What a game costs before it counts as a cheap pick, in minor units (pence). */
const CHEAP_MINOR = 1000;
const PLAYED_BEFORE_PENALTY = 5;

function waitingText(days: number): string {
  if (days >= 730) return `Waiting ${Math.floor(days / 365)} years`;
  if (days >= 365) return "Waiting a year";
  return `Waiting ${Math.max(1, Math.floor(days / 30))} months`;
}

/** Score one game. null for games that never finish (ongoing); they have no "next". */
export function whatNextScore(
  game: WhatNextGame,
  settings: Pick<Settings, "hoursPerWeek"> & { backlog?: Pick<NonNullable<Settings["backlog"]>, "whatNext"> },
  today: string,
  price?: WhatNextPrice | null,
): { score: number; reasons: string[] } | null {
  if (game.ongoing) return null;
  const w = { ...DEFAULT_WHAT_NEXT, ...settings.backlog?.whatNext };
  const parts: { weight: number; value: number; reason: string | null }[] = [];

  const pri = game.priority ?? UNSET_PRIORITY;
  const priValue = PRIORITY_SCORE[pri];
  parts.push({ weight: w.priority, value: priValue, reason: pri === "High" || pri === "Medium" ? `${pri} priority` : null });

  // Length: a game you could finish in a week of play scores 100, then it falls away as it gets longer. Unknown length is middling.
  const main = game.hltbMainMin ? game.hltbMainMin / 60 : null;
  const weeks = main === null ? null : main / Math.max(settings.hoursPerWeek, 1);
  const lengthValue = weeks === null ? 40 : weeks <= 1 ? 100 : 100 / (1 + (weeks - 1) * 0.5);
  parts.push({ weight: w.length, value: lengthValue, reason: main !== null && lengthValue >= 60 ? `Short: ${formatDuration(game.hltbMainMin).replace(/ 00m$/, "")}` : null });

  const days = game.addedOn ? Math.max(0, daysBetween(game.addedOn, today)) : 0;
  parts.push({ weight: w.waiting, value: Math.min(100, (days / 730) * 100), reason: days >= 180 ? waitingText(days) : null });

  parts.push({ weight: w.owned, value: game.owned ? 100 : 0, reason: game.owned ? "Owned" : null });

  let priceValue = 0;
  let priceReason: string | null = null;
  if (!game.owned && price) {
    if (price.cutPct !== null && price.cutPct > 0) {
      priceValue = Math.min(100, price.cutPct * 1.5);
      priceReason = `On sale: ${Math.round(price.cutPct)}% off`;
    } else if (price.currentMinor !== null && price.currentMinor <= CHEAP_MINOR) {
      priceValue = 35;
      priceReason = "Cheap right now";
    }
  }
  parts.push({ weight: w.price, value: priceValue, reason: priceReason });

  const totalWeight = parts.reduce((a, p) => a + p.weight, 0);
  const raw = totalWeight > 0 ? parts.reduce((a, p) => a + p.weight * p.value, 0) / totalWeight : 0;
  const score = Math.max(0, Math.round(raw - (game.playedBefore ? PLAYED_BEFORE_PENALTY : 0)));
  // "Owned" is true of most of the list, so it only fills a spare slot after the reasons that tell games apart.
  const strength = (p: (typeof parts)[number]) => (p.reason === "Owned" ? -1 : p.weight * p.value);
  const reasons = parts
    .filter((p) => p.reason !== null && p.weight > 0)
    .sort((a, b) => strength(b) - strength(a))
    .slice(0, 3)
    .map((p) => p.reason!);
  return { score, reasons };
}

/** The order of the list: best score first, ties by title, then id. */
function byNext(a: { score: number; title: string; id: number }, b: { score: number; title: string; id: number }): number {
  return b.score - a.score || a.title.localeCompare(b.title) || a.id - b.id;
}

/** Rank backlog games best first. `prices` is keyed by game id. Ties share a rank and break by title, then id. */
export function rankWhatNext(
  games: readonly WhatNextGame[],
  settings: Parameters<typeof whatNextScore>[1],
  today: string,
  prices?: ReadonlyMap<number, WhatNextPrice>,
): WhatNextEntry[] {
  const scored: { game: WhatNextGame; score: number; reasons: string[] }[] = [];
  for (const game of games) {
    const r = whatNextScore(game, settings, today, prices?.get(game.id));
    if (r) scored.push({ game, ...r });
  }
  scored.sort((a, b) => byNext({ score: a.score, title: a.game.title, id: a.game.id }, { score: b.score, title: b.game.title, id: b.game.id }));
  const out: WhatNextEntry[] = [];
  scored.forEach(({ game, score, reasons }, i) => {
    const prev = out[i - 1];
    out.push({ gameId: game.id, score, reasons, rank: prev !== undefined && prev.score === score ? prev.rank : i + 1 });
  });
  return out;
}

/** The Backlog page's Up next order: best "What next" score first, ties kept in the order given (pick rank); unscored games left out. */
export function upNextOrder<T>(rows: readonly T[], score: (row: T) => number | null): T[] {
  return rows.filter((r) => score(r) != null).sort((a, b) => score(b)! - score(a)!);
}

export interface NextEntry extends WhatNextEntry {
  /** Place in the list: 1, 2, 3, with no ties. */
  place: number;
}

/**
 * The one "Next" order the whole app uses (Backlog, Up next on the dashboard, the looks' own lists): best "What next" score
 * first, every game with its own place. Ongoing games never finish, so they are not in it; lists show them last.
 */
export function nextOrder(...args: Parameters<typeof rankWhatNext>): NextEntry[] {
  return rankWhatNext(...args).map((e, i) => ({ ...e, place: i + 1 }));
}

/**
 * `nextOrder` for rows that already carry their score (the server's, which knows store prices): each scored game's place,
 * 1 first. Games without a score (ongoing) are left out.
 */
export function nextPlaces(rows: readonly { id: number; title: string; score: number | null }[]): Map<number, number> {
  const scored = rows.filter((r): r is { id: number; title: string; score: number } => r.score !== null);
  return new Map(scored.sort(byNext).map((r, i) => [r.id, i + 1]));
}

/**
 * Why a game is where it is, for one line under its title: "High priority, short, waiting a year". The length and "Owned" are
 * left to their own columns. `priority: false` leaves the priority out, where it is shown as a button of its own.
 */
export function nextReason(e: Pick<WhatNextEntry, "reasons">, opts: { priority?: boolean } = {}): string {
  const words = e.reasons
    .filter((r) => r !== "Owned" && (opts.priority !== false || !/ priority$/.test(r)))
    .map((r) => (r.startsWith("Short: ") ? "Short" : r))
    // Priority leads, whatever weighed most.
    .sort((a, b) => Number(/ priority$/.test(b)) - Number(/ priority$/.test(a)));
  return words.map((w, i) => (i === 0 ? w : w.charAt(0).toLowerCase() + w.slice(1))).join(", ");
}
