/**
 * Title matching for Steam and Backloggd lookups. Pure functions, so every rule is unit-tested.
 *
 * Rules, strictest first:
 *  - exact: the normalised titles are equal ("God of War Ragnarök" = "God of War Ragnarok",
 *    "Space Marine II" = "Space Marine 2", ™/®, punctuation and case ignored);
 *  - edition: equal apart from edition words on either side ("… – Deluxe Edition", "… Remastered", "GOTY");
 *  - nothing else. A near miss gives no match rather than the wrong game's art.
 * Ties at the best rank go to the candidate whose release year equals the game's (±1 when none is exact),
 * then to the source's own order (its relevance ranking).
 */

const ROMAN: Record<string, string> = { ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9", x: "10" };

/** Words that only name an edition of the same game. */
const EDITION_WORDS = new Set([
  "edition",
  "deluxe",
  "complete",
  "definitive",
  "ultimate",
  "gold",
  "goty",
  "game",
  "of",
  "the",
  "year",
  "enhanced",
  "remastered",
  "remaster",
  "directors",
  "cut",
  "special",
  "standard",
  "anniversary",
  "hd",
  "digital",
  "launch",
  // Re-release names Steam lists the game under ("BioShock Infinite: Legacy Edition", "Bully: Scholarship
  // Edition", "Catherine Classic", "Disco Elysium - The Final Cut", "Final Fantasy XV Windows Edition",
  // "Just Cause 4 Reloaded", "Killer is Dead - Nightmare Edition").
  "legacy",
  "scholarship",
  "classic",
  "final",
  "windows",
  "pc",
  "reloaded",
  "nightmare",
]);

/** Lowercase ASCII words: diacritics, ™®©, apostrophes and punctuation removed; roman numerals II–X as digits. */
export function normalizeTitle(s: string): string {
  return s
    .replace(/[\u2122\u00ae\u00a9\u2120]/g, "") // ™®©℠, before NFKD (which spells ™ as "TM")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((w) => ROMAN[w] ?? w)
    .join(" ");
}

/**
 * A plainer search query to retry with when the exact title finds nothing: accents and ™ removed, colons and dashes
 * as spaces ("God of War: Ragnarök" → "God of War Ragnarok"). Null when it would be the same query.
 */
export function plainQuery(title: string): string | null {
  const q = title
    .replace(/[\u2122\u00ae\u00a9\u2120]/g, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[:\u2013\u2014]|\s-\s/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return q && q !== title.trim() ? q : null;
}

/** "Dead Space (2008)" → { name: "Dead Space", year: 2008 }. */
export function splitYearSuffix(name: string): { name: string; year: number | null } {
  const m = /^(.*\S)\s*\((19|20)(\d{2})\)\s*$/.exec(name);
  return m ? { name: m[1]!, year: Number(`${m[2]}${m[3]}`) } : { name, year: null };
}

export type MatchRank = "exact" | "edition";

/** How a candidate title relates to the wanted one, or null for no match. */
export function rankTitle(wanted: string, candidate: string): MatchRank | null {
  const a = normalizeTitle(wanted);
  const b = normalizeTitle(candidate);
  if (!a || !b) return null;
  if (a === b) return "exact";
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (!longer.startsWith(`${shorter} `)) return null;
  const extra = longer.slice(shorter.length + 1).split(" ");
  return extra.every((w) => EDITION_WORDS.has(w)) ? "edition" : null;
}

export interface Candidate<T> {
  item: T;
  title: string;
  /** Known release year, if the source gives one (Backloggd always, Steam via a suffix or a details lookup). */
  year: number | null;
}

/**
 * Best candidate for `title`, or null. Candidates stay in source order. `year` is the game's release year, if known.
 */
export function pickBest<T>(title: string, year: number | null, candidates: Candidate<T>[]): Candidate<T> | null {
  for (const rank of ["exact", "edition"] as const) {
    const atRank = candidates.filter((c) => rankTitle(title, c.title) === rank);
    if (atRank.length > 0) return byYearOrFirst(atRank, year);
  }
  return null;
}

function byYearOrFirst<T>(list: Candidate<T>[], year: number | null): Candidate<T> {
  if (year != null) {
    const same = list.find((c) => c.year === year);
    if (same) return same;
    const near = list.find((c) => c.year != null && Math.abs(c.year - year) <= 1);
    if (near) return near;
    // Candidates with an unknown year beat ones that clearly differ (e.g. a remake vs the original).
    const unknown = list.find((c) => c.year == null);
    if (unknown) return unknown;
  }
  return list[0]!;
}

/** Steam store dates look like "27 Jan, 2023", "Jan 27, 2023" or "Q3 2026". */
export function yearFromSteamDate(date: string | undefined | null): number | null {
  const m = date ? /\b(19|20)\d{2}\b/.exec(date) : null;
  return m ? Number(m[0]) : null;
}
