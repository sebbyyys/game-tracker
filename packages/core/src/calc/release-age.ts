/** How much of one year's play time went to new releases and how much to older games. */
import { yearOf } from "../dates.ts";
import type { Game } from "../types.ts";
import type { SessionRecord } from "./wrapped.ts";

export type ReleaseAgeId = "new" | "recent" | "older" | "classic" | "unknown";

export interface ReleaseAgeGroup {
  id: ReleaseAgeId;
  label: string;
  minutes: number;
}

export interface ReleaseAgeSplit {
  year: number;
  /** All logged play time in the year, in minutes. */
  total: number;
  /** Newest first. "No release year" is there only when it has time. */
  groups: ReleaseAgeGroup[];
}

const LABELS: Record<ReleaseAgeId, string> = {
  new: "Out that year",
  recent: "1 to 2 years old",
  older: "3 to 9 years old",
  classic: "10 years or older",
  unknown: "No release year",
};

/** A game's age in the year it was played. Released after that year counts as out that year (early access). */
function groupOf(game: Pick<Game, "releaseYear" | "releaseDate">, year: number): ReleaseAgeId {
  const released = game.releaseYear ?? (game.releaseDate ? yearOf(game.releaseDate) : null);
  if (released == null) return "unknown";
  const age = year - released;
  return age <= 0 ? "new" : age <= 2 ? "recent" : age <= 9 ? "older" : "classic";
}

/** Logged sessions of `year`, split by how old each game was then. Sessions of deleted games are left out. */
export function releaseAgeSplit(data: { games: readonly Pick<Game, "id" | "releaseYear" | "releaseDate">[] }, sessions: readonly SessionRecord[], year: number): ReleaseAgeSplit {
  const games = new Map(data.games.map((g) => [g.id, g]));
  const minutes: Record<ReleaseAgeId, number> = { new: 0, recent: 0, older: 0, classic: 0, unknown: 0 };
  let total = 0;
  for (const s of sessions) {
    const game = games.get(s.gameId);
    if (!game || s.minutes <= 0 || yearOf(s.playedOn) !== year) continue;
    minutes[groupOf(game, year)] += s.minutes;
    total += s.minutes;
  }
  const groups = (Object.keys(LABELS) as ReleaseAgeId[])
    .filter((id) => id !== "unknown" || minutes.unknown > 0)
    .map((id) => ({ id, label: LABELS[id], minutes: minutes[id] }));
  return { year, total, groups };
}

const WORDS: Record<ReleaseAgeId, string> = {
  new: "games out that year",
  recent: "games 1 to 2 years old",
  older: "games 3 to 9 years old",
  classic: "games 10 years or older",
  unknown: "games with no release year",
};

/** "Most of your 2026 play time went to games 3 to 9 years old." Null with no play time that year. */
export function releaseAgeSentence({ year, total, groups }: ReleaseAgeSplit): string | null {
  if (total <= 0) return null;
  const top = Math.max(...groups.map((g) => g.minutes));
  const leaders = groups.filter((g) => g.minutes === top).map((g) => WORDS[g.id]);
  const time = `your ${year} play time`;
  if (top === total) return `All of ${time} went to ${leaders[0]}.`;
  if (top * 2 > total) return `Most of ${time} went to ${leaders[0]}.`;
  if (leaders.length === 1) return `The biggest share of ${time} went to ${leaders[0]}.`;
  const last = leaders.pop()!;
  return `The biggest shares of ${time} went equally to ${leaders.join(", ")} and ${last}.`;
}
