import { pluralize } from "@gt/core";
import type { Achievement } from "../../lib/types.ts";

/** Pure helpers for achievement targets ("Going for"): sorting, sections, counts and the hunting list. */

export type TargetFilter = "going" | "locked" | "unlocked" | "all";

const isUnlocked = (a: Pick<Achievement, "status">) => a.status === "Unlocked";
const byId = (a: Achievement, b: Achievement) => a.id - b.id;
/** Newest unlock first; undated ones last; ties by newest row. */
const newestFirst = (a: Achievement, b: Achievement) => {
  const x = a.unlockedOn ?? "";
  const y = b.unlockedOn ?? "";
  return x === y ? b.id - a.id : x < y ? 1 : -1;
};

/** Targets: still-locked ones first (in the order they were picked), then the done ones, newest unlock first. */
export function sortTargets(list: readonly Achievement[]): Achievement[] {
  const picked = (a: Achievement, b: Achievement) => {
    const x = a.targetedAt ?? "";
    const y = b.targetedAt ?? "";
    return x === y ? a.id - b.id : x < y ? -1 : 1;
  };
  const targets = list.filter((a) => a.target);
  return [...targets.filter((a) => !isUnlocked(a)).sort(picked), ...targets.filter(isUnlocked).sort(newestFirst)];
}

export interface DrawerSections {
  /** Every target: locked first, then done. */
  going: Achievement[];
  /** Locked achievements that aren't targets. */
  locked: Achievement[];
  /** Unlocked achievements that aren't targets, newest first. */
  unlocked: Achievement[];
}

/** The three sections of the drawer's list. A target shows in "going" only, so no row appears twice. */
export function drawerSections(list: readonly Achievement[]): DrawerSections {
  const rest = list.filter((a) => !a.target);
  return { going: sortTargets(list), locked: rest.filter((a) => !isUnlocked(a)).sort(byId), unlocked: rest.filter(isUnlocked).sort(newestFirst) };
}

export interface TargetCounts {
  going: number;
  locked: number;
  unlocked: number;
  all: number;
  /** Targets that are unlocked. */
  targetsDone: number;
}

export function targetCounts(list: readonly Achievement[]): TargetCounts {
  const going = list.filter((a) => a.target);
  const unlocked = list.filter(isUnlocked).length;
  return { going: going.length, locked: list.length - unlocked, unlocked, all: list.length, targetsDone: going.filter(isUnlocked).length };
}

/** "38 / 64 unlocked, 3 of 8 targets done" (the targets part only when there are targets). */
export function progressLine(c: TargetCounts): string {
  const base = `${c.unlocked} / ${c.all} unlocked`;
  return c.going > 0 ? `${base}, ${c.targetsDone} of ${pluralize(c.going, "target")} done` : base;
}

/** What a filter chip shows: a flat, ordered list. "locked" and "unlocked" include targets (they keep their star). */
export function filterList(list: readonly Achievement[], f: TargetFilter, q: string): Achievement[] {
  const needle = q.trim().toLowerCase();
  const match = (a: Achievement) => !needle || `${a.name} ${a.description ?? ""}`.toLowerCase().includes(needle);
  const hit = list.filter(match);
  if (f === "going") return sortTargets(hit);
  if (f === "locked") return hit.filter((a) => !isUnlocked(a)).sort(byId);
  if (f === "unlocked") return hit.filter(isUnlocked).sort(newestFirst);
  return hit;
}

export interface HuntGroup {
  gameId: number;
  title: string;
  items: Achievement[];
  done: number;
  total: number;
}

/**
 * Every target across games, grouped by game. Games with targets still to get come first (fewest left first, then by title);
 * finished games last. Inside a group: locked targets first, then the done ones.
 */
export function huntGroups(list: readonly Achievement[], titleOf: (gameId: number) => string): HuntGroup[] {
  const by = new Map<number, Achievement[]>();
  for (const a of list) if (a.target) (by.get(a.gameId) ?? by.set(a.gameId, []).get(a.gameId)!).push(a);
  const groups = [...by.entries()].map(([gameId, items]) => {
    const sorted = sortTargets(items);
    return { gameId, title: titleOf(gameId), items: sorted, done: sorted.filter(isUnlocked).length, total: sorted.length };
  });
  const left = (g: HuntGroup) => g.total - g.done;
  return groups.sort((a, b) => Number(left(a) === 0) - Number(left(b) === 0) || left(a) - left(b) || a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) || a.gameId - b.gameId);
}
