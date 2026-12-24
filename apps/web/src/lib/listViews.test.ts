import { describe, expect, it } from "vitest";
import { countOn } from "./listViews.ts";

describe("lists", () => {
  it("counts how many of the chosen games a list has", () => {
    expect(countOn([1, 2, 3], [3, 4, 1])).toBe(2);
    expect(countOn([], [1])).toBe(0);
    expect(countOn([1], [])).toBe(0);
  });
});
