/** What a list shows and in what order: the logic behind the Lists page, apart from React. */
import type { ListGame } from "@gt/core";

/** The views of one list, and of the lists themselves. */
export const LIST_VIEWS = ["list", "covers", "details"] as const;
export type ListViewMode = (typeof LIST_VIEWS)[number];
export const OVERVIEW_VIEWS = ["cards", "rows"] as const;
export type OverviewViewMode = (typeof OVERVIEW_VIEWS)[number];

export type StatusFilter = "all" | "backlog" | "wishlist" | "playing" | "completed";

/** The status a game is filtered by: a wishlist game is stored as a backlog game that isn't owned. */
export const statusKey = (g: Pick<ListGame, "status" | "owned">): Exclude<StatusFilter, "all"> => (g.status === "backlog" && !g.owned ? "wishlist" : g.status);

/** `n` is the game's place in your own order, whatever is shown. */
export type Placed<T> = T & { n: number };
type Sortable = { game: Pick<ListGame, "title" | "score" | "releaseYear" | "status" | "owned"> };

/** The entries to show, filtered and sorted; no sort means your own order. Equal ones keep that order, and no value goes last. */
export function arrange<T extends Sortable>(entries: readonly T[], filter: StatusFilter, sort?: { id: string; desc: boolean }): Placed<T>[] {
  const shown = entries.map((e, i) => ({ ...e, n: i + 1 })).filter((e) => filter === "all" || statusKey(e.game) === filter);
  if (!sort) return shown;
  const dir = sort.desc ? -1 : 1;
  if (sort.id === "title") return shown.sort((a, b) => dir * a.game.title.localeCompare(b.game.title));
  const value = (e: T) => (sort.id === "score" ? e.game.score : e.game.releaseYear);
  return shown.sort((a, b) => {
    const x = value(a);
    const y = value(b);
    return x == null || y == null ? Number(x == null) - Number(y == null) : dir * (x - y);
  });
}

/** How many of these games are already on a list. */
export const countOn = (listGameIds: readonly number[], gameIds: readonly number[]): number => {
  const on = new Set(listGameIds);
  return gameIds.filter((id) => on.has(id)).length;
};
