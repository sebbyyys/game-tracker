/** The pure rules behind a new install's first day: the Get started card and the empty pages. */
import type { Counts, Dashboard, SetupStep, SetupView } from "./types.ts";

/** Every step that matters is done; optional ones don't count. */
export const allDone = (steps: SetupStep[]) => steps.every((s) => s.done || s.optional);

/** Which example games start ticked for clearing: the ones you haven't changed. */
export const startTicked = (examples: SetupView["examples"]) => examples.filter((g) => !g.changed).map((g) => g.id);

/** No finished game at all, ever: nothing to be behind with yet. */
export const neverFinished = (t: Dashboard["tiles"]) => t.completedAllTime.value === 0 && t.completedAllTime.completions === 0;

/** No verdict on the yearly goal: nothing finished yet, or a new install whose goal is still the one it came with. */
export const noPaceYet = (t: Dashboard["tiles"], setup: SetupView | null | undefined) =>
  neverFinished(t) || (!!setup && !setup.hidden && setup.steps.some((s) => s.id === "goal" && !s.done));

/** Nothing in the backlog to pick from (wishlist games can't be started, so they don't count). */
export const nothingToPick = (c: Counts) => c.backlog - c.wishlist <= 0;

/** Dashboard panels that only say what is on the go. */
const ON_THE_GO = new Set(["leftoff", "nowplaying", "continue"]);

/** With nothing on the go, say so once: the hero does, or else the first of the panels that would. */
export function idlePanels(shown: string[]): string[] {
  const said = shown.includes("hero") ? "hero" : shown.find((id) => ON_THE_GO.has(id));
  return shown.filter((id) => id === said || !ON_THE_GO.has(id));
}
