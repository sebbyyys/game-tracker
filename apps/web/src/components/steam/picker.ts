/** Pure helpers for the Steam library picker: filtering, sorting and range selection. */
export interface LibRow {
  appId: number;
  name: string;
  playtimeMin: number;
  lastPlayedOn: string | null;
  /** Already in the tracker: shown for reference, can't be picked. */
  tracked: boolean;
}
export type SortKey = "name" | "playtime" | "recent";
export interface Filters {
  q: string;
  notTracked: boolean;
  tracked: boolean;
  played: boolean;
  never: boolean;
  minHours: number;
  sort: SortKey;
}
export const defaultFilters: Filters = { q: "", notTracked: true, tracked: false, played: false, never: false, minHours: 0, sort: "name" };

export function filterRows(rows: LibRow[], f: Filters): LibRow[] {
  const t = f.q.trim().toLowerCase();
  const out = rows.filter((r) => {
    if (r.tracked ? !f.tracked : !f.notTracked) return false;
    if (f.played && !f.never && r.playtimeMin === 0) return false;
    if (f.never && !f.played && r.playtimeMin > 0) return false;
    if (f.minHours > 0 && r.playtimeMin < f.minHours * 60) return false;
    return !t || r.name.toLowerCase().includes(t);
  });
  const by: Record<SortKey, (a: LibRow, b: LibRow) => number> = {
    name: (a, b) => a.name.localeCompare(b.name),
    playtime: (a, b) => b.playtimeMin - a.playtimeMin || a.name.localeCompare(b.name),
    recent: (a, b) => (b.lastPlayedOn ?? "").localeCompare(a.lastPlayedOn ?? "") || a.name.localeCompare(b.name),
  };
  return out.sort(by[f.sort]);
}

/** App ids of the pickable rows between two indexes (inclusive, either order). */
export function rangeIds(rows: LibRow[], a: number, b: number): number[] {
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  return rows.slice(lo, hi + 1).filter((r) => !r.tracked).map((r) => r.appId);
}

export function withIds(sel: Set<number>, ids: number[], on: boolean): Set<number> {
  const n = new Set(sel);
  for (const id of ids) (on ? n.add(id) : n.delete(id));
  return n;
}

export function invertIds(sel: Set<number>, rows: LibRow[]): Set<number> {
  const n = new Set(sel);
  for (const r of rows) {
    if (r.tracked) continue;
    if (n.has(r.appId)) n.delete(r.appId);
    else n.add(r.appId);
  }
  return n;
}
