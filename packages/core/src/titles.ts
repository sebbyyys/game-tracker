/**
 * Normalised title key for exact-duplicate detection.
 * Case, surrounding whitespace and repeated inner whitespace are ignored; punctuation and accents are kept,
 * so "God of War Ragnarok" and "God of War: Ragnarök" stay distinct (see `similarTitleKey` for fuzzy matching).
 */
export function titleKey(title: string): string {
  return title.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
}

/** Loose key for *suggesting* possible duplicates: strips accents and punctuation. Never used to merge silently. */
export function similarTitleKey(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("en")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Words that only name an edition of the same game. */
export const EDITION_WORDS: ReadonlySet<string> = new Set([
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
