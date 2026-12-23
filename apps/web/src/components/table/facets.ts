/** Column facet filtering and counting, kept pure so a page can count its own choices the way the table does. */
export interface FacetColumn<T> {
  id: string;
  filter?: { value: (row: T) => string | string[]; order?: string[] };
}

/** Selected values per column id. */
export type FacetFilters = Readonly<Record<string, readonly string[]>>;

const collator = new Intl.Collator("en-GB", { numeric: true });
const valuesOf = <T>(col: FacetColumn<T>, row: T): string[] => {
  const v = col.filter!.value(row);
  return Array.isArray(v) ? v : [v];
};

/** The rows that pass every column filter, leaving out `except`'s own. */
export function applyFilters<T>(rows: T[], columns: readonly FacetColumn<T>[], filters: FacetFilters, except?: string): T[] {
  let out = rows;
  for (const [id, wanted] of Object.entries(filters)) {
    if (id === except || wanted.length === 0) continue;
    const col = columns.find((c) => c.id === id);
    if (col?.filter) out = out.filter((r) => valuesOf(col, r).some((v) => wanted.includes(v)));
  }
  return out;
}

/**
 * A column's choices and how many rows each would give, in the column's order (or natural order). `universe` decides which
 * choices are listed, so one that gives nothing right now stays with 0; `matching` (every other filter applied) is counted.
 */
export function facetCounts<T>(col: FacetColumn<T>, universe: T[], matching: T[], selected: readonly string[] = []): [string, number][] {
  const m = new Map<string, number>();
  for (const r of universe) for (const v of valuesOf(col, r)) m.set(v, 0);
  for (const v of selected) m.set(v, 0);
  for (const r of matching) for (const v of valuesOf(col, r)) m.set(v, (m.get(v) ?? 0) + 1);
  const order = col.filter!.order;
  return [...m.entries()].sort((a, b) => (order ? (order.indexOf(a[0]) + 1 || 999) - (order.indexOf(b[0]) + 1 || 999) : collator.compare(a[0], b[0])));
}
