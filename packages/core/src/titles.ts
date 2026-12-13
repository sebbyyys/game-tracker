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
