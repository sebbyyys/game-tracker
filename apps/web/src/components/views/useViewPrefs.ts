import { useCallback, useDeferredValue, useState } from "react";
import type { ViewMode } from "./types.ts";

const keyOf = (page: string) => `gt.${page}.view`;

function read(page: string, fallback: ViewMode): ViewMode {
  try {
    const v = localStorage.getItem(keyOf(page));
    // "grid" is what the Completed page stored before the shared view system.
    return v === "gallery" || v === "grid" ? "gallery" : v === "table" || v === "wall" || v === "salon" ? v : fallback;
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
export function useViewPref(page: string, fallback: ViewMode = "table"): [ViewMode, (v: ViewMode) => void, ViewMode] {
  const [view, setViewState] = useState<ViewMode>(() => read(page, fallback));
  const setView = useCallback(
    (v: ViewMode) => {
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
