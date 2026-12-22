import { parseDuration, similarTitleKey } from "@gt/core";

/** Logging time by typing in search: "silksong 45m", "bg3 1h 20" or just "45m". */

export interface LogQuery {
  minutes: number;
  /** What is left once the time is taken out: the game, or "" for any game being played. */
  rest: string;
  /** The time was a plain number of minutes ("silksong 45"), which could just as well be part of a title. */
  bare: boolean;
}

/** One sitting can't be longer than a day. */
const DAY_MIN = 24 * 60;
const WITH_UNIT = /^(?:\d+(?:[.,]\d+)?\s*(?:h|hr|hrs|hour|hours)(?:\s*\d+\s*(?:m|min|mins|minute|minutes)?)?|\d+\s*(?:m|min|mins|minute|minutes)|\d{1,2}:[0-5]\d)$/;

/** Minutes, if these words are a time with a unit or in h:mm, as the duration fields read it. */
function timed(words: string): number | null {
  let s = words.replace(/^\+/, "");
  if (!WITH_UNIT.test(s)) return null;
  s = s.replace(/(h|hr|hrs|hour|hours)\s*(\d+)$/, "$1 $2m"); // "1h 20"
  const d = parseDuration(s);
  return d.ok ? d.minutes : null;
}

export function parseLog(raw: string): LogQuery | null {
  const words = raw.trim().toLowerCase().replace(/^log(\s+|$)/, "").split(/\s+/).filter(Boolean);
  const n = words.length;
  const found = (minutes: number, rest: string[], bare: boolean) => (minutes > 0 && minutes <= DAY_MIN ? { minutes, rest: rest.join(" "), bare } : null);
  // The longest run of words that reads as a time, at the end first and then at the start.
  for (let k = Math.min(4, n); k > 0; k--) {
    const end = timed(words.slice(n - k).join(" "));
    if (end != null) return found(end, words.slice(0, n - k), false);
    const start = timed(words.slice(0, k).join(" "));
    if (start != null) return found(start, words.slice(k), false);
  }
  // A plain number counts only beside a game's name, and from 5 up: "portal 2" and "2077" are titles.
  if (n < 2) return null;
  const plain = (w: string) => (/^\+?\d{1,3}$/.test(w) && Number(w) >= 5 ? Number(w) : null);
  const last = plain(words[n - 1]!);
  if (last != null) return found(last, words.slice(0, -1), true);
  const first = plain(words[0]!);
  return first == null ? null : found(first, words.slice(1), true);
}

const ROMAN: Record<string, string> = { ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9", x: "10" };
const wordsOf = (s: string) => similarTitleKey(s.replace(/['’]/g, "")).split(" ").filter(Boolean);
const arabic = (words: string[]) => words.map((w) => ROMAN[w] ?? w);

/** Loose title matching: word starts ("hollow silk"), run together ("eldenring") or initials ("bg3", "hk"). */
export function titleMatches(title: string, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle && title.toLowerCase().includes(needle)) return true;
  const typed = wordsOf(query);
  if (!typed.length) return false;
  const words = wordsOf(title);
  return [
    [words, typed],
    [arabic(words), arabic(typed)],
  ].some(([t, q]) => {
    const joined = q!.join("");
    const initials = t!.map((w) => (/^\d+$/.test(w) ? w : w[0])).join("");
    return q!.every((w) => t!.some((x) => x.startsWith(w))) || (joined.length >= 3 && t!.join("").includes(joined)) || (joined.length >= 2 && initials.startsWith(joined));
  });
}

/** Every number in the title was typed too. Without it, "fallout 76" would read as 76 minutes of Fallout 4. */
function numbersNamed(title: string, query: string): boolean {
  const typed = arabic(wordsOf(query)).join(" ");
  return arabic(wordsOf(title)).every((w) => !/^\d+$/.test(w) || typed.includes(w));
}

export interface LogOffers<T> {
  minutes: number;
  /** From a plain number, so the text may yet be a title: keep offering to add it as a game. */
  bare: boolean;
  targets: T[];
  /** List them above the games. Off when the whole text also finds a game by name. */
  first: boolean;
}

/**
 * The games being played that the typed time could go to. `playing` is in order of preference; `titles` is every game.
 * Games Steam keeps up to date come last.
 */
export function logOffers<T extends { title: string; synced: boolean }>(query: string, playing: readonly T[], titles: readonly string[]): LogOffers<T> | null {
  const typed = parseLog(query);
  if (!typed) return null;
  const named = titles.some((t) => titleMatches(t, query));
  if (typed.bare && named) return null;
  const matching = typed.rest ? playing.filter((g) => titleMatches(g.title, typed.rest) && (!typed.bare || numbersNamed(g.title, typed.rest))) : [...playing];
  const targets = [...matching.filter((g) => !g.synced), ...matching.filter((g) => g.synced)].slice(0, typed.rest ? 3 : 5);
  return targets.length ? { minutes: typed.minutes, bare: typed.bare, targets, first: !named } : null;
}
