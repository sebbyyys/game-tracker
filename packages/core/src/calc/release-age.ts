/** How much of one year's play time went to new releases and how much to older games. */
import { yearOf } from "../dates.ts";
import type { Completion, Game, Playthrough } from "../types.ts";
import type { SessionRecord } from "./wrapped.ts";

export type ReleaseAgeId = "new" | "recent" | "older" | "classic" | "unknown";

export interface ReleaseAgeGroup {
  id: ReleaseAgeId;
  label: string;
  minutes: number;
}

export interface ReleaseAgeSplit {
  year: number;
  /** All play time that belongs to the year, in minutes. */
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

export interface ReleaseAgeData {
  games: readonly Pick<Game, "id" | "releaseYear" | "releaseDate">[];
  playthroughs: readonly Pick<Playthrough, "id" | "gameId" | "playedMin" | "clockStartMin" | "startedOn" | "lastPlayedOn" | "endedOn">[];
  completions: readonly Pick<Completion, "gameId" | "playthroughId" | "playedMin" | "completedOn">[];
}

/**
 * The play time of `year`, split by how old each game was then: logged sessions on their own day, plus the hours a run
 * only has as a total. Those have no day, so they count in the year the run was finished, else ended or last played.
 * Time that was logged is never counted twice. Deleted games are left out.
 */
export function releaseAgeSplit(data: ReleaseAgeData, sessions: readonly (SessionRecord & { playthroughId?: number | null })[], year: number): ReleaseAgeSplit {
  const games = new Map(data.games.map((g) => [g.id, g]));
  const minutes: Record<ReleaseAgeId, number> = { new: 0, recent: 0, older: 0, classic: 0, unknown: 0 };
  let total = 0;
  const add = (gameId: number, min: number, on: string | null) => {
    const game = games.get(gameId);
    if (!game || min <= 0 || !on || yearOf(on) !== year) return;
    minutes[groupOf(game, year)] += min;
    total += min;
  };

  const logged = new Map<number, number>();
  for (const s of sessions) {
    add(s.gameId, s.minutes, s.playedOn);
    if (s.playthroughId != null) logged.set(s.playthroughId, (logged.get(s.playthroughId) ?? 0) + s.minutes);
  }
  const finished = new Set<number>();
  for (const c of data.completions) {
    if (c.playthroughId != null && c.playedMin != null) finished.add(c.playthroughId);
    add(c.gameId, (c.playedMin ?? 0) - (c.playthroughId != null ? (logged.get(c.playthroughId) ?? 0) : 0), c.completedOn);
  }
  for (const p of data.playthroughs) {
    if (!finished.has(p.id)) add(p.gameId, p.playedMin - p.clockStartMin - (logged.get(p.id) ?? 0), p.endedOn ?? p.lastPlayedOn ?? p.startedOn);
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
