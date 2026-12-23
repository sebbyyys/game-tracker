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

export interface GameLength {
  min: number;
  /** Which of How Long to Beat's times this is. */
  of: "main story" | "with extras" | "100%";
}

/** The one length to show for a game: the main story, else with extras, else 100%. Null when none is known. */
export function gameLength({ main, extra, full }: GameLengths): GameLength | null {
  if (main) return { min: main, of: "main story" };
  if (extra) return { min: extra, of: "with extras" };
  if (full) return { min: full, of: "100%" };
  return null;
}

/** "About 14h 25m to beat". */
export function lengthText(lengths: GameLengths): string | null {
  const l = gameLength(lengths);
  if (!l) return null;
  return `About ${formatDuration(l.min)} ${l.of === "main story" ? "to beat" : l.of === "100%" ? "for 100%" : "with extras"}`;
}

type RunTimes = Partial<Pick<Playthrough, "hltbMainMin" | "hltbExtraMin" | "hltb100Min">>;
type GameTimes = Pick<Game, "hltbMainMin" | "hltb100Min" | "ongoing"> & { hltbExtraMin?: number | null };

const runTimes = (pt: RunTimes, game: GameTimes): GameLengths => ({ main: pt.hltbMainMin ?? game.hltbMainMin, extra: pt.hltbExtraMin ?? game.hltbExtraMin, full: pt.hltb100Min ?? game.hltb100Min });

/** The length of the game a run is playing (the run's own times first). Null for ongoing games, which have no end. */
export const runLength = (pt: RunTimes, game: GameTimes): GameLength | null => (game.ongoing ? null : gameLength(runTimes(pt, game)));
export const runLengthText = (pt: RunTimes, game: GameTimes): string | null => (game.ongoing ? null : lengthText(runTimes(pt, game)));
