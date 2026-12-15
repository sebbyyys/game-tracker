/** Which table columns show and in what order. Pure logic (unit tested); the hook and popover live beside it. */

export interface ColumnPrefs {
  hidden: string[];
  order: string[];
}

export const EMPTY_PREFS: ColumnPrefs = { hidden: [], order: [] };

interface ColLike {
  id: string;
  header: string;
  frozen?: boolean;
}

/** Title, frozen columns and the row-actions column stay put and always show. */
export const isFixedColumn = (c: ColLike): boolean => c.frozen === true || c.id === "title" || c.id === "actions" || c.header === "";

export const prefsKey = (tableId: string) => `gt.${tableId}.columns`;

const strings = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string"))] : []);

/** Reads whatever is stored; bad JSON or a wrong shape gives the defaults. */
export function parsePrefs(raw: string | null | undefined): ColumnPrefs {
  if (!raw) return EMPTY_PREFS;
  try {
    const v: unknown = JSON.parse(raw);
    if (v == null || typeof v !== "object") return EMPTY_PREFS;
    const o = v as Record<string, unknown>;
    return { hidden: strings(o.hidden), order: strings(o.order) };
  } catch {
    return EMPTY_PREFS;
  }
}

export const isDefaultPrefs = (p: ColumnPrefs) => p.hidden.length === 0 && p.order.length === 0;

/**
 * The movable columns in the user's order. Ids the user never ordered (new columns) go right after the column
 * that precedes them by default; stored ids that no longer exist are dropped.
 */
export function orderedIds(defaults: string[], order: string[]): string[] {
  const known = new Set(defaults);
  const out = [...new Set(order)].filter((id) => known.has(id));
  const placed = new Set(out);
  defaults.forEach((id, i) => {
    if (placed.has(id)) return;
    const prev = i > 0 ? out.indexOf(defaults[i - 1]!) : -1;
    out.splice(prev + 1, 0, id);
    placed.add(id);
  });
  return out;
}

/**
 * Applies prefs to the page's columns. Fixed columns keep their place; the movable ones fill the remaining slots
 * in the chosen order, minus the hidden ones. Returns the same array when the prefs change nothing.
 */
export function applyPrefs<C extends ColLike>(columns: C[], prefs: ColumnPrefs): C[] {
  if (isDefaultPrefs(prefs)) return columns;
  const movable = columns.filter((c) => !isFixedColumn(c));
  const byId = new Map(movable.map((c) => [c.id, c]));
  const seq = orderedIds(movable.map((c) => c.id), prefs.order).map((id) => byId.get(id)!);
  const hidden = new Set(prefs.hidden);
  let next = 0;
  const out: C[] = [];
  for (const c of columns) {
    if (isFixedColumn(c)) {
      out.push(c);
      continue;
    }
    const m = seq[next++]!;
    if (!hidden.has(m.id)) out.push(m);
  }
  return out;
}

/** The list the popover shows: movable columns in the current order. */
export function listForMenu<C extends ColLike>(columns: C[], prefs: ColumnPrefs): C[] {
  const movable = columns.filter((c) => !isFixedColumn(c));
  const byId = new Map(movable.map((c) => [c.id, c]));
  return orderedIds(movable.map((c) => c.id), prefs.order).map((id) => byId.get(id)!);
}

/** Moves one movable column up or down; the result stores the full order so it survives new columns appearing. */
export function moveColumn<C extends ColLike>(columns: C[], prefs: ColumnPrefs, id: string, dir: -1 | 1): ColumnPrefs {
  const ids = listForMenu(columns, prefs).map((c) => c.id);
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return prefs;
  [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  return { hidden: prefs.hidden, order: ids };
}

export function toggleColumn(prefs: ColumnPrefs, id: string, show: boolean): ColumnPrefs {
  const hidden = prefs.hidden.filter((x) => x !== id);
  return { order: prefs.order, hidden: show ? hidden : [...hidden, id] };
}
