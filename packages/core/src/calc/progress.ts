/**
 * "Progress towards game length": % done, time left and estimated finishes, all worked out from How Long to Beat.
 * Off unless switched on in Settings. Anything that would show one of them asks `showsProgress` first; with it off the
 * game's length is only written as plain text (`runLengthText`), never held against the time played.
 */
import { formatDuration } from "../durations.ts";
import type { Game, Playthrough, Settings } from "../types.ts";

export const showsProgress = (settings: Pick<Settings, "playing"> | null | undefined): boolean => settings?.playing?.showProgress === true;

export interface GameLengths {
  main: number | null;
  extra?: number | null;
  full?: number | null;
}

/** "About 14h 25m to beat": the main story, else with extras, else 100%. Null when no length is known. */
export function lengthText({ main, extra, full }: GameLengths): string | null {
  if (main) return `About ${formatDuration(main)} to beat`;
  if (extra) return `About ${formatDuration(extra)} with extras`;
  if (full) return `About ${formatDuration(full)} for 100%`;
  return null;
}

type RunTimes = Partial<Pick<Playthrough, "hltbMainMin" | "hltbExtraMin" | "hltb100Min">>;
type GameTimes = Pick<Game, "hltbMainMin" | "hltb100Min" | "ongoing"> & { hltbExtraMin?: number | null };

/** The length of the game a run is playing (the run's own times first). Null for ongoing games, which have no end. */
export function runLengthText(pt: RunTimes, game: GameTimes): string | null {
  if (game.ongoing) return null;
  return lengthText({ main: pt.hltbMainMin ?? game.hltbMainMin, extra: pt.hltbExtraMin ?? game.hltbExtraMin, full: pt.hltb100Min ?? game.hltb100Min });
}
