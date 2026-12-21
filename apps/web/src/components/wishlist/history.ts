/** Pure helpers for the price history graph and the shown-store columns. Unit tested. */
import { lowestEver } from "./deal.ts";
import { formatMinor } from "./price.ts";
import type { PriceHistoryData, StoreOffer, WishlistPrice } from "./queries.ts";

export const KEYSHOPS_STORE = "GG.deals key shops";
export const MAX_SHOWN = 3;

export const sameStore = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export type HistorySeries = PriceHistoryData["series"][number];
export interface Plotted {
  series: HistorySeries;
  /** 0-2: the colour slot. It follows the store's place in "shown stores", so filtering never repaints the others. */
  slot: number;
}

/** A store's offer on a wishlist row, matched without regard to case. */
export const findOffer = (offers: StoreOffer[], store: string): StoreOffer | undefined => offers.find((o) => sameStore(o.store, store));

/**
 * Which series to draw: the shown stores that have history (in the order chosen), or, when none are chosen, the one for the
 * best-price store (else the series with the lowest latest price).
 */
export function chooseSeries(series: HistorySeries[], shown: string[], bestStore: string | null): Plotted[] {
  if (shown.length > 0) {
    const out: Plotted[] = [];
    shown.slice(0, MAX_SHOWN).forEach((name, slot) => {
      const s = series.find((x) => sameStore(x.store, name) && x.points.length > 0);
      if (s) out.push({ series: s, slot });
    });
    return out;
  }
  const withData = series.filter((s) => s.points.length > 0);
  const best = (bestStore && withData.find((s) => sameStore(s.store, bestStore))) || [...withData].sort((a, b) => last(a) - last(b))[0];
  return best ? [{ series: best, slot: 0 }] : [];
}
const last = (s: HistorySeries) => s.points[s.points.length - 1]?.priceMinor ?? Infinity;

/** The price a store had at time t (ms): the last point at or before it, null before its first point. */
export function valueAt(s: HistorySeries, t: number): number | null {
  let v: number | null = null;
  for (const p of s.points) {
    if (Date.parse(p.at) <= t) v = p.priceMinor;
    else break;
  }
  return v;
}

/** Every distinct moment any plotted series changed or was checked, oldest first. */
export function changeTimes(plotted: Plotted[]): number[] {
  const set = new Set<number>();
  for (const { series } of plotted) for (const p of series.points) set.add(Date.parse(p.at));
  return [...set].sort((a, b) => a - b);
}

/** A round upper bound and gridlines for prices in minor units: steps of 1, 2, 2.5 or 5 times a power of ten (in major units). */
export function niceScale(maxMinor: number, want = 4): { max: number; ticks: number[] } {
  const top = Math.max(maxMinor, 100) / 100;
  const raw = top / want;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].map((m) => m * pow).find((c) => c >= raw) ?? 10 * pow) * 100;
  const n = Math.ceil(maxMinor / step) || 1;
  return { max: n * step, ticks: Array.from({ length: n + 1 }, (_, i) => i * step) };
}

/** Step path through points: each price holds until the next change, and the last holds to `endX`. Coordinates are already scaled. */
export function stepPath(pts: { x: number; y: number }[], endX: number): string {
  if (pts.length === 0) return "";
  let d = `M${r(pts[0]!.x)} ${r(pts[0]!.y)}`;
  for (let i = 1; i < pts.length; i++) d += `H${r(pts[i]!.x)}V${r(pts[i]!.y)}`;
  if (endX > pts[pts.length - 1]!.x) d += `H${r(endX)}`;
  return d;
}
const r = (n: number) => Math.round(n * 10) / 10;

/** Month starts between two times, thinned to at most `max` (always at least the two ends are left to the caller). */
export function monthTicks(from: number, to: number, max = 5): number[] {
  const out: number[] = [];
  const d = new Date(from);
  let y = d.getFullYear();
  let m = d.getMonth() + 1;
  for (;;) {
    const t = new Date(y, m, 1).getTime();
    if (t >= to) break;
    out.push(t);
    if (++m > 11) {
      m = 0;
      y++;
    }
  }
  const every = Math.ceil(out.length / max) || 1;
  return out.filter((_, i) => i % every === 0);
}

/** A horizontal line on the graph with its own words. */
export interface Mark {
  kind: "low" | "target";
  priceMinor: number;
  label: string;
}

/** The lowest price ever and your target, when known. None when the graph is in another currency than the price. */
export function priceMarks(item: { price: Pick<WishlistPrice, "currency" | "currentMinor" | "lowestMinor">; priceTargetMinor?: number | null }, currency: string): Mark[] {
  if (item.price.currency !== currency) return [];
  const out: Mark[] = [];
  const low = lowestEver(item.price);
  if (low != null) out.push({ kind: "low", priceMinor: low, label: `Lowest ever ${formatMinor(low, currency)}` });
  const target = item.priceTargetMinor;
  if (target != null) out.push({ kind: "target", priceMinor: target, label: `Your target ${formatMinor(target, currency)}` });
  return out;
}

const LABEL_H = 14;
/**
 * Text baselines for the labels of (at most two) marks, given each line's y: just above its line, or, when the two would
 * overlap, one above the upper line and one below the lower (both above when there's no room under it).
 */
export function labelBaselines(ys: number[], bottom: number): number[] {
  const out = ys.map((y) => y - 5);
  if (ys.length === 2 && Math.abs(out[0]! - out[1]!) < LABEL_H) {
    const lower = ys[0]! >= ys[1]! ? 0 : 1; // the line further down the screen
    const upper = 1 - lower;
    const below = ys[lower]! + LABEL_H;
    if (below <= bottom) out[lower] = below;
    else out[upper] = out[lower]! - LABEL_H;
  }
  return out;
}
