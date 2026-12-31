import { afterEach, describe, expect, it, vi } from "vitest";
import type { Achievement } from "../../lib/types.ts";
import { DEFAULT_FILTERS, FILTERS_KEY, achChoiceCounts, gridFilters, matchesAch, moveInOrder, rankOrder, readFilters, relativeDay, type GameLookup } from "./achViews.ts";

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
  const list = [ach(1, 1, { status: "Unlocked", rarityPct: 2 }), ach(2, 1, { type: "DLC", description: "Beat the boss" }), ach(3, 2, { rarityPct: 1 })];
  const game: GameLookup = { title, status: (id) => (id === 1 ? "playing" : "backlog") };

  it("leaves each filter's own choice out of its counts", () => {
    const c = achChoiceCounts(list, { ...DEFAULT_FILTERS, status: "locked", games: [1] }, "", game);
    expect(c.status).toEqual({ all: 2, unlocked: 1, locked: 1 });
    expect([...c.games]).toEqual([[1, 1], [2, 1]]);
    expect(c.anyGame).toBe(2);
    expect(c.type).toEqual({ all: 1, Base: 0, DLC: 1 });
    expect(c.rare).toEqual({ all: 1, rare: 0 });
  });
  it("searches the game's title too", () => {
    expect(list.filter((a) => matchesAch(a, DEFAULT_FILTERS, "alan", game)).map((a) => a.id)).toEqual([3]);
  });
  it("filters by where the game stands and counts games for each choice", () => {
    expect(list.filter((a) => matchesAch(a, { ...DEFAULT_FILTERS, gameStatus: "playing" }, "", game)).map((a) => a.id)).toEqual([1, 2]);
    expect(achChoiceCounts(list, { ...DEFAULT_FILTERS, gameStatus: "playing" }, "", game).gameStatus).toEqual({ any: 2, playing: 1, completed: 0, backlog: 1 });
  });
  it("ignores the achievement filters for the grid, and searches names and titles only", () => {
    const f = gridFilters({ status: "unlocked", type: "DLC", rare: true, games: [1], gameStatus: "playing" });
    expect(f).toEqual({ ...DEFAULT_FILTERS, games: [1], gameStatus: "playing" });
    expect(matchesAch(list[1]!, DEFAULT_FILTERS, "boss", game)).toBe(true);
    expect(matchesAch(list[1]!, DEFAULT_FILTERS, "boss", game, undefined, true)).toBe(false);
    expect(matchesAch(list[1]!, DEFAULT_FILTERS, "zelda", game, undefined, true)).toBe(true);
  });
});

describe("stored filters", () => {
  afterEach(() => vi.unstubAllGlobals());
  const stored = (v: string | null) => vi.stubGlobal("localStorage", { getItem: (k: string) => (k === FILTERS_KEY ? v : null) });

  it("reads a value saved before games had a status filter", () => {
    stored(JSON.stringify({ status: "locked", games: [3], type: "DLC", rare: true }));
    expect(readFilters()).toEqual({ status: "locked", games: [3], type: "DLC", rare: true, gameStatus: "any" });
  });
  it("keeps a chosen game status and drops a wrong one", () => {
    stored(JSON.stringify({ gameStatus: "completed" }));
    expect(readFilters().gameStatus).toBe("completed");
    stored(JSON.stringify({ gameStatus: "wishlist" }));
    expect(readFilters().gameStatus).toBe("any");
  });
  it("falls back to the defaults on nonsense", () => {
    stored("{not json");
    expect(readFilters()).toEqual(DEFAULT_FILTERS);
  });
});
