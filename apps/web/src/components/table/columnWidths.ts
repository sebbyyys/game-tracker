/** How wide each table column is: the page's own widths, or what the user dragged them to. Pure logic (unit tested). */
import type { ColumnPrefs } from "./columnPrefs.ts";

export interface SizedColumn {
  id: string;
  /** Without one the column is flexible: it takes the room the others leave (the title). */
  width?: number;
  /** Narrowest it may be dragged; the header also has to fit. */
  minWidth?: number;
  frozen?: boolean;
}

const MIN = 72;
const MAX = 640;
const FLEX_MIN = 180;
const FLEX_MAX = 1600;
const FROZEN_MAX = 160;
/** Room that stays for the columns scrolling between the frozen ones and the row actions. */
const KEEP = 160;

/** The row actions: pinned to the right edge, never resized. */
export const isPinnedEnd = (c: { id: string }) => c.id === "actions";

export const clampWidth = (w: number, { min, max }: { min: number; max: number }) => Math.round(Math.min(max, Math.max(min, w)));

/** A column can always be at its own normal width, even when that is under the general minimum. */
export function widthLimits(c: SizedColumn): { min: number; max: number } {
  if (c.width == null) return { min: c.minWidth ?? FLEX_MIN, max: FLEX_MAX };
  return { min: Math.min(c.width, c.minWidth ?? MIN), max: Math.max(c.width, c.frozen ? FROZEN_MAX : MAX) };
}

interface LayoutOptions {
  /** Width taken before the first column (the checkboxes). */
  lead: number;
  /** Narrowest the flexible column gets while nobody has sized it. */
  flexMin: number;
  /** The table's narrowest width while nobody has sized a column. */
  minWidth: number;
  /** Width of the scrolling area, when known. */
  view?: number;
}

/** Widest the flexible column may be, so a frozen title never covers everything the table scrolls. */
export function flexCap(columns: SizedColumn[], { lead, view }: Pick<LayoutOptions, "lead" | "view">): number {
  if (!view) return FLEX_MAX;
  const taken = columns.reduce((s, c) => s + (c.frozen || isPinnedEnd(c) ? (c.width ?? 0) : 0), lead);
  return Math.max(FLEX_MIN, Math.min(FLEX_MAX, view - taken - KEEP));
}

export interface TableLayout {
  cols: { id: string; width?: number }[];
  /** No column is flexible any more, so a blank one takes the spare room. */
  filler: boolean;
  minWidth: number;
  /** Left offsets of the frozen columns, in order. */
  lefts: number[];
}

export function tableLayout(columns: SizedColumn[], prefs: Pick<ColumnPrefs, "widths" | "hold">, o: LayoutOptions): TableLayout {
  const cap = flexCap(columns, o);
  const chosen = (c: SizedColumn) => (isPinnedEnd(c) ? undefined : prefs.widths?.[c.id]);
  const cols = columns.map((c) => {
    const w = chosen(c);
    if (w == null) return { id: c.id, width: c.width };
    const clamped = clampWidth(w, widthLimits(c));
    return { id: c.id, width: c.width == null ? Math.min(clamped, cap) : clamped };
  });
  const custom = columns.some((c) => chosen(c) != null);
  const fixed = cols.reduce((s, c) => s + (c.width ?? 0), o.lead);
  const autos = cols.filter((c) => c.width == null).length;
  // With sized columns the table is as narrow as they add up to, so narrowing one really makes the table narrower.
  const minWidth = custom ? fixed + autos * (prefs.hold ? Math.min(prefs.hold, cap) : o.flexMin) : Math.max(o.minWidth, fixed + autos * o.flexMin);
  const lefts: number[] = [];
  let x = o.lead;
  for (let i = 0; i < columns.length && columns[i]!.frozen; i++) {
    lefts.push(x);
    x += cols[i]!.width ?? 120;
  }
  return { cols, filler: custom && autos === 0, minWidth, lefts };
}

/**
 * The prefs after one column was sized (`width` undefined puts it back to normal). `flex` is the flexible column and how wide
 * it was before; when the table now `overflows` its panel, it keeps that width instead of shrinking away from the pointer.
 */
export function resizeColumn(prefs: ColumnPrefs, id: string, width: number | undefined, flex: { id: string; width: number } | undefined, overflows: boolean): ColumnPrefs {
  const { widths: before, hold: _, ...rest } = prefs;
  const widths = { ...before };
  if (width == null) delete widths[id];
  else widths[id] = width;
  if (!Object.keys(widths).length) return rest;
  const hold = overflows && flex && id !== flex.id && widths[flex.id] == null ? flex.width : undefined;
  return { ...rest, widths, ...(hold ? { hold } : null) };
}
