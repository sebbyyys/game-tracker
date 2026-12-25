import { useCallback, useDeferredValue, useState } from "react";
import type { ViewMode } from "./types.ts";

const keyOf = (page: string) => `gt.${page}.view`;

/** The layouts of the table pages. A page with other views (Lists) passes its own. */
const TABLE_VIEWS: readonly ViewMode[] = ["table", "gallery", "wall", "salon"];

function read<V extends string>(page: string, fallback: V, views: readonly V[]): V {
  try {
    const stored = localStorage.getItem(keyOf(page));
    // "grid" is what the Completed page stored before the shared view system.
    const v = stored === "grid" ? "gallery" : stored;
    return views.find((x) => x === v) ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * The chosen view for a page, remembered in localStorage as `gt.<page>.view` (like `gt.backlog.density`).
 * `page` is a short stable name such as "backlog", "completed" or "wishlist".
 * Returns `[view, setView, shown]`: give `view` to the ViewSwitcher (it updates at once) and `shown` to the DataTable / Gallery,
 * which swaps layouts without blocking that first paint.
 */
// The table pages' form comes last, so that `ReturnType<typeof useViewPref>` is theirs.
export function useViewPref<V extends string>(page: string, fallback: NoInfer<V>, views: readonly V[]): [V, (v: V) => void, V];
export function useViewPref(page: string, fallback?: ViewMode): [ViewMode, (v: ViewMode) => void, ViewMode];
export function useViewPref<V extends string>(page: string, fallback: V = "table" as V, views: readonly V[] = TABLE_VIEWS as readonly V[]): [V, (v: V) => void, V] {
  const [view, setViewState] = useState<V>(() => read(page, fallback, views));
  const setView = useCallback(
    (v: V) => {
      setViewState(v);
      try {
        localStorage.setItem(keyOf(page), v);
      } catch {
        /* private mode: the choice just lasts for this visit */
      }
    },
    [page],
  );
  const shown = useDeferredValue(view);
  return [view, setView, shown];
}
