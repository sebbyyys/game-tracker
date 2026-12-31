import { useCallback, useState } from "react";
import { daysBetween, isRare, type GameStatus } from "@gt/core";
import type { Achievement } from "../../lib/types.ts";

/** Pure helpers and remembered choices for the Achievements page views (layout, filters, order, sort). */

export type AchView = "hunting" | "game" | "grid" | "timeline";
export type AchSort = "order" | "recent" | "complete" | "title";
export type StatusFilter = "all" | "unlocked" | "locked";
export type TypeFilter = "all" | "Base" | "DLC";
/** Where the game stands (not the achievement). */
export type GameFilter = "any" | GameStatus;

export interface AchFilters {
  status: StatusFilter;
  /** Game ids; empty means every game. */
  games: number[];
  type: TypeFilter;
  /** Only rare ones (under 5%). */
  rare: boolean;
  gameStatus: GameFilter;
}

export const DEFAULT_FILTERS: AchFilters = { status: "all", games: [], type: "all", rare: false, gameStatus: "any" };

/** What the filters need to know about an achievement's game. */
export interface GameLookup {
  title: (gameId: number) => string;
  status: (gameId: number) => GameStatus;
}

/** What the Grid view filters on. A card is a whole game, so the filters about single achievements don't apply to it. */
export const gridFilters = (f: AchFilters): AchFilters => ({ ...DEFAULT_FILTERS, games: f.games, gameStatus: f.gameStatus });

/**
 * Does an achievement pass the filters and the search (`needle` lowercase, matched against name, description and game)?
 * `except` leaves one filter out, to count what each of its own choices would show. `namesOnly`: the search skips descriptions.
 */
export function matchesAch(a: Achievement, f: AchFilters, needle: string, game: GameLookup, except?: keyof AchFilters, namesOnly = false): boolean {
  if (except !== "status" && f.status !== "all" && (f.status === "unlocked") !== (a.status === "Unlocked")) return false;
  if (except !== "type" && f.type !== "all" && a.type !== f.type) return false;
  if (except !== "rare" && f.rare && !isRare(a)) return false;
  if (except !== "games" && f.games.length && !f.games.includes(a.gameId)) return false;
  if (except !== "gameStatus" && f.gameStatus !== "any" && game.status(a.gameId) !== f.gameStatus) return false;
  return !needle || `${a.name} ${namesOnly ? "" : (a.description ?? "")} ${game.title(a.gameId)}`.toLowerCase().includes(needle);
}

/** How many achievements each choice of the filter bar would show (for `gameStatus`: how many games). */
export interface AchChoiceCounts {
  status: Record<StatusFilter, number>;
  games: ReadonlyMap<number, number>;
  /** Every game together. */
  anyGame: number;
  type: Record<TypeFilter, number>;
  rare: { all: number; rare: number };
  gameStatus: Record<GameFilter, number>;
}

export function achChoiceCounts(pool: readonly Achievement[], f: AchFilters, needle: string, game: GameLookup, namesOnly = false): AchChoiceCounts {
  const without = (key: keyof AchFilters) => pool.filter((a) => matchesAch(a, f, needle, game, key, namesOnly));
  const byStatus = without("status");
  const byGame = without("games");
  const byType = without("type");
  const byRarity = without("rare");
  const games = new Map<number, number>();
  for (const a of byGame) games.set(a.gameId, (games.get(a.gameId) ?? 0) + 1);
  const unlocked = byStatus.filter((a) => a.status === "Unlocked").length;
  const gameIds = [...new Set(without("gameStatus").map((a) => a.gameId))];
  const standing = (s: GameStatus) => gameIds.filter((id) => game.status(id) === s).length;
  return {
    status: { all: byStatus.length, unlocked, locked: byStatus.length - unlocked },
    games,
    anyGame: byGame.length,
    type: { all: byType.length, Base: byType.filter((a) => a.type === "Base").length, DLC: byType.filter((a) => a.type === "DLC").length },
    rare: { all: byRarity.length, rare: byRarity.filter(isRare).length },
    gameStatus: { any: gameIds.length, playing: standing("playing"), completed: standing("completed"), backlog: standing("backlog") },
  };
}

export const VIEW_KEY = "gt.achievements.view";
export const SORT_KEY = "gt.achievements.sort";
export const ORDER_KEY = "gt.achievements.order";
export const FILTERS_KEY = "gt.achievements.filters";

function load(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
function save(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage unavailable: the choice lasts for this visit only */
  }
}

const ids = (v: unknown): number[] => (Array.isArray(v) ? [...new Set(v.filter((n): n is number => Number.isInteger(n)))] : []);

/** The remembered view, or null when the person never picked one (the page then opens on Hunting if there are targets). */
export const readView = (): AchView | null => {
  const v = load(VIEW_KEY);
  return v === "grid" || v === "timeline" || v === "game" || v === "hunting" ? v : null;
};
export const readSort = (): AchSort => {
  const v = load(SORT_KEY);
  return v === "recent" || v === "complete" || v === "title" ? v : "order";
};
export const readOrder = (): number[] => ids(load(ORDER_KEY));
export const readFilters = (): AchFilters => {
  const v = load(FILTERS_KEY) as Partial<AchFilters> | null;
  if (!v || typeof v !== "object") return DEFAULT_FILTERS;
  return {
    status: v.status === "unlocked" || v.status === "locked" ? v.status : "all",
    games: ids(v.games),
    type: v.type === "Base" || v.type === "DLC" ? v.type : "all",
    rare: v.rare === true,
    gameStatus: v.gameStatus === "playing" || v.gameStatus === "completed" || v.gameStatus === "backlog" ? v.gameStatus : "any",
  };
};

/** A value remembered in localStorage under `key` (read once, written on every change). */
export function useStored<T>(key: string, read: () => T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(read);
  const set = useCallback(
    (v: T) => {
      setValue(v);
      save(key, v);
    },
    [key],
  );
  return [value, set];
}

/** Game ids in the user's order: remembered ids first (those that still exist), then new games at the end, by title. */
export function rankOrder(all: readonly number[], order: readonly number[], titleOf: (id: number) => string): number[] {
  const have = new Set(all);
  const seen = new Set<number>();
  const out: number[] = [];
  for (const id of order) if (have.has(id) && !seen.has(id)) (seen.add(id), out.push(id));
  const rest = all.filter((id) => !seen.has(id)).sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
  return [...out, ...rest];
}

/**
 * Move the game at `from` to `to` within the games that are showing (`visible`, in shown order) and give back the new full order.
 * Games hidden by a filter keep their places; the shown ones swap into the slots the shown ones held.
 */
export function moveInOrder(full: readonly number[], visible: readonly number[], from: number, to: number): number[] {
  if (from === to || from < 0 || to < 0 || from >= visible.length || to >= visible.length) return [...full];
  const next = [...visible];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  const shown = new Set(visible);
  let i = 0;
  return full.map((id) => (shown.has(id) ? next[i++]! : id));
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "12 December 2026" */
export function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : iso;
}

/** "December 2026" for a month key "2026-12". */
export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return y && m ? `${MONTHS[m - 1]} ${y}` : key;
}

/** "today", "yesterday", "3 days ago", "2 weeks ago", "5 months ago", "2 years ago". */
export function relativeDay(iso: string, today: string): string {
  const d = daysBetween(iso, today);
  if (d <= 0) return d === 0 ? "today" : longDate(iso);
  if (d === 1) return "yesterday";
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"} ago`;
  if (d < 14) return plural(d, "day");
  if (d < 60) return plural(Math.floor(d / 7), "week");
  if (d < 730) return plural(Math.floor(d / 30.4), "month");
  return plural(Math.floor(d / 365.25), "year");
}
