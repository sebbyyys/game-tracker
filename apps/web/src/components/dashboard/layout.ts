import { useCallback, useState } from "react";
import { PANELS, PANEL_BY_ID, type PanelDef } from "./panels.ts";

export const LAYOUT_KEY = "gt.dashboard.layout";

/** order: every known panel id once. vis: explicit show/hide choices; a panel with no choice follows its default. */
export interface Layout {
  order: string[];
  vis: Record<string, boolean>;
}

export const defaultLayout = (defs: readonly PanelDef[] = PANELS): Layout => ({ order: defs.map((p) => p.id), vis: {} });

export const isVisible = (l: Layout, id: string, defs: ReadonlyMap<string, PanelDef> = PANEL_BY_ID) => l.vis[id] ?? defs.get(id)?.defaultVisible ?? false;

/**
 * Read a saved layout. Anything odd (bad JSON, wrong shapes, ids that no longer exist, repeats) is dropped, and panels the
 * save has never seen go back in at their default spot (after the panel that precedes them in the default order).
 */
export function parseLayout(raw: string | null, defs: readonly PanelDef[] = PANELS): Layout {
  const known = new Map(defs.map((p) => [p.id, p]));
  const fresh = defaultLayout(defs);
  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    return fresh;
  }
  if (!parsed || typeof parsed !== "object") return fresh;
  const { order: rawOrder, vis: rawVis } = parsed as { order?: unknown; vis?: unknown };
  const order: string[] = [];
  if (Array.isArray(rawOrder)) for (const id of rawOrder) if (typeof id === "string" && known.has(id) && !order.includes(id)) order.push(id);
  const vis: Record<string, boolean> = {};
  if (rawVis && typeof rawVis === "object" && !Array.isArray(rawVis))
    for (const [id, v] of Object.entries(rawVis)) if (known.has(id) && typeof v === "boolean") vis[id] = v;
  defs.forEach((p, i) => {
    if (order.includes(p.id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = order.indexOf(defs[j]!.id);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    order.splice(at, 0, p.id);
  });
  return { order, vis };
}

export const setShown = (l: Layout, id: string, shown: boolean): Layout => ({ ...l, vis: { ...l.vis, [id]: shown } });

/** Swap a panel with the next shown panel above or below it. No change at either end. */
export function moveShown(l: Layout, id: string, dir: -1 | 1): Layout {
  const shown = l.order.filter((x) => isVisible(l, x));
  const i = shown.indexOf(id);
  const other = shown[i + dir];
  if (i < 0 || other === undefined) return l;
  const order = [...l.order];
  const a = order.indexOf(id);
  const b = order.indexOf(other);
  order[a] = other;
  order[b] = id;
  return { ...l, order };
}

function read(): Layout {
  try {
    return parseLayout(localStorage.getItem(LAYOUT_KEY));
  } catch {
    return defaultLayout();
  }
}

function write(l: Layout) {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(l));
  } catch {
    /* storage full or blocked: the layout still works for this visit */
  }
}

/** The saved dashboard layout and the ways to change it. Every change is saved straight away. */
export function useDashboardLayout() {
  const [layout, setLayout] = useState<Layout>(read);
  const change = useCallback((fn: (l: Layout) => Layout) => {
    setLayout((prev) => {
      const next = fn(prev);
      if (next !== prev) write(next);
      return next;
    });
  }, []);
  const reset = useCallback(() => {
    try {
      localStorage.removeItem(LAYOUT_KEY);
    } catch {
      /* ignore */
    }
    setLayout(defaultLayout());
  }, []);
  return {
    layout,
    show: useCallback((id: string) => change((l) => setShown(l, id, true)), [change]),
    hide: useCallback((id: string) => change((l) => setShown(l, id, false)), [change]),
    move: useCallback((id: string, dir: -1 | 1) => change((l) => moveShown(l, id, dir)), [change]),
    reset,
  };
}
