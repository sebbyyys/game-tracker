/** Tags are free-form labels on games ("co-op", "comfort", "100% later"). Stored as a plain list per game. */

export const MAX_TAGS_PER_GAME = 20;
export const MAX_TAG_LENGTH = 32;

/** Trim and collapse spaces. Empty → null. */
export function cleanTag(raw: string): string | null {
  const t = raw.replace(/\s+/g, " ").trim();
  return t === "" ? null : t;
}

/** Case-insensitive identity: "Co-op" and "co-op" are the same tag. */
export const tagKey = (t: string): string => cleanTag(t)?.toLowerCase() ?? "";

/**
 * The cleaning that tags and names share: trimmed, spaces collapsed, duplicates dropped case-insensitively (the first
 * spelling wins), order kept. Throws the given message for an entry that's too long or a list that's too long.
 */
export function cleanList(list: readonly string[], limit: { length: number; count: number; tooLong: (entry: string) => string; tooMany: string }): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const t = cleanTag(raw);
    if (t === null) continue;
    if (t.length > limit.length) throw new Error(limit.tooLong(t));
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  if (out.length > limit.count) throw new Error(limit.tooMany);
  return out;
}

/** A game's tag list, cleaned. Throws a readable message for a tag that's too long or too many tags. */
export function normalizeTags(list: readonly string[]): string[] {
  return cleanList(list, {
    length: MAX_TAG_LENGTH,
    count: MAX_TAGS_PER_GAME,
    tooLong: (t) => `Tags can be at most ${MAX_TAG_LENGTH} characters ("${t.slice(0, 40)}…").`,
    tooMany: `A game can have at most ${MAX_TAGS_PER_GAME} tags.`,
  });
}

/** Add and remove tags (case-insensitively) on a list. */
export function editTags(current: readonly string[], add: readonly string[] = [], remove: readonly string[] = []): string[] {
  const drop = new Set(remove.map(tagKey));
  return normalizeTags([...current.filter((t) => !drop.has(tagKey(t))), ...add.filter((t) => !drop.has(tagKey(t)))]);
}

/** Starter mood tags. They are ordinary tags: Pick for tonight offers them as a mood filter and the tag editor suggests them. */
export const MOOD_TAGS = ["chill", "story", "co-op", "quick"] as const;
