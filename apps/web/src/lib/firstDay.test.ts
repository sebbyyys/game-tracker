import { describe, expect, it } from "vitest";
import { allDone, idlePanels, neverFinished, noPaceYet, nothingToPick, startTicked } from "./firstDay.ts";
import type { Counts, Dashboard } from "./types.ts";

const step = (done: boolean, optional = false) => ({ id: "games" as const, done, optional });

const tiles = (value: number, completions: number) => ({ completedAllTime: { value, completions } }) as Dashboard["tiles"];

describe("first day", () => {
  it("is done when every step that isn't optional is", () => {
    expect(allDone([step(true), step(false, true)])).toBe(true);
    expect(allDone([step(true), step(false)])).toBe(false);
  });

  it("ticks only the example games you haven't changed", () => {
    const examples = [
      { id: 1, title: "Zz one", changed: false },
      { id: 2, title: "Zz two", changed: true },
    ];
    expect(startTicked(examples)).toEqual([1]);
  });

  it("knows a tracker that has never had a finished game", () => {
    expect(neverFinished(tiles(0, 0))).toBe(true);
    expect(neverFinished(tiles(2, 3))).toBe(false);
  });

  it("gives no verdict on a goal you haven't set yet", () => {
    const setup = (done: boolean, hidden = false) => ({ hidden, steps: [{ id: "goal" as const, done, optional: false }], examples: [], exampleLookupIds: [] });
    expect(noPaceYet(tiles(0, 0), null)).toBe(true);
    expect(noPaceYet(tiles(2, 3), null)).toBe(false);
    expect(noPaceYet(tiles(2, 3), undefined)).toBe(false);
    expect(noPaceYet(tiles(2, 3), setup(false))).toBe(true);
    expect(noPaceYet(tiles(2, 3), setup(true))).toBe(false);
    expect(noPaceYet(tiles(2, 3), setup(false, true))).toBe(false);
  });

  it("does not count wishlist games as something to pick", () => {
    const counts = (backlog: number, wishlist: number) => ({ backlog, wishlist }) as Counts;
    expect(nothingToPick(counts(0, 0))).toBe(true);
    expect(nothingToPick(counts(2, 2))).toBe(true);
    expect(nothingToPick(counts(3, 2))).toBe(false);
  });

  it("says nothing is on the go once", () => {
    expect(idlePanels(["hero", "leftoff", "nowplaying", "goal"])).toEqual(["hero", "goal"]);
    expect(idlePanels(["nowplaying", "goal", "continue"])).toEqual(["nowplaying", "goal"]);
    expect(idlePanels(["goal"])).toEqual(["goal"]);
  });
});
