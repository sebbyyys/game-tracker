/** The random draw and reel layout for "Open a case". Pure apart from the default random source, so it is easy to test. */

export interface CaseGame {
  gameId: number;
  title: string;
  weight: number;
  bucket: string | null;
  owned: boolean;
  hltbMainMin: number | null;
}

export const REEL_LENGTH = 50;
export const WIN_INDEX = 42;

/** A uniform number in [0, 1) from the browser's crypto source. */
export function secureRandom(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0]! / 4294967296;
}

/** Index drawn with odds proportional to `weights` (each at least 1 in practice). */
export function weightedIndex(weights: readonly number[], rnd: () => number = secureRandom): number {
  let total = 0;
  for (const w of weights) total += Math.max(w, 0);
  if (total <= 0) return Math.min(Math.floor(rnd() * weights.length), weights.length - 1);
  let r = rnd() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= Math.max(weights[i]!, 0);
    if (r < 0) return i;
  }
  return weights.length - 1;
}

/**
 * The strip of cards the reel scrolls past: drawn by weight (repeats allowed), with the already-chosen winner at `winAt`.
 * The neighbours of the winner differ from it when the pool allows, so the stop never shows two identical cards side by side.
 */
export function buildReel(pool: readonly CaseGame[], winner: CaseGame, rnd: () => number = secureRandom, length = REEL_LENGTH, winAt = WIN_INDEX): CaseGame[] {
  const weights = pool.map((g) => g.weight);
  const reel: CaseGame[] = [];
  for (let i = 0; i < length; i++) {
    if (i === winAt) {
      reel.push(winner);
      continue;
    }
    let pick = pool[weightedIndex(weights, rnd)]!;
    const near = Math.abs(i - winAt) === 1;
    for (let tries = 0; near && pick.gameId === winner.gameId && pool.length > 1 && tries < 8; tries++) pick = pool[weightedIndex(weights, rnd)]!;
    reel.push(pick);
  }
  return reel;
}

/** "12%" for a share of the case; one decimal below 10%, "under 0.1%" for tiny odds. */
export function chanceText(weight: number, total: number): string {
  if (total <= 0) return "0%";
  const p = (weight / total) * 100;
  if (p >= 10) return `${Math.round(p)}%`;
  if (p < 0.1) return "under 0.1%";
  return `${p.toFixed(1).replace(/\.0$/, "")}%`;
}

/** Output of a CSS cubic-bezier(x1, y1, x2, y2) timing function at time progress `t` in [0, 1] (bisection on x). */
export function bezierAt(x1: number, y1: number, x2: number, y2: number, t: number): number {
  const at = (u: number, a: number, b: number) => 3 * (1 - u) * (1 - u) * u * a + 3 * (1 - u) * u * u * b + u * u * u;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid, x1, x2) < t) lo = mid;
    else hi = mid;
  }
  return at((lo + hi) / 2, y1, y2);
}
