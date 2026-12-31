import { isRare } from "@gt/core";
import type { Achievement } from "../../lib/types.ts";

/** Pure helpers for the Timeline: the days, the month and year marks between them, quiet stretches and finished games. */

/** More than this many of one game on one day fold away. */
export const FOLD_OVER = 4;
/** A stretch of this many whole months with nothing unlocked is written on the line. */
export const QUIET_MONTHS = 2;

export interface TlBlock {
  gameId: number;
  /** Rarest first. */
  items: Achievement[];
  /** Set on the day a game's last achievement was unlocked: how many it has. */
  allDone: number | null;
}

export type TlEntry =
  | { kind: "year"; key: string; year: string }
  | { kind: "gap"; key: string; months: number }
  | { kind: "month"; key: string; month: string }
  | { kind: "day"; key: string; date: string; rare: boolean; blocks: TlBlock[] }
  | { kind: "nodate"; key: string }
  | { kind: "undated"; key: string; block: TlBlock };

/** Whole months from one day to a later one: 10 January to 9 March is 1, to 10 March is 2. */
export function monthsBetween(older: string, newer: string): number {
  const [y1 = 0, m1 = 0, d1 = 0] = older.split("-").map(Number);
  const [y2 = 0, m2 = 0, d2 = 0] = newer.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
}

/** "Nothing unlocked for 3 months", "for 1 year and 2 months": true whichever way the line is read. */
export function quietText(months: number): string {
  const y = Math.floor(months / 12);
  const m = months % 12;
  const part = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return `Nothing unlocked for ${[y ? part(y, "year") : "", m ? part(m, "month") : ""].filter(Boolean).join(" and ")}`;
}

export interface Milestone {
  date: string;
  total: number;
}

/** Games with every achievement unlocked and dated, in a list known to be whole: the day the last one fell. */
export function milestones(all: readonly Achievement[], notLoaded: (gameId: number) => boolean): Map<number, Milestone> {
  const by = new Map<number, Milestone | null>();
  for (const a of all) {
    const m = by.get(a.gameId);
    if (m === null) continue;
    if (a.status !== "Unlocked" || !a.unlockedOn) by.set(a.gameId, null);
    else by.set(a.gameId, { date: m && m.date > a.unlockedOn ? m.date : a.unlockedOn, total: (m?.total ?? 0) + 1 });
  }
  return new Map([...by].filter((e): e is [number, Milestone] => e[1] !== null && !notLoaded(e[0])));
}

const rarestFirst = (a: Achievement, b: Achievement) => (a.rarityPct ?? 101) - (b.rarityPct ?? 101) || a.name.localeCompare(b.name) || a.id - b.id;

function blocksOf(rows: readonly Achievement[], date: string | null, done: ReadonlyMap<number, Milestone>, titleOf: (id: number) => string): TlBlock[] {
  const by = new Map<number, Achievement[]>();
  for (const a of rows) (by.get(a.gameId) ?? by.set(a.gameId, []).get(a.gameId)!).push(a);
  return [...by]
    .sort(([a], [b]) => titleOf(a).localeCompare(titleOf(b)) || a - b)
    .map(([gameId, items]) => ({ gameId, items: items.sort(rarestFirst), allDone: date && done.get(gameId)?.date === date ? done.get(gameId)!.total : null }));
}

/** The line from top to bottom, newest first. Locked ones are left out; unlocked ones without a date end it. */
export function timelineEntries(items: readonly Achievement[], done: ReadonlyMap<number, Milestone>, titleOf: (id: number) => string): TlEntry[] {
  const days = new Map<string, Achievement[]>();
  for (const a of items) {
    if (a.status !== "Unlocked") continue;
    const k = a.unlockedOn ?? "";
    (days.get(k) ?? days.set(k, []).get(k)!).push(a);
  }
  const out: TlEntry[] = [];
  let last: string | null = null;
  for (const date of [...days.keys()].filter(Boolean).sort().reverse()) {
    const quiet: number = last ? monthsBetween(date, last) : 0;
    if (quiet >= QUIET_MONTHS) out.push({ kind: "gap", key: `g${date}`, months: quiet });
    if (date.slice(0, 4) !== last?.slice(0, 4)) out.push({ kind: "year", key: `y${date.slice(0, 4)}`, year: date.slice(0, 4) });
    if (date.slice(0, 7) !== last?.slice(0, 7)) out.push({ kind: "month", key: `m${date.slice(0, 7)}`, month: date.slice(0, 7) });
    const rows = days.get(date)!;
    out.push({ kind: "day", key: date, date, rare: rows.some(isRare), blocks: blocksOf(rows, date, done, titleOf) });
    last = date;
  }
  const undated = days.get("");
  if (undated) {
    out.push({ kind: "nodate", key: "nodate" });
    for (const block of blocksOf(undated, null, done, titleOf)) out.push({ kind: "undated", key: `u${block.gameId}`, block });
  }
  return out;
}

/** The rows an entry puts on screen while folded (a block counts its own heading). */
const cost = (e: TlEntry): number => {
  const blocks = e.kind === "day" ? e.blocks : e.kind === "undated" ? [e.block] : [];
  return blocks.reduce((n, b) => n + Math.min(b.items.length, FOLD_OVER) + 1, 0);
};

/** How many entries to draw for about `budget` rows. It never ends on a mark with nothing under it. */
export function drawCount(entries: readonly TlEntry[], budget: number): number {
  let rows = 0;
  for (let i = 0; i < entries.length; i++) {
    rows += cost(entries[i]!);
    if (rows >= budget) return i + 1;
  }
  return entries.length;
}

/** The rows needed before `year`'s first day is on screen. */
export function rowsToYear(entries: readonly TlEntry[], year: string): number {
  let rows = 0;
  for (const e of entries) {
    rows += cost(e);
    if (e.kind === "day" && e.date.startsWith(year)) break;
  }
  return rows;
}
