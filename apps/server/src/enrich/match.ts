/**
 * Title matching for Steam and Backloggd lookups. Pure functions, so every rule is unit-tested.
 *
 * Rules, strictest first:
 *  - exact: the normalised titles are equal ("God of War Ragnarök" = "God of War Ragnarok",
 *    "Space Marine II" = "Space Marine 2", ™/®, punctuation and case ignored);
 *  - edition: equal apart from edition words on either side ("… – Deluxe Edition", "… Remastered", "GOTY");
 *  - subtitle (only when no exact/edition match): the candidate is the title plus ": …" or " - …" and extra words
 *    ("Destroy All Humans! 2" = "Destroy All Humans! 2 - Reprobed"). Needs a title of 3+ words or one with a digit, an
 *    extra part that doesn't start with a number (a sequel), and exactly one such candidate (or one for the game's year);
 *  - base edition: for "X: Y" the candidate is X plus edition words ("Devil May Cry 3: Dante's Awakening" =
 *    "Devil May Cry 3 Special Edition"), with the same guard on X;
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
  return expandAbbreviations(s)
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
    .join(" ")
    .replace(/^the (?=\S)/, ""); // "The Amazing Spider-Man 2" = "Amazing Spider-Man 2"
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

/** "Deadpool" or "Hollow Knight" are too short to trust with a subtitle; "Destroy All Humans! 2" or 3+ words are fine. */
function longEnough(normalized: string): boolean {
  return normalized.split(" ").length >= 3 || /\d/.test(normalized);
}

/** Candidate is the wanted title plus a ": …" / " - …" subtitle whose first word isn't a number. */
export function isSubtitleOf(wanted: string, candidate: string): boolean {
  const a = normalizeTitle(wanted);
  if (!a || !longEnough(a)) return false;
  const m = /^(.+?)\s*(?::|\s[-\u2013\u2014]\s)\s*(\S.*)$/.exec(candidate.trim());
  if (!m || normalizeTitle(m[1]!) !== a) return false;
  return !/^\d/.test(normalizeTitle(m[2]!));
}

/** "Devil May Cry 3: Dante's Awakening" → "Devil May Cry 3"; null without a colon or dash subtitle. */
export function titleBeforeSubtitle(title: string): string | null {
  const m = /^(.+?)\s*(?::|\s[-\u2013\u2014]\s)\s*\S/.exec(title.trim());
  return m && normalizeTitle(m[1]!) ? m[1]!.trim() : null;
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
export function pickBest<T>(title: string, year: number | null, candidates: Candidate<T>[], opts: { baseEdition?: boolean } = {}): Candidate<T> | null {
  for (const rank of ["exact", "edition"] as const) {
    const atRank = candidates.filter((c) => rankTitle(title, c.title) === rank);
    if (atRank.length > 0) return byYearOrFirst(atRank, year);
  }
  // Subtitle: only when unambiguous (one candidate, or one for the game's release year).
  const sub = candidates.filter((c) => isSubtitleOf(title, c.title));
  if (sub.length === 1) return sub[0]!;
  // Steam lists the add-ons of the match as further subtitles ("… - Reprobed", "… - Reprobed: Skin Pack", "… - Reprobed
  // Demo"): when one subtitle candidate is the stem of all the others, it is the game itself.
  if (sub.length > 1) {
    const sorted = [...sub].sort((x, y) => normalizeTitle(x.title).length - normalizeTitle(y.title).length);
    const stem = normalizeTitle(sorted[0]!.title);
    if (sorted.slice(1).every((c) => normalizeTitle(c.title).startsWith(`${stem} `))) return sorted[0]!;
  }
  if (sub.length > 1 && year != null) {
    const same = sub.filter((c) => c.year === year);
    if (same.length === 1) return same[0]!;
  }
  if (sub.length > 0) return null;
  // Base edition: "X: Y" with no match → a candidate that is X plus edition words only.
  const base = opts.baseEdition === false ? null : titleBeforeSubtitle(title);
  if (base && longEnough(normalizeTitle(base))) {
    const ed = candidates.filter((c) => rankTitle(base, c.title) === "edition");
    if (ed.length === 1) return ed[0]!;
    if (ed.length > 1 && year != null) {
      const same = ed.filter((c) => c.year === year);
      if (same.length === 1) return same[0]!;
    }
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

/**
 * Shorthand people type for series names. Case-sensitive and whole-word on purpose: "FF" only counts when a number or
 * roman numeral follows ("FF7", "FF VII"), so ordinary titles are left alone.
 */
const ABBREVIATIONS: [RegExp, string][] = [
  [/\bGTA\b/g, "Grand Theft Auto"],
  [/\bRDR(?![A-Za-z])/g, "Red Dead Redemption "],
  [/\bCoD\b/g, "Call of Duty"],
  [/\bMGS\b/g, "Metal Gear Solid"],
  [/\bFF(?=\s*(?:\d+|[IVX]{1,5})(?![A-Za-z]))/g, "Final Fantasy "],
  [/\bKH(?![A-Za-z])/g, "Kingdom Hearts "],
  [/\bTES\b/g, "The Elder Scrolls"],
];

/** "GTA IV" → "Grand Theft Auto IV", "RDR2" → "Red Dead Redemption 2", so shorthand titles still find their game. */
export function expandAbbreviations(title: string): string {
  let out = title;
  for (const [re, full] of ABBREVIATIONS) out = out.replace(re, full);
  return out === title ? title : out.replace(/\s+/g, " ").trim();
}

/**
 * The library game this title is an add-on of: the title starts with that game's title followed by ":" or " -"
 * ("GTA IV: The Lost and Damned" → "Grand Theft Auto IV", "Resident Evil Village: Shadows of Rose" →
 * "Resident Evil Village"). The longest matching base wins; a title is never its own base.
 */
export function findBaseGame<T extends { title: string }>(title: string, bases: T[]): T | null {
  const full = expandAbbreviations(title).trim();
  const heads: string[] = [];
  const sep = /\s*(?::|\s[-\u2013\u2014]\s)/g;
  for (let m = sep.exec(full); m; m = sep.exec(full)) heads.push(normalizeTitle(full.slice(0, m.index)));
  const own = normalizeTitle(full);
  let best: T | null = null;
  let bestLen = 0;
  for (const b of bases) {
    const nb = normalizeTitle(expandAbbreviations(b.title));
    if (!nb || nb === own || !heads.includes(nb)) continue;
    if (nb.length > bestLen) {
      best = b;
      bestLen = nb.length;
    }
  }
  return best;
}
