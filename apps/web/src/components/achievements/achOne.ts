import type { Achievement } from "../../lib/types.ts";

/** Pure helpers for the "One game" achievements view: rarity bands, filters, sorting, facts and the remembered choices per game. */

export type Band = "ultra" | "rare" | "uncommon" | "common" | "unknown";
export type OneFilter = "all" | "locked" | "unlocked" | "going";
export type OneSort = "rarest" | "common" | "recent" | "az" | "going";

export const BANDS: { id: Exclude<Band, "unknown">; label: string; range: string }[] = [
  { id: "ultra", label: "Ultra rare", range: "under 5%" },
  { id: "rare", label: "Rare", range: "5 to 20%" },
  { id: "uncommon", label: "Uncommon", range: "20 to 50%" },
  { id: "common", label: "Common", range: "over 50%" },
];
export const BAND_LABEL: Record<Band, string> = { ultra: "Ultra rare", rare: "Rare", uncommon: "Uncommon", common: "Common", unknown: "No rarity data" };

export const FILTERS: { id: OneFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "locked", label: "Locked" },
  { id: "unlocked", label: "Unlocked" },
  { id: "going", label: "Going for" },
];
export const SORTS: { id: OneSort; label: string }[] = [
  { id: "common", label: "Most common" },
  { id: "rarest", label: "Rarest" },
  { id: "recent", label: "Recently unlocked" },
  { id: "az", label: "A to Z" },
  { id: "going", label: "Going for first" },
];

export interface OneState {
  filter: OneFilter;
  sort: OneSort;
  band: Band | null;
}
/** What a game opens with the first time: everything, most common first. */
export const DEFAULT_ONE: OneState = { filter: "all", sort: "common", band: null };

export const isUnlocked = (a: Pick<Achievement, "status">) => a.status === "Unlocked";

/** Ultra rare under 5, rare 5 to under 20, uncommon 20 to under 50, common 50 and over. */
export function bandOf(pct: number | null | undefined): Band {
  if (pct == null) return "unknown";
  return pct < 5 ? "ultra" : pct < 20 ? "rare" : pct < 50 ? "uncommon" : "common";
}

/** Plain-language percentage: "2.1%", "88%". */
export const pctText = (p: number): string => `${Number.isInteger(p) ? p : p.toFixed(1)}%`;

/** What each filter chip would show: the rarity band and the search apply, the chips themselves don't. */
export function oneCounts(list: readonly Achievement[], band: OneState["band"] = null, q = ""): Record<OneFilter, number> {
  const hit = filterOne(list, { filter: "all", band }, q);
  const unlocked = hit.filter(isUnlocked).length;
  return { all: hit.length, locked: hit.length - unlocked, unlocked, going: hit.filter((a) => a.target).length };
}

export function bandCounts(list: readonly Achievement[]): { band: Band; got: number; total: number }[] {
  const out = new Map<Band, { got: number; total: number }>();
  for (const a of list) {
    const b = bandOf(a.rarityPct);
    const e = out.get(b) ?? { got: 0, total: 0 };
    e.total++;
    if (isUnlocked(a)) e.got++;
    out.set(b, e);
  }
  const order: Band[] = ["ultra", "rare", "uncommon", "common", "unknown"];
  return order.filter((b) => out.has(b) || b !== "unknown").map((b) => ({ band: b, ...(out.get(b) ?? { got: 0, total: 0 }) }));
}

/** Filter chips, rarity band and search (name and description). */
export function filterOne(list: readonly Achievement[], s: Pick<OneState, "filter" | "band">, q: string): Achievement[] {
  const needle = q.trim().toLowerCase();
  return list.filter((a) => {
    if (s.filter === "locked" && isUnlocked(a)) return false;
    if (s.filter === "unlocked" && !isUnlocked(a)) return false;
    if (s.filter === "going" && !a.target) return false;
    if (s.band && bandOf(a.rarityPct) !== s.band) return false;
    return !needle || `${a.name} ${a.description ?? ""}`.toLowerCase().includes(needle);
  });
}

const byName = (a: Achievement, b: Achievement) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id - b.id;
/** Missing rarity always sorts last, in either direction. */
const byRarity = (dir: 1 | -1) => (a: Achievement, b: Achievement) => {
  if (a.rarityPct == null || b.rarityPct == null) return a.rarityPct == null && b.rarityPct == null ? byName(a, b) : a.rarityPct == null ? 1 : -1;
  return (a.rarityPct - b.rarityPct) * dir || byName(a, b);
};
/** Newest unlock first; unlocked without a date next; locked last. */
const byRecent = (a: Achievement, b: Achievement) => {
  const rank = (x: Achievement) => (!isUnlocked(x) ? 0 : x.unlockedOn ? 2 : 1);
  if (rank(a) !== rank(b)) return rank(b) - rank(a);
  const x = a.unlockedOn ?? "";
  const y = b.unlockedOn ?? "";
  return x === y ? byName(a, b) : x < y ? 1 : -1;
};

export function sortOne(list: readonly Achievement[], sort: OneSort): Achievement[] {
  const cmp =
    sort === "rarest" ? byRarity(1) : sort === "common" ? byRarity(-1) : sort === "recent" ? byRecent : sort === "az" ? byName : (a: Achievement, b: Achievement) => Number(b.target) - Number(a.target) || byRarity(1)(a, b);
  return [...list].sort(cmp);
}

export interface OneFacts {
  /** The unlocked achievement the fewest players have. */
  rarestHave: Achievement | null;
  /** The locked achievement the most players have. */
  easiestLeft: Achievement | null;
  /** How many you have that under 5% of players have. */
  ultraHave: number;
}

export function oneFacts(list: readonly Achievement[]): OneFacts {
  const withPct = list.filter((a) => a.rarityPct != null);
  const have = withPct.filter(isUnlocked).sort(byRarity(1));
  const left = withPct.filter((a) => !isUnlocked(a)).sort(byRarity(-1));
  return { rarestHave: have[0] ?? null, easiestLeft: left[0] ?? null, ultraHave: have.filter((a) => bandOf(a.rarityPct) === "ultra").length };
}

/**
 * "18 of 42 unlocked · 43% · 4 you're going for" without the dots: one plain sentence. With `notLoaded` (only the
 * unlocked ones are known) there is no total to measure against.
 */
export function oneProgress(list: readonly Achievement[], notLoaded = false): { unlocked: number; total: number; pct: number; going: number; line: string } {
  const unlocked = list.filter(isUnlocked).length;
  const total = list.length;
  const pct = total ? Math.round((unlocked / total) * 100) : 0;
  const going = list.filter((a) => a.target).length;
  const line = notLoaded ? `${unlocked} unlocked. Locked ones not loaded yet` : `${unlocked} of ${total} unlocked, ${pct}%`;
  return { unlocked, total, pct, going, line: `${line}${going ? `, ${going} you're going for` : ""}` };
}

// --- remembered choices -------------------------------------------------------------------------------------

export const oneKey = (gameId: number) => `gt.ach.one.${gameId}`;
export const LAST_GAME_KEY = "gt.ach.one.last";

const FILTER_IDS = new Set<string>(FILTERS.map((f) => f.id));
const SORT_IDS = new Set<string>(SORTS.map((s) => s.id));
const BAND_IDS = new Set<string>(["ultra", "rare", "uncommon", "common", "unknown"]);

/** Parse what was saved for a game; anything missing or wrong falls back to the default. */
export function parseOne(raw: string | null): OneState {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<OneState> | null;
    if (!v || typeof v !== "object") return DEFAULT_ONE;
    return {
      filter: FILTER_IDS.has(v.filter as string) ? (v.filter as OneFilter) : DEFAULT_ONE.filter,
      sort: SORT_IDS.has(v.sort as string) ? (v.sort as OneSort) : DEFAULT_ONE.sort,
      band: BAND_IDS.has(v.band as string) ? (v.band as Band) : null,
    };
  } catch {
    return DEFAULT_ONE;
  }
}
export function readOne(gameId: number): OneState {
  try {
    return parseOne(localStorage.getItem(oneKey(gameId)));
  } catch {
    return DEFAULT_ONE;
  }
}
export function saveOne(gameId: number, s: OneState) {
  try {
    localStorage.setItem(oneKey(gameId), JSON.stringify(s));
  } catch {
    /* storage unavailable: the choice lasts for this visit only */
  }
}
export function readLastGame(): number | null {
  try {
    const n = Number(localStorage.getItem(LAST_GAME_KEY));
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}
export function saveLastGame(id: number) {
  try {
    localStorage.setItem(LAST_GAME_KEY, String(id));
  } catch {
    /* ignore */
  }
}

// --- hidden achievements ------------------------------------------------------------------------------------

export type DescView =
  /** Show the text as is. */
  | { kind: "text"; text: string }
  /** Hidden and still locked, text known: blurred until revealed. */
  | { kind: "spoiler"; text: string }
  /** A Steam achievement marked hidden whose description Steam does not give: "This achievement is hidden". */
  | { kind: "steamhidden" }
  /** Nothing to show (not hidden). */
  | { kind: "none" };

/** What a row's description line shows. Every row always shows one of these, so rows keep one layout. */
export const HIDDEN_BY_STEAM = "This achievement is hidden";
/** Hidden on Steam with no description to show. Hand-added achievements never get this. */
export const hiddenBySteam = (a: Pick<Achievement, "hidden" | "description" | "steamApiName">): boolean => !!a.hidden && !a.description?.trim() && a.steamApiName != null;

export function describe(a: Pick<Achievement, "hidden" | "description" | "status" | "steamApiName">, showHidden: boolean): DescView {
  const text = a.description?.trim() || null;
  if (hiddenBySteam(a)) return { kind: "steamhidden" };
  if (a.hidden && !isUnlocked(a) && text) {
    return showHidden ? { kind: "text", text } : { kind: "spoiler", text };
  }
  return text ? { kind: "text", text } : { kind: "none" };
}
