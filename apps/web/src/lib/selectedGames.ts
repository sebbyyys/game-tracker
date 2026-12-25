/**
 * The games ticked on the page. A long table keeps only some of its rows in the page, so the selection bars, which have the
 * whole selection, publish it here for the right-click menu.
 */
import { useEffect, useId } from "react";

const bars = new Map<string, number[]>();

/** Puts up one bar's selection, replacing what it had. Returns the function that takes that bar's own entry down. */
export function publishSelection(bar: string, ids: number[]): () => void {
  bars.set(bar, [...new Set(ids)]);
  return () => void bars.delete(bar);
}

/** Every ticked game, when `id` is one of them; else null. */
export function selectionWith(id: number): number[] | null {
  for (const ids of bars.values()) if (ids.includes(id)) return ids;
  return null;
}

/** For a selection bar: publishes `ids` while it is on the page. Null publishes nothing (a bar that isn't for games). */
export function useSelectedGames(ids: number[] | null) {
  const bar = useId();
  useEffect(() => (ids ? publishSelection(bar, ids) : undefined), [bar, ids]);
}
