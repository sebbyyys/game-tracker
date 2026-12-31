import { isRare, type GameStatus } from "@gt/core";
import type { Achievement, Game } from "../../lib/types.ts";
import type { AchSort } from "./achViews.ts";

/** Pure helpers for By game and Grid: what a game's list adds up to, the section it sits in, and the order. */

export type SectionId = "playing" | "completed" | "started" | "none";

/** The order the sections are shown in. */
export const SECTIONS: { id: SectionId; label: string }[] = [
  { id: "playing", label: "Playing" },
  { id: "completed", label: "Completed" },
  { id: "started", label: "Backlog, started" },
  { id: "none", label: "Not started" },
];

type SteamGame = Pick<Game, "steamAppId" | "achievementsSyncedAt" | "trackAchievements">;

/**
 * A Steam game whose list was never read holds only what was unlocked (from an import): what is still locked isn't known,
 * so it mustn't count as complete.
 */
export const neverRead = (game: SteamGame): boolean => game.steamAppId != null && game.achievementsSyncedAt == null && game.trackAchievements !== false;

export function listNotLoaded(game: SteamGame | undefined, rows: readonly Pick<Achievement, "status">[]): boolean {
  return !!game && neverRead(game) && rows.length > 0 && rows.every((a) => a.status === "Unlocked");
}

/** A backlog game is started once something in it is unlocked. A game we know nothing about counts as backlog. */
export const sectionOf = (status: GameStatus | undefined, unlocked: number): SectionId => (status === "playing" || status === "completed" ? status : unlocked > 0 ? "started" : "none");

export interface GameProgress {
  gameId: number;
  section: SectionId;
  unlocked: number;
  total: number;
  rare: number;
  /** Latest unlock date. */
  lastUnlocked: string | null;
  notLoaded: boolean;
  /** Every achievement is unlocked, and the list is known to be whole. */
  done: boolean;
}

/** What one game's achievements add up to. Give it all of them, however the page is filtered. */
export function gameProgress(gameId: number, rows: readonly Achievement[], game?: SteamGame & { status: GameStatus }): GameProgress {
  const have = rows.filter((a) => a.status === "Unlocked");
  const notLoaded = listNotLoaded(game, rows);
  return {
    gameId,
    section: sectionOf(game?.status, have.length),
    unlocked: have.length,
    total: rows.length,
    rare: rows.filter(isRare).length,
    lastUnlocked: have.reduce<string | null>((m, a) => (a.unlockedOn && (!m || a.unlockedOn > m) ? a.unlockedOn : m), null),
    notLoaded,
    done: !notLoaded && rows.length > 0 && have.length === rows.length,
  };
}

/** The achievements of each game, in the order given. */
export function rowsByGame(all: readonly Achievement[]): Map<number, Achievement[]> {
  const m = new Map<number, Achievement[]>();
  for (const a of all) (m.get(a.gameId) ?? m.set(a.gameId, []).get(a.gameId)!).push(a);
  return m;
}

/** The unlocked ones of a game, newest first; ones without a date last. */
export function latestOf(rows: readonly Achievement[], n: number): Achievement[] {
  return rows
    .filter((a) => a.status === "Unlocked")
    .sort((a, b) => ((a.unlockedOn ?? "") < (b.unlockedOn ?? "") ? 1 : (a.unlockedOn ?? "") > (b.unlockedOn ?? "") ? -1 : b.id - a.id))
    .slice(0, n);
}

/** How full a list is, for "Most complete". One that isn't loaded is unfinished by an unknown amount, so it goes last. */
const share = (g: GameProgress) => (g.notLoaded ? -1 : g.unlocked / Math.max(1, g.total));

/** Games in the chosen order. `rank` is each game's place in "Your order". */
export function sortGames<T extends GameProgress>(list: readonly T[], sort: AchSort, rank: ReadonlyMap<number, number>, titleOf: (id: number) => string): T[] {
  const byTitle = (a: T, b: T) => titleOf(a.gameId).localeCompare(titleOf(b.gameId));
  return [...list].sort(
    sort === "order"
      ? (a, b) => (rank.get(a.gameId) ?? 0) - (rank.get(b.gameId) ?? 0)
      : sort === "recent"
        ? (a, b) => (a.lastUnlocked === b.lastUnlocked ? byTitle(a, b) : !a.lastUnlocked ? 1 : !b.lastUnlocked ? -1 : a.lastUnlocked < b.lastUnlocked ? 1 : -1)
        : sort === "complete"
          ? (a, b) => share(b) - share(a) || byTitle(a, b)
          : byTitle,
  );
}

export interface Section<T> {
  id: SectionId;
  label: string;
  games: T[];
}

/** Split sorted games into sections, keeping their order. Empty sections are left out. */
export function inSections<T extends { section: SectionId }>(list: readonly T[]): Section<T>[] {
  return SECTIONS.map((s) => ({ ...s, games: list.filter((g) => g.section === s.id) })).filter((s) => s.games.length > 0);
}

/** A lone section needs no heading, except "Not started": that one starts folded and says why nothing is ticked. */
export const needsHeadings = (sections: readonly { id: SectionId }[]): boolean => sections.length > 1 || sections[0]?.id === "none";

/**
 * The line under the page title. Games not started yet and games whose lists aren't loaded would drag the total down or
 * push it up wrongly, so neither is counted. Null when there is nothing to add up.
 */
export function totalsLine(games: readonly GameProgress[]): string | null {
  const counted = games.filter((g) => g.section !== "none" && !g.notLoaded);
  const unloaded = games.filter((g) => g.notLoaded).length;
  const whose = unloaded === 1 ? "1 game whose locked achievements aren't loaded yet" : `${unloaded} games whose locked achievements aren't loaded yet`;
  const t = counted.reduce((n, g) => n + g.total, 0);
  if (t === 0) return unloaded ? `No total yet: ${whose}.` : null;
  const u = counted.reduce((n, g) => n + g.unlocked, 0);
  const pct = u === t ? 100 : Math.min(99, Math.round((u / t) * 100));
  return `${u} of ${t} unlocked (${pct}%) in ${counted.length} ${counted.length === 1 ? "game" : "games"} you've started${unloaded ? `. Not counted: ${whose}` : ""}`;
}
