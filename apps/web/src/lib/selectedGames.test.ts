import { describe, expect, it } from "vitest";
import { publishSelection, selectionWith } from "./selectedGames.ts";

describe("the selection the bars publish", () => {
  it("is given whole for a game in it, once each and in order", () => {
    const clear = publishSelection("a", [3, 1, 3, 2]);
    expect(selectionWith(2)).toEqual([3, 1, 2]);
    expect(selectionWith(9)).toBeNull();
    publishSelection("a", [4]); // the same bar, ticked differently
    expect(selectionWith(2)).toBeNull();
    clear();
    expect(selectionWith(4)).toBeNull();
  });

  it("lets a bar take down only its own", () => {
    const old = publishSelection("old", [1, 2]);
    const next = publishSelection("next", [5, 6]); // two bars swapping over
    old();
    expect(selectionWith(5)).toEqual([5, 6]);
    expect(selectionWith(1)).toBeNull();
    next();
  });
});
