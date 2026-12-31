import { describe, expect, it } from "vitest";
import type { Achievement, Game } from "../../lib/types.ts";
import { gameProgress, inSections, latestOf, listNotLoaded, needsHeadings, sectionOf, sortGames, totalsLine, type GameProgress } from "./achSections.ts";
import { moveInOrder } from "./achViews.ts";

const ach = (id: number, gameId: number, on: boolean, o: Partial<Achievement> = {}) => ({ id, gameId, name: `A${id}`, status: on ? "Unlocked" : "Locked", unlockedOn: null, rarityPct: null, ...o }) as Achievement;
const steam = (o: Partial<Game> = {}) => ({ status: "playing" as const, steamAppId: 10, achievementsSyncedAt: null, trackAchievements: null, ...o });
const titles: Record<number, string> = { 1: "Zelda", 2: "Alan Wake", 3: "Hades", 4: "Braid", 5: "Celeste" };
const titleOf = (id: number) => titles[id] ?? String(id);
const g = (gameId: number, o: Partial<GameProgress>): GameProgress => ({ gameId, section: "playing", unlocked: 1, total: 2, rare: 0, lastUnlocked: null, notLoaded: false, done: false, ...o });

describe("sections", () => {
  it("places every game in exactly one", () => {
    expect(sectionOf("playing", 0)).toBe("playing");
    expect(sectionOf("completed", 0)).toBe("completed");
    expect(sectionOf("backlog", 1)).toBe("started");
    expect(sectionOf("backlog", 0)).toBe("none");
    // A game the list of games doesn't have yet counts as backlog.
    expect(sectionOf(undefined, 2)).toBe("started");
    expect(sectionOf(undefined, 0)).toBe("none");
  });
  it("shows them in a fixed order, keeps the order inside and leaves empty ones out", () => {
    const list = [g(1, { section: "none" }), g(2, { section: "playing" }), g(3, { section: "none" }), g(4, { section: "playing" })];
    expect(inSections(list).map((s) => [s.label, s.games.map((x) => x.gameId)])).toEqual([
      ["Playing", [2, 4]],
      ["Not started", [1, 3]],
    ]);
  });
  it("needs no heading for a lone section, unless it is Not started", () => {
    expect(needsHeadings([{ id: "playing" }])).toBe(false);
    expect(needsHeadings([{ id: "none" }])).toBe(true);
    expect(needsHeadings([{ id: "playing" }, { id: "completed" }])).toBe(true);
    expect(needsHeadings([])).toBe(false);
  });
  it("moves a game within its section only, leaving the others where they were", () => {
    // Full order: 1 (none), 2 (playing), 3 (none), 4 (playing). Moving 4 above 2 swaps only their places.
    expect(moveInOrder([1, 2, 3, 4], [2, 4], 1, 0)).toEqual([1, 4, 3, 2]);
  });
});

describe("a list that isn't loaded", () => {
  const unlockedOnly = [ach(1, 1, true), ach(2, 1, true)];
  it("is a Steam game never read, with only unlocked rows", () => {
    expect(listNotLoaded(steam(), unlockedOnly)).toBe(true);
    expect(listNotLoaded(steam({ achievementsSyncedAt: "2026-12-01T10:00:00Z" }), unlockedOnly)).toBe(false);
    expect(listNotLoaded(steam({ steamAppId: null }), unlockedOnly)).toBe(false);
    expect(listNotLoaded(steam({ trackAchievements: false }), unlockedOnly)).toBe(false);
    expect(listNotLoaded(steam({ trackAchievements: true }), unlockedOnly)).toBe(true);
    expect(listNotLoaded(steam(), [...unlockedOnly, ach(3, 1, false)])).toBe(false);
    expect(listNotLoaded(steam(), [])).toBe(false);
    expect(listNotLoaded(undefined, unlockedOnly)).toBe(false);
  });
  it("is never done", () => {
    expect(gameProgress(1, unlockedOnly, steam())).toMatchObject({ notLoaded: true, done: false, unlocked: 2, total: 2 });
    expect(gameProgress(1, unlockedOnly, steam({ steamAppId: null }))).toMatchObject({ notLoaded: false, done: true });
  });
  it("adds up rare ones and the latest unlock", () => {
    const rows = [ach(1, 1, true, { unlockedOn: "2026-02-03", rarityPct: 2 }), ach(2, 1, true, { unlockedOn: "2026-03-01" }), ach(3, 1, false, { rarityPct: 1 })];
    expect(gameProgress(1, rows)).toMatchObject({ rare: 2, lastUnlocked: "2026-03-01", section: "started" });
    expect(latestOf([...rows, ach(4, 1, true)], 2).map((a) => a.id)).toEqual([2, 1]);
  });
});

describe("sorting games", () => {
  const list = [g(1, { unlocked: 2, total: 2, lastUnlocked: "2026-01-01", done: true }), g(2, { unlocked: 5, total: 5, notLoaded: true }), g(3, { unlocked: 0, total: 4 }), g(4, { unlocked: 1, total: 2, lastUnlocked: "2026-05-01" })];
  const rank = new Map([[3, 0], [1, 1], [4, 2], [2, 3]]);
  const ids = (sort: Parameters<typeof sortGames>[1]) => sortGames(list, sort, rank, titleOf).map((x) => x.gameId);
  it("sorts by each choice", () => {
    expect(ids("order")).toEqual([3, 1, 4, 2]);
    expect(ids("title")).toEqual([2, 4, 3, 1]);
    expect(ids("recent")).toEqual([4, 1, 2, 3]);
  });
  it("counts a list that isn't loaded as unfinished under Most complete", () => {
    expect(ids("complete")).toEqual([1, 4, 3, 2]);
  });
});

describe("the totals line", () => {
  it("leaves out games not started and lists not loaded", () => {
    const list = [g(1, { unlocked: 1, total: 4 }), g(2, { section: "completed", unlocked: 3, total: 4 }), g(3, { section: "none", unlocked: 0, total: 50 }), g(4, { unlocked: 9, total: 9, notLoaded: true })];
    expect(totalsLine(list)).toBe("4 of 8 unlocked (50%) in 2 games you've started. Not counted: 1 game whose locked achievements aren't loaded yet");
    expect(totalsLine(list.slice(0, 1))).toBe("1 of 4 unlocked (25%) in 1 game you've started");
  });
  it("never rounds up to 100%, and says nothing when there is nothing to add up", () => {
    expect(totalsLine([g(1, { unlocked: 299, total: 300 })])).toContain("(99%)");
    expect(totalsLine([g(1, { section: "none", unlocked: 0 })])).toBeNull();
    expect(totalsLine([g(1, { notLoaded: true }), g(2, { notLoaded: true })])).toBe("No total yet: 2 games whose locked achievements aren't loaded yet.");
  });
});
