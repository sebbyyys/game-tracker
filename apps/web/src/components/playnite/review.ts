/** Pure helpers for the game library import review: filtering, default selection and the apply body. */
export type PlayniteAction = "backlog" | "playing" | "completed";

export interface PlayniteRow {
  key: string;
  title: string;
  sources: string[];
  steamAppId: number | null;
  playtimeMin: number;
  status: string | null;
  finishedInPlaynite: boolean;
  playingInPlaynite: boolean;
  hidden: boolean;
  favorite: boolean;
  releaseYear: number | null;
  lastActivity: string | null;
  platform: string | null;
  action: PlayniteAction;
  playedBefore: boolean;
  match: { gameId: number; title: string; how: "steam" | "exact" | "edition"; status: string } | null;
  fill: ("platform" | "releaseYear")[];
}

export interface PlaynitePreview {
  format: "csv" | "json";
  delimiter: string | null;
  mapped: Record<string, string>;
  ignored: string[];
  notes: string[];
  total: number;
  rows: PlayniteRow[];
  libraries: { name: string; count: number }[];
  suggested: { pc: string | null; xbox: string | null };
}

export interface PlayniteApplyResult { added: number; playing: number; completed: number; filled: number; skipped: number }

/** "suggested" uses each row's own suggestion, "" adds no platform, anything else is one platform for all. */
export type PlatformMode = "suggested" | "" | (string & {});

export interface Filters {
  q: string;
  /** "" is every library. */
  library: string;
  /** Show games already in the tracker that have nothing to fill in. */
  tracked: boolean;
  hidden: boolean;
}
export const defaultFilters: Filters = { q: "", library: "", tracked: false, hidden: true };

/** A row can be ticked when it's new, or tracked with something empty to fill in. */
export const pickable = (r: PlayniteRow) => !r.match || r.fill.length > 0;
export const isNew = (r: PlayniteRow) => !r.match;

export function filterRows(rows: PlayniteRow[], f: Filters): PlayniteRow[] {
  const t = f.q.trim().toLowerCase();
  return rows
    .filter((r) => {
      if (!pickable(r) && !f.tracked) return false;
      if (r.hidden && !f.hidden) return false;
      if (f.library && !(f.library === "No library" ? r.sources.length === 0 : r.sources.includes(f.library))) return false;
      return !t || r.title.toLowerCase().includes(t);
    })
    .sort((a, b) => a.title.localeCompare(b.title));
}

/** New games that aren't hidden in the file, plus tracked games with something to fill in. */
export const defaultSelection = (rows: PlayniteRow[]): Set<string> => new Set(rows.filter((r) => pickable(r) && !(r.hidden && isNew(r))).map((r) => r.key));

export const platformFor = (r: PlayniteRow, mode: PlatformMode): string | null => (mode === "suggested" ? r.platform : mode || null);

/** The platform sent for a row. A default platform never fills a game you already have; a new game with none in the file gets it. */
function sentPlatform(r: PlayniteRow, mode: PlatformMode, preferred: string | null): string | null {
  if (preferred && r.match && mode === preferred) return r.platform;
  if (preferred && !r.match && mode === "suggested") return r.platform ?? preferred;
  return platformFor(r, mode);
}

export function applyBody(rows: PlayniteRow[], selected: Set<string>, actions: Map<string, PlayniteAction>, mode: PlatformMode, preferred: string | null = null) {
  return {
    rows: rows
      .filter((r) => selected.has(r.key) && pickable(r))
      .map((r) => ({
        title: r.title,
        steamAppId: r.steamAppId,
        playtimeMin: r.playtimeMin,
        action: r.match ? ("backlog" as const) : (actions.get(r.key) ?? "backlog"),
        platform: sentPlatform(r, mode, preferred),
        releaseYear: r.releaseYear,
        completedOn: r.lastActivity,
      })),
  };
}

export function counts(rows: PlayniteRow[], selected: Set<string>) {
  let add = 0;
  let fill = 0;
  for (const r of rows) {
    if (!selected.has(r.key) || !pickable(r)) continue;
    if (r.match) fill++;
    else add++;
  }
  return { add, fill };
}

export const withKeys = (sel: Set<string>, keys: string[], on: boolean): Set<string> => {
  const n = new Set(sel);
  for (const k of keys) (on ? n.add(k) : n.delete(k));
  return n;
};
