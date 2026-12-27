/** Which table columns show and in what order. Pure logic (unit tested); the hook and popover live beside it. */

export interface ColumnPrefs {
  hidden: string[];
  order: string[];
  /** Widths the user chose, in px, by column id. */
  widths?: Record<string, number>;
  /** How wide the flexible (title) column stays at least, after another column was widened past the panel. */
  hold?: number;
  /** `hidden` is the look's default, not the user's choice, so it isn't stored. */
  auto?: boolean;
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

const px = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 1 ? Math.round(v) : undefined);

/** The stored widths that are usable numbers; how small or large they may be is the table's business. */
function widthsOf(v: unknown): Record<string, number> | undefined {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out = Object.entries(v).flatMap(([id, w]) => (px(w) == null ? [] : [[id, px(w)!] as const]));
  return out.length ? Object.fromEntries(out) : undefined;
}

/** Reads whatever is stored; bad JSON or a wrong shape gives the defaults. */
export function parsePrefs(raw: string | null | undefined): ColumnPrefs {
  if (!raw) return EMPTY_PREFS;
  try {
    const v: unknown = JSON.parse(raw);
    if (v == null || typeof v !== "object") return EMPTY_PREFS;
    const o = v as Record<string, unknown>;
    const widths = widthsOf(o.widths);
    const hold = widths && px(o.hold);
    return { hidden: strings(o.hidden), order: strings(o.order), ...(widths ? { widths } : null), ...(hold ? { hold } : null) };
  } catch {
    return EMPTY_PREFS;
  }
}

/** Whether the stored value says which columns to show (a value holding only widths does not). */
function choseColumns(raw: string | null | undefined): boolean {
  try {
    const o = JSON.parse(raw ?? "null") as Record<string, unknown> | null;
    return Array.isArray(o?.hidden) || Array.isArray(o?.order);
  } catch {
    return false;
  }
}

/** `parsePrefs`, with a look's starting set of hidden columns until the user chooses columns. */
export function readPrefs(raw: string | null | undefined, defaultHidden?: readonly string[]): ColumnPrefs {
  const p = parsePrefs(raw);
  return !defaultHidden || choseColumns(raw) ? p : { ...p, hidden: [...defaultHidden], auto: true };
}

export function storePrefs({ hidden, order, auto, ...sizes }: ColumnPrefs): string {
  return JSON.stringify(auto ? sizes : { hidden, order, ...sizes });
}

export const isDefaultPrefs = (p: ColumnPrefs, defaultHidden: readonly string[] = []) =>
  p.order.length === 0 && !p.widths && p.hidden.length === defaultHidden.length && defaultHidden.every((id) => p.hidden.includes(id));

/** What "Reset to default" goes back to: the table's own set of hidden columns. */
export const defaultPrefs = (defaultHidden: readonly string[] = []): ColumnPrefs => ({ hidden: [...defaultHidden], order: [], ...(defaultHidden.length ? { auto: true } : null) });

/** Hides `ids` as well, for someone who had chosen columns (once, after an update). Null when they never did: the defaults cover them. */
export function hideAlso(raw: string | null | undefined, ids: readonly string[]): string | null {
  if (!choseColumns(raw)) return null;
  const p = parsePrefs(raw);
  return storePrefs({ ...p, hidden: [...new Set([...p.hidden, ...ids])] });
}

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
  if (!prefs.hidden.length && !prefs.order.length) return columns;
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
  const { auto: _, ...rest } = prefs;
  return { ...rest, order: ids };
}

export function toggleColumn(prefs: ColumnPrefs, id: string, show: boolean): ColumnPrefs {
  const hidden = prefs.hidden.filter((x) => x !== id);
  const { auto: _, ...rest } = prefs;
  return { ...rest, hidden: show ? hidden : [...hidden, id] };
}
