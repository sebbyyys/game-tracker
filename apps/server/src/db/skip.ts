/** Fields the automatic details lookup can fill, and so can be told to leave alone (games.details_skip). */
export const SKIPPABLE = ["releaseYear", "releaseDate", "genre", "platform", "hltbMainMin", "hltbExtraMin", "hltb100Min", "igdbId", "steamAppId"] as const;

const empty = (v: unknown) => v == null || (typeof v === "string" && v.trim() === "");

/** Fillable fields a user edit just cleared (had a value, now null or empty): the lookup must not put them back. */
export function clearedFields(row: Record<string, unknown>, changes: Record<string, unknown>): string[] {
  return SKIPPABLE.filter((k) => k in changes && empty(changes[k]) && !empty(row[k]));
}

/** `current` plus `add`, without duplicates. */
export const mergeSkip = (current: string[], add: readonly string[]): string[] => [...new Set([...current, ...add])];
