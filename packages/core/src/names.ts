/** Who you played a run with: first names, as typed. Cleaned like tags. */
import { cleanList, tagKey } from "./tags.ts";
import type { Completion, Playthrough } from "./types.ts";

export const MAX_PEOPLE_PER_RUN = 20;
export const MAX_NAME_LENGTH = 40;

/** Case-insensitive identity: "Alex" and "alex" are the same person. */
export const nameKey = tagKey;

/** A run's names, cleaned. Throws a readable message for a name that's too long or too many names. */
export function normalizeNames(list: readonly string[]): string[] {
  return cleanList(list, {
    length: MAX_NAME_LENGTH,
    count: MAX_PEOPLE_PER_RUN,
    tooLong: (n) => `A name can be at most ${MAX_NAME_LENGTH} characters ("${n.slice(0, 50)}…").`,
    tooMany: `A run can have at most ${MAX_PEOPLE_PER_RUN} names.`,
  });
}

/**
 * Who a run was played with. A run with a playthrough keeps the names on it; a completion's own are used only when
 * there is no playthrough (sheet imports and hand-added completions). Every reader goes through here.
 */
export function namesOfRun(playthrough: Pick<Playthrough, "playedWith"> | null | undefined, completion: Pick<Completion, "playedWith"> | null | undefined): string[] {
  return [...((playthrough ?? completion)?.playedWith ?? [])];
}

/** {@link namesOfRun} for a completion, finding its playthrough. */
export function completionNames(completion: Pick<Completion, "playthroughId" | "playedWith">, playthroughs: readonly Pick<Playthrough, "id" | "playedWith">[]): string[] {
  const pt = completion.playthroughId === null ? null : playthroughs.find((p) => p.id === completion.playthroughId);
  return namesOfRun(pt, completion);
}

/** "With Alex", "With Alex and Sam", "With Alex, Sam and Robin"; empty when you played alone. */
export function withText(names: readonly string[] | undefined): string {
  if (!names?.length) return "";
  return `With ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`}`;
}

/** Both lists, the first one's names first, without doubles and no longer than a run allows. */
export function mergeNames(first: readonly string[] = [], second: readonly string[] = []): string[] {
  const seen = new Set<string>();
  return [...first, ...second].filter((n) => !seen.has(nameKey(n)) && !!seen.add(nameKey(n))).slice(0, MAX_PEOPLE_PER_RUN);
}

/** `from` becomes `to` (or goes, with null), keeping its place; a name that is then there twice is kept once. */
export function renameName(names: readonly string[], from: string, to: string | null): string[] {
  const key = nameKey(from);
  return mergeNames(names.flatMap((n) => (nameKey(n) !== key ? [n] : to === null ? [] : [to])));
}
