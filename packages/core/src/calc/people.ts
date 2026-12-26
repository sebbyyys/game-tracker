/** Who you play with, from the names on your runs. Pure. */
import { nameKey } from "../names.ts";
import type { Completion, Game, Playthrough } from "../types.ts";
import { buildRuns } from "./runs.ts";

export interface PersonStats {
  /** Spelled as on the run played last. */
  name: string;
  games: number;
  runs: number;
  /** The time of those runs, counted once for each person in them. */
  minutes: number;
  lastPlayedOn: string | null;
}

/** `games` are the ones not deleted. Most games first. */
export function people(games: readonly Game[], playthroughs: readonly Playthrough[], completions: readonly Completion[]): PersonStats[] {
  const by = <T extends { gameId: number }>(rows: readonly T[]) => {
    const out = new Map<number, T[]>();
    for (const r of rows) (out.get(r.gameId) ?? out.set(r.gameId, []).get(r.gameId)!).push(r);
    return out;
  };
  const pts = by(playthroughs);
  const comps = by(completions);
  const out = new Map<string, PersonStats & { seen: Set<number> }>();
  for (const game of games) {
    const mine = pts.get(game.id) ?? [];
    for (const run of buildRuns(game, mine, comps.get(game.id) ?? [])) {
      if (!run.playedWith.length) continue;
      const played = mine.find((p) => p.id === run.playthroughId)?.lastPlayedOn ?? null;
      const day = [run.endedOn, played].filter((d): d is string => d !== null).sort().at(-1) ?? run.startedOn;
      for (const name of run.playedWith) {
        const key = nameKey(name);
        const p = out.get(key) ?? { name, games: 0, runs: 0, minutes: 0, lastPlayedOn: null, seen: new Set<number>() };
        p.seen.add(game.id);
        p.games = p.seen.size;
        p.runs += 1;
        p.minutes += run.runMin ?? 0;
        if (p.lastPlayedOn === null || (day !== null && day >= p.lastPlayedOn)) {
          p.name = name;
          p.lastPlayedOn = day ?? p.lastPlayedOn;
        }
        out.set(key, p);
      }
    }
  }
  return [...out.values()]
    .map(({ seen: _seen, ...p }) => p)
    .sort((a, b) => b.games - a.games || b.minutes - a.minutes || a.name.localeCompare(b.name));
}
