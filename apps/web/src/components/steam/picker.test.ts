import { describe, expect, it } from "vitest";
import { defaultFilters, filterRows, invertIds, rangeIds, withIds, type LibRow } from "./picker.ts";

const r = (appId: number, name: string, playtimeMin: number, lastPlayedOn: string | null, tracked = false): LibRow => ({ appId, name, playtimeMin, lastPlayedOn, tracked });
const rows = [r(1, "Celeste", 0, null), r(2, "Hades", 3000, "2026-12-01"), r(3, "Portal", 90, "2026-01-01"), r(4, "Hollow Knight", 600, "2026-11-01", true)];

describe("Steam picker helpers", () => {
  it("shows only untracked games by default, sorted by name", () => {
    expect(filterRows(rows, defaultFilters).map((x) => x.name)).toEqual(["Celeste", "Hades", "Portal"]);
  });
  it("combines tracked and untracked, search, played and minimum playtime", () => {
    expect(filterRows(rows, { ...defaultFilters, tracked: true }).map((x) => x.appId)).toEqual([1, 2, 4, 3]);
    expect(filterRows(rows, { ...defaultFilters, tracked: true, q: "ho" }).map((x) => x.name)).toEqual(["Hollow Knight"]);
    expect(filterRows(rows, { ...defaultFilters, never: true }).map((x) => x.name)).toEqual(["Celeste"]);
    expect(filterRows(rows, { ...defaultFilters, played: true }).map((x) => x.name)).toEqual(["Hades", "Portal"]);
    expect(filterRows(rows, { ...defaultFilters, played: true, never: true }).length).toBe(3);
    expect(filterRows(rows, { ...defaultFilters, minHours: 5 }).map((x) => x.name)).toEqual(["Hades"]);
  });
  it("sorts by playtime and by last played", () => {
    expect(filterRows(rows, { ...defaultFilters, sort: "playtime" }).map((x) => x.name)).toEqual(["Hades", "Portal", "Celeste"]);
    expect(filterRows(rows, { ...defaultFilters, sort: "recent" }).map((x) => x.name)).toEqual(["Hades", "Portal", "Celeste"]);
  });
  it("selects ranges in either direction and skips tracked rows", () => {
    expect(rangeIds(rows, 0, 2)).toEqual([1, 2, 3]);
    expect(rangeIds(rows, 3, 1)).toEqual([2, 3]);
  });
  it("adds, removes and inverts without touching tracked rows", () => {
    const s = withIds(new Set([9]), [1, 2], true);
    expect([...s].sort()).toEqual([1, 2, 9]);
    expect([...withIds(s, [9], false)].sort()).toEqual([1, 2]);
    expect([...invertIds(new Set([1]), rows)].sort()).toEqual([2, 3]);
  });
});
