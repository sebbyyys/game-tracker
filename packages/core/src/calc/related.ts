/**
 * Related games: others in your library from the same series, or by the same developer. Pure, so every rule is
 * unit-tested. Information only.
 */
import { EDITION_WORDS } from "../titles.ts";
import type { Game } from "../types.ts";

/** What matching and ordering need from a game. */
export type RelatedCandidate = Pick<Game, "id" | "title" | "status" | "owned" | "releaseYear" | "developers" | "series">;

export interface RelatedGroup<T> {
  /** The series or developer the games share; null when there is nothing to name (matched by title alone, or no games). */
  name: string | null;
  games: T[];
}

/** Edition words that are part of plenty of titles ("Hogwarts Legacy"): a tail needs one of these to be an edition. */
const EDITION_MARKS = new Set(["edition", "remastered", "remaster", "goty", "definitive", "deluxe", "ultimate", "complete", "enhanced", "hd", "directors"]);
const ROMAN_NUMERAL = /^x{0,3}(ix|iv|v?i{0,3})$/;
const isNumber = (word: string): boolean => /^\d+$/.test(word) || ROMAN_NUMERAL.test(word);

const words = (s: string): string[] =>
  s
    .replace(/[\u2122\u00ae\u00a9\u2120'\u2019`]/g, "") // before NFKD, which spells ™ as "TM"
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("en")
    .replace(/&/g, " and ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** How many words are left after cutting the edition words off the end ("… Game of the Year Edition"). */
function withoutEdition(list: string[]): number {
  let i = list.length;
  while (i > 0 && EDITION_WORDS.has(list[i - 1]!)) i--;
  const tail = list.slice(i);
  return tail.some((w) => EDITION_MARKS.has(w)) || tail.join(" ").endsWith("of the year") ? i : list.length;
}

/**
 * The part of a title a series shares: what stands before ":" or " - ", without edition words and a trailing number.
 * "The Witcher 3: Wild Hunt" and "The Witcher 2: Assassins of Kings" are both "witcher". Null when fewer than four
 * letters are left, which says too little. Keys only ever match when they are equal.
 */
export function seriesKey(title: string): string | null {
  const head = title.split(/:|\s[-–—]\s/)[0]!;
  const list = words(head);
  if (list[0] === "the") list.shift();
  for (;;) {
    const length = list.length;
    list.length = withoutEdition(list);
    if (list.length && isNumber(list.at(-1)!)) list.pop();
    if (list.length === length) break;
  }
  const key = list.join(" ");
  return (key.match(/\p{L}/gu)?.length ?? 0) >= 4 ? key : null;
}

const COMPANY_ENDINGS = new Set(["inc", "incorporated", "ltd", "limited", "llc", "gmbh", "sa", "sl", "srl", "sro", "co", "corp", "corporation", "plc", "ab", "ag", "bv", "oy", "kk", "pty"]);
const ending = (word: string): string => word.replace(/[.,()]/g, "").toLowerCase();

/** A studio's name without company endings: "FromSoftware, Inc." is "FromSoftware". */
export function studioName(name: string): string {
  const list = name.trim().split(/\s+|,/).filter(Boolean);
  while (list.length > 1 && COMPANY_ENDINGS.has(ending(list.at(-1)!))) list.pop();
  return list.join(" ");
}

const studioKey = (name: string): string => studioName(name).toLocaleLowerCase("en");
const lower = (s: string): string => s.trim().toLocaleLowerCase("en");

/** Backlog you own, wishlist, now playing, completed. */
const rank = (g: Pick<Game, "status" | "owned">): number => (g.status === "backlog" ? (g.owned ? 0 : 1) : g.status === "playing" ? 2 : 3);
const byOrder = (a: RelatedCandidate, b: RelatedCandidate): number =>
  rank(a) - rank(b) || (a.releaseYear ?? Infinity) - (b.releaseYear ?? Infinity) || a.title.localeCompare(b.title, "en") || a.id - b.id;

/** The games related to `game`. One under "same series" is not repeated under its developer. */
export function relatedGames<T extends RelatedCandidate>(game: RelatedCandidate, library: readonly T[]): { series: RelatedGroup<T>; developer: RelatedGroup<T> } {
  const others = library.filter((g) => g.id !== game.id);
  const names = new Set((game.series ?? []).map(lower));
  const key = seriesKey(game.title);
  const series = others.filter((g) => (g.series ?? []).some((s) => names.has(lower(s))) || (key != null && seriesKey(g.title) === key)).sort(byOrder);
  const seriesName = (game.series ?? []).find((n) => series.some((g) => (g.series ?? []).some((s) => lower(s) === lower(n)))) ?? null;

  const taken = new Set(series.map((g) => g.id));
  const studios = new Set((game.developers ?? []).map(studioKey));
  const developer = others.filter((g) => !taken.has(g.id) && (g.developers ?? []).some((d) => studios.has(studioKey(d)))).sort(byOrder);
  const shared = (game.developers ?? []).filter((n) => developer.some((g) => (g.developers ?? []).some((d) => studioKey(d) === studioKey(n)))).map(studioName);

  return { series: { name: seriesName, games: series }, developer: { name: shared.length ? [...new Set(shared)].join(" and ") : null, games: developer } };
}
