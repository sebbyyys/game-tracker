import { describe, expect, it } from "vitest";
import { moveInOrder, rankOrder, relativeDay } from "./achViews.ts";

const title = (id: number) => ({ 1: "Zelda", 2: "Alan Wake", 3: "Hades", 4: "Braid" })[id] ?? String(id);

describe("rankOrder", () => {
  it("puts remembered games first and new ones at the end by title", () => {
    expect(rankOrder([1, 2, 3, 4], [3, 1], title)).toEqual([3, 1, 2, 4]);
  });
  it("ignores games that no longer exist and repeats", () => {
    expect(rankOrder([1, 2], [9, 2, 2, 1], title)).toEqual([2, 1]);
  });
});

describe("moveInOrder", () => {
  it("moves within the full list", () => {
    expect(moveInOrder([1, 2, 3, 4], [1, 2, 3, 4], 0, 2)).toEqual([2, 3, 1, 4]);
  });
  it("keeps hidden games where they were", () => {
    // 2 is filtered out: moving 1 after 3 only swaps the shown slots
    expect(moveInOrder([1, 2, 3, 4], [1, 3, 4], 0, 1)).toEqual([3, 2, 1, 4]);
  });
  it("does nothing for an out-of-range move", () => {
    expect(moveInOrder([1, 2], [1, 2], 0, 5)).toEqual([1, 2]);
  });
});

describe("relativeDay", () => {
  it("reads naturally", () => {
    expect(relativeDay("2026-12-16", "2026-12-16")).toBe("today");
    expect(relativeDay("2026-12-15", "2026-12-16")).toBe("yesterday");
    expect(relativeDay("2026-12-11", "2026-12-16")).toBe("5 days ago");
    expect(relativeDay("2026-12-02", "2026-12-16")).toBe("2 weeks ago");
    expect(relativeDay("2026-07-16", "2026-12-16")).toBe("5 months ago");
    expect(relativeDay("2023-01-01", "2026-12-16")).toBe("3 years ago");
  });
});
