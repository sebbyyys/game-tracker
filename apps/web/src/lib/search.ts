/** Ordering and "Did you mean" for the search box. Pure: no React, no requests. */

/** Those whose name starts with the text first, then those that only contain it; otherwise the order stays. */
export function startsFirst<T>(list: readonly T[], name: (item: T) => string, needle: string): T[] {
  const starts: T[] = [];
  const contains: T[] = [];
  for (const item of list) {
    const s = name(item).toLowerCase();
    if (s.startsWith(needle)) starts.push(item);
    else if (s.includes(needle)) contains.push(item);
  }
  return [...starts, ...contains];
}

/** Lower case, no accents or punctuation, so "baldurs gate" is "Baldur's Gate". */
const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\p{M}'’]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Edit distance, where swapping two neighbouring letters counts once. */
function distance(a: string, b: string): number {
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, before[j - 2]! + 1);
      next.push(d);
    }
    before = row;
    row = next;
  }
  return row[b.length]!;
}

/** How many typos a search of this length may hold. */
const allowed = (length: number) => (length < 4 ? 0 : length < 6 ? 1 : length < 11 ? 2 : 3);

/**
 * The closest names to a search that found nothing: the whole name, one of its words, or its beginning may be a few
 * typos away. Whole names rank before parts of one, then shorter names.
 */
export function didYouMean<T>(query: string, list: readonly T[], name: (item: T) => string, max = 3): T[] {
  const q = plain(query);
  if (!q) return [];
  const limit = allowed(q.length);
  // Too different in length to be within reach: not worth comparing.
  const near = (s: string) => (Math.abs(s.length - q.length) <= limit ? distance(q, s) : Infinity);
  const found: { item: T; score: number; length: number }[] = [];
  for (const item of list) {
    const full = plain(name(item));
    const parts = [...full.split(" ").filter((w) => w.length > 2), full.slice(0, q.length), full.slice(0, q.length + 1)];
    const score = Math.min(near(full), ...parts.map((p) => near(p) + 0.5));
    if (score < limit + 1) found.push({ item, score, length: full.length });
  }
  return found
    .sort((a, b) => a.score - b.score || a.length - b.length || name(a.item).localeCompare(name(b.item)))
    .slice(0, max)
    .map((f) => f.item);
}
