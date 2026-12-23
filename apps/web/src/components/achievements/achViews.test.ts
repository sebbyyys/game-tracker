import { describe, expect, it } from "vitest";
import type { Achievement } from "../../lib/types.ts";
import { DEFAULT_FILTERS, achChoiceCounts, matchesAch, moveInOrder, rankOrder, relativeDay } from "./achViews.ts";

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

describe("achievement filter counts", () => {
  const ach = (id: number, gameId: number, o: Partial<Achievement> = {}) => ({ id, gameId, name: `A${id}`, description: null, type: "Base", status: "Locked", rarityPct: 50, ...o }) as Achievement;
  const list = [ach(1, 1, { status: "Unlocked", rarityPct: 2 }), ach(2, 1, { type: "DLC" }), ach(3, 2, { rarityPct: 1 })];

  it("leaves each filter's own choice out of its counts", () => {
    const c = achChoiceCounts(list, { ...DEFAULT_FILTERS, status: "locked", games: [1] }, "", title);
    expect(c.status).toEqual({ all: 2, unlocked: 1, locked: 1 });
    expect([...c.games]).toEqual([[1, 1], [2, 1]]);
    expect(c.anyGame).toBe(2);
    expect(c.type).toEqual({ all: 1, Base: 0, DLC: 1 });
    expect(c.rare).toEqual({ all: 1, rare: 0 });
  });
  it("searches the game's title too", () => {
    expect(list.filter((a) => matchesAch(a, DEFAULT_FILTERS, "alan", title)).map((a) => a.id)).toEqual([3]);
  });
});
