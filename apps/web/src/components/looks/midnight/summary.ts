import { formatDuration, pluralize } from "@gt/core";

/** One plain sentence about where things stand, for the line under Midnight's hero. */
export interface SummaryInput {
  year: number;
  /** Games to finish this year; 0 when there is no goal. */
  goal: number;
  done: number;
  /** The game on the go that is nearest its end, when there is one worth naming. */
  closest: { id: number; title: string; leftMin: number } | null;
  /** The game last played, named instead when progress towards game length is off. */
  recent?: { id: number; title: string } | null;
  playing: number;
  backlog: number;
  /** Every game the app knows: owned, finished and wished for. */
  total: number;
}

/** `before` + the game (a link) + `after`; `game` is null when no game is named. */
export interface Summary {
  before: string;
  game: { id: number; title: string } | null;
  after: string;
}

export function summarise({ year, goal, done, closest, recent, playing, backlog, total }: SummaryInput): Summary {
  const plain = (before: string): Summary => ({ before, game: null, after: "" });
  if (total === 0 && playing === 0) return plain("Nothing here yet. Add your first game to get started.");
  const lead =
    goal > 0
      ? goal > done
        ? `${goal - done} more ${goal - done === 1 ? "finish makes" : "finishes make"} your ${goal} for ${year}`
        : `You've reached your goal of ${pluralize(goal, "game")} for ${year}`
      : done > 0
        ? `${pluralize(done, "game")} finished in ${year}`
        : "";
  if (closest) {
    const after = ` is ${formatDuration(closest.leftMin)} from the end.`;
    return { before: lead ? `${lead}, and ` : "", game: { id: closest.id, title: closest.title }, after };
  }
  if (recent) return { before: lead ? `${lead}, and you last played ` : "You last played ", game: recent, after: "." };
  if (lead) return plain(`${lead}.`);
  if (playing > 0) return plain(`${pluralize(playing, "game")} on the go.`);
  return plain(backlog > 0 ? `Nothing on the go, and ${pluralize(backlog, "game")} waiting in your backlog.` : "Nothing on the go.");
}
