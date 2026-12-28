import { useCallback, useMemo, useState } from "react";
import type { Style } from "../../lib/looks.ts";
import { HIDDEN_BEFORE_66, LOOK_ORDER, LOOK_VISIBLE, PANELS, PANEL_BY_ID, SHOWN_BEFORE_65, SHOWN_BEFORE_66, type PanelDef } from "./panels.ts";

export const LAYOUT_KEY = "gt.dashboard.layout";
/** Saved with every layout. Bumped when what starts shown changes, so a layout saved before keeps what it showed. */
export const LAYOUT_VERSION = 3;
/** Each look keeps its own arrangement, so switching never scrambles another one. Classic keeps the original key. */
export const layoutKey = (style: Style = "classic") => (style === "classic" ? LAYOUT_KEY : `${LAYOUT_KEY}.${style}`);

/** order: every known panel id once. vis: explicit show/hide choices; a panel with no choice follows its default. */
export interface Layout {
  order: string[];
  vis: Record<string, boolean>;
  /** Card width choices. Only non-default sizes are stored; a card with no entry is small. */
  size: Record<string, PanelSize>;
  /** Saved before the looks got simpler (round 66): its panels keep the rows and widths they had, until Reset. */
  keepRows?: true;
}

/** Small is one grid column, medium two, wide the whole row. */
export type PanelSize = "s" | "m" | "w";
export const SIZES: readonly PanelSize[] = ["s", "m", "w"];
export const SIZE_LABEL: Record<PanelSize, string> = { s: "Small", m: "Medium", w: "Wide" };

/** A look's panels in its own default order. */
export function panelsFor(defs: readonly PanelDef[], style: Style): readonly PanelDef[] {
  const mine = defs.filter((p) => !p.only || p.only.includes(style));
  const first = LOOK_ORDER[style];
  if (!first) return mine;
  return [...first.flatMap((id) => mine.filter((p) => p.id === id)), ...mine.filter((p) => !first.includes(p.id))];
}

export const defaultLayout = (defs: readonly PanelDef[] = PANELS, style: Style = "classic"): Layout => ({
  order: panelsFor(defs, style).map((p) => p.id),
  vis: Object.fromEntries(Object.entries(LOOK_VISIBLE[style] ?? {}).filter(([id]) => defs.some((p) => p.id === id))),
  size: {},
});

export const sizeOf = (l: Layout, id: string): PanelSize => l.size[id] ?? "s";

export const isVisible = (l: Layout, id: string, defs: ReadonlyMap<string, PanelDef> = PANEL_BY_ID) => l.vis[id] ?? defs.get(id)?.defaultVisible ?? false;

/**
 * Read a saved layout. A customised layout stays as it was; only someone with nothing saved gets a new default.
 * Anything odd (bad JSON, wrong shapes, ids that no longer exist, repeats) is dropped, and panels the
 * save has never seen go back in at their default spot (after the panel that precedes them in the default order),
 * shown or hidden as the look starts them.
 */
export function parseLayout(raw: string | null, all: readonly PanelDef[] = PANELS, style: Style = "classic"): Layout {
  const defs = panelsFor(all, style);
  const known = new Map(defs.map((p) => [p.id, p]));
  const fresh = defaultLayout(all, style);
  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    return fresh;
  }
  if (!parsed || typeof parsed !== "object") return fresh;
  const { order: rawOrder, vis: rawVis, size: rawSize, v, keepRows } = parsed as { order?: unknown; vis?: unknown; size?: unknown; v?: unknown; keepRows?: unknown };
  // Nothing chosen at all is nothing saved.
  if (rawOrder === undefined && rawVis === undefined && rawSize === undefined) return fresh;
  const order: string[] = [];
  if (Array.isArray(rawOrder)) for (const id of rawOrder) if (typeof id === "string" && known.has(id) && !order.includes(id)) order.push(id);
  const vis: Record<string, boolean> = {};
  if (rawVis && typeof rawVis === "object" && !Array.isArray(rawVis))
    for (const [id, v] of Object.entries(rawVis)) if (known.has(id) && typeof v === "boolean") vis[id] = v;
  const size: Record<string, PanelSize> = {};
  if (rawSize && typeof rawSize === "object" && !Array.isArray(rawSize))
    for (const [id, v] of Object.entries(rawSize)) if (known.has(id) && (v === "m" || v === "w")) size[id] = v;
  const from = typeof v === "number" ? v : 1;
  if (from < 2) {
    // A panel the save knows showed by its own default then; one it never saw, as the look started it.
    for (const id of SHOWN_BEFORE_65.classic) if (known.has(id) && (order.includes(id) || SHOWN_BEFORE_65[style].includes(id))) vis[id] ??= true;
    vis.stats ??= false;
  }
  if (from < 3) {
    for (const id of SHOWN_BEFORE_66[style]) if (known.has(id)) vis[id] ??= true;
    for (const id of HIDDEN_BEFORE_66[style]) if (known.has(id)) vis[id] ??= false;
    if (known.has("headline")) vis.headline ??= vis.hero ?? true;
  }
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
    const start = fresh.vis[p.id];
    if (!(p.id in vis) && start !== undefined) vis[p.id] = start;
  });
  // Classic's rows didn't change.
  if (style !== "classic" && (from < 3 || keepRows === true)) return { order, vis, size, keepRows: true };
  return { order, vis, size };
}

/**
 * Lamplight's twelve columns, where a panel differs from its usual width: Recently finished takes 5 beside Stats' 7, and
 * a half-width panel with nothing beside it takes the whole row, so there are no holes. `half` says which are half.
 */
export function lampSpans(ids: readonly string[], half: (id: string) => boolean): Record<string, number> {
  const out: Record<string, number> = {};
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!;
    const next = ids[i + 1];
    if (next !== undefined && half(id) && half(next)) i++;
    else if (id === "recent" && next === "stats") {
      out.recent = 5;
      out.stats = 7;
      i++;
    } else if (half(id)) out[id] = 12;
  }
  return out;
}

export const setShown = (l: Layout, id: string, shown: boolean): Layout => ({ ...l, vis: { ...l.vis, [id]: shown } });

/** Set a card's width. Small is the default, so choosing it removes the entry. */
export function setSize(l: Layout, id: string, size: PanelSize): Layout {
  if (sizeOf(l, id) === size) return l;
  const next = { ...l.size };
  if (size === "s") delete next[id];
  else next[id] = size;
  return { ...l, size: next };
}

/** Put a panel just before or after another one (drag and drop). No change if it would not move. */
export function moveTo(l: Layout, id: string, target: string, after: boolean): Layout {
  if (id === target) return l;
  const rest = l.order.filter((x) => x !== id);
  const t = rest.indexOf(target);
  if (t < 0 || !l.order.includes(id)) return l;
  rest.splice(after ? t + 1 : t, 0, id);
  return rest.every((x, i) => x === l.order[i]) ? l : { ...l, order: rest };
}

/** The panel a move would swap with: the next shown panel above or below that is in the same group (everything is one group unless `group` says otherwise). */
export function moveTarget(l: Layout, id: string, dir: -1 | 1, group: (id: string) => string = () => ""): string | undefined {
  const shown = l.order.filter((x) => isVisible(l, x));
  const i = shown.indexOf(id);
  if (i < 0) return undefined;
  for (let j = i + dir; j >= 0 && j < shown.length; j += dir) if (group(shown[j]!) === group(id)) return shown[j];
  return undefined;
}

/** Swap a panel with the next shown panel above or below it. No change at either end. */
export function moveShown(l: Layout, id: string, dir: -1 | 1, group?: (id: string) => string): Layout {
  const other = moveTarget(l, id, dir, group);
  if (other === undefined) return l;
  const order = [...l.order];
  const a = order.indexOf(id);
  const b = order.indexOf(other);
  order[a] = other;
  order[b] = id;
  return { ...l, order };
}

function read(style: Style): Layout {
  try {
    return parseLayout(localStorage.getItem(layoutKey(style)), PANELS, style);
  } catch {
    return defaultLayout(PANELS, style);
  }
}

function write(style: Style, l: Layout) {
  try {
    localStorage.setItem(layoutKey(style), JSON.stringify({ ...l, v: LAYOUT_VERSION }));
  } catch {
    /* storage full or blocked: the layout still works for this visit */
  }
}

/** The saved dashboard layout for a style and the ways to change it. Every change is saved straight away. */
export function useDashboardLayout(style: Style = "classic") {
  const [saved, setSaved] = useState<Partial<Record<Style, Layout>>>({});
  const stored = useMemo(() => read(style), [style]);
  const layout = saved[style] ?? stored;
  // Anything moved, resized, shown or hidden: the page then keeps its own arrangement instead of the default's.
  const custom = useMemo(() => JSON.stringify(layout) !== JSON.stringify(defaultLayout(PANELS, style)), [layout, style]);
  const change = useCallback(
    (fn: (l: Layout) => Layout) => {
      setSaved((prev) => {
        const cur = prev[style] ?? stored;
        const next = fn(cur);
        if (next === cur) return prev;
        write(style, next);
        return { ...prev, [style]: next };
      });
    },
    [style, stored],
  );
  const reset = useCallback(() => {
    try {
      localStorage.removeItem(layoutKey(style));
    } catch {
      /* ignore */
    }
    setSaved((prev) => ({ ...prev, [style]: defaultLayout(PANELS, style) }));
  }, [style]);
  return {
    layout,
    custom,
    show: useCallback((id: string) => change((l) => setShown(l, id, true)), [change]),
    hide: useCallback((id: string) => change((l) => setShown(l, id, false)), [change]),
    move: useCallback((id: string, dir: -1 | 1, group?: (id: string) => string) => change((l) => moveShown(l, id, dir, group)), [change]),
    moveTo: useCallback((id: string, target: string, after: boolean) => change((l) => moveTo(l, id, target, after)), [change]),
    resize: useCallback((id: string, size: PanelSize) => change((l) => setSize(l, id, size)), [change]),
    reset,
  };
}
