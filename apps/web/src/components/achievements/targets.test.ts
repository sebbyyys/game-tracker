import { describe, expect, it } from "vitest";
import type { Achievement } from "../../lib/types.ts";
import { drawerSections, filterList, huntGroups, progressLine, sortTargets, targetCounts } from "./targets.ts";

let n = 0;
const ach = (o: Partial<Achievement> = {}): Achievement => ({
  id: ++n, gameId: 1, name: `A${n}`, description: null, type: "Base", status: "Locked", unlockedOn: null, rarityPct: null, notes: null, steamApiName: null, target: false, targetedAt: null, ...o,
});
const ids = (l: Achievement[]) => l.map((a) => a.id);

describe("sortTargets", () => {
  it("puts locked targets first in the order picked, then done ones newest first", () => {
    const l = [
      ach({ id: 1, target: true, status: "Unlocked", unlockedOn: "2026-01-01" }),
      ach({ id: 2, target: true, targetedAt: "2026-12-02T10:00:00Z" }),
      ach({ id: 3, target: true, status: "Unlocked", unlockedOn: "2026-06-01" }),
      ach({ id: 4, target: true, targetedAt: "2026-12-01T10:00:00Z" }),
      ach({ id: 5 }),
    ];
    expect(ids(sortTargets(l))).toEqual([4, 2, 3, 1]);
  });
});

describe("drawerSections", () => {
  it("splits into going, locked (by id) and unlocked (newest first) without repeating a row", () => {
    const l = [
      ach({ id: 1, status: "Unlocked", unlockedOn: "2026-02-01" }),
      ach({ id: 2 }),
      ach({ id: 3, target: true }),
      ach({ id: 4, status: "Unlocked", unlockedOn: "2026-05-01" }),
      ach({ id: 5, target: true, status: "Unlocked", unlockedOn: "2026-05-02" }),
    ];
    const s = drawerSections(l);
    expect(ids(s.going)).toEqual([3, 5]);
    expect(ids(s.locked)).toEqual([2]);
    expect(ids(s.unlocked)).toEqual([4, 1]);
  });
});

describe("counts and progress", () => {
  it("counts targets done and words the line", () => {
    const l = [ach({ status: "Unlocked" }), ach({ target: true, status: "Unlocked" }), ach({ target: true }), ach()];
    const c = targetCounts(l);
    expect(c).toEqual({ going: 2, locked: 2, unlocked: 2, all: 4, targetsDone: 1 });
    expect(progressLine(c)).toBe("2 / 4 unlocked, 1 of 2 targets done");
    expect(progressLine(targetCounts([ach(), ach({ status: "Unlocked" })]))).toBe("1 / 2 unlocked");
  });
});

describe("filterList", () => {
  const l = [ach({ id: 1, name: "Alpha", target: true }), ach({ id: 2, name: "Beta", status: "Unlocked", unlockedOn: "2026-01-01", target: true }), ach({ id: 3, name: "Gamma", description: "alpha wolf" })];
  it("filters by chip and keeps targets in locked/unlocked", () => {
    expect(ids(filterList(l, "going", ""))).toEqual([1, 2]);
    expect(ids(filterList(l, "locked", ""))).toEqual([1, 3]);
    expect(ids(filterList(l, "unlocked", ""))).toEqual([2]);
    expect(ids(filterList(l, "all", ""))).toEqual([1, 2, 3]);
  });
  it("searches name and description", () => {
    expect(ids(filterList(l, "all", " ALPHA "))).toEqual([1, 3]);
  });
});

describe("huntGroups", () => {
  it("groups targets by game, unfinished games first", () => {
    const l = [
      ach({ id: 1, gameId: 2, target: true, status: "Unlocked", unlockedOn: "2026-01-01" }),
      ach({ id: 2, gameId: 1, target: true }),
      ach({ id: 3, gameId: 1, target: true, status: "Unlocked", unlockedOn: "2026-01-01" }),
      ach({ id: 4, gameId: 3, target: true }),
      ach({ id: 5, gameId: 3, target: true }),
      ach({ id: 6, gameId: 4 }),
    ];
    const g = huntGroups(l, (id) => ({ 1: "Zed", 2: "Alpha", 3: "Beta", 4: "Nope" })[id] ?? "");
    expect(g.map((x) => [x.gameId, x.done, x.total])).toEqual([[1, 1, 2], [3, 0, 2], [2, 1, 1]]);
    expect(ids(g[0]!.items)).toEqual([2, 3]);
  });
});
