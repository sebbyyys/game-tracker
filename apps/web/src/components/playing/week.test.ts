import { describe, expect, it } from "vitest";
import { continuePick, weekMinutes, weekSummary } from "./week.ts";

describe("weekMinutes", () => {
  it("buckets the last 7 days, oldest first, and ignores older or future days", () => {
    const w = weekMinutes(
      [
        { playedOn: "2026-12-16", minutes: 30 },
        { playedOn: "2026-12-16", minutes: 60 },
        { playedOn: "2026-12-10", minutes: 45 },
        { playedOn: "2026-12-09", minutes: 99 },
        { playedOn: "2026-12-17", minutes: 99 },
      ],
      "2026-12-16",
    );
    expect(w).toEqual([45, 0, 0, 0, 0, 0, 90]);
  });
  it("summarises", () => {
    expect(weekSummary([0, 0, 0, 0, 0, 0, 0])).toBe("Nothing logged in the last 7 days");
    expect(weekSummary([30, 0, 0, 0, 0, 0, 90])).toBe("2h 00m in the last 7 days");
  });
});

describe("continuePick", () => {
  it("takes the most recently played, else the first", () => {
    const a = { row: { lastPlayedOn: "2026-12-01" } }, b = { row: { lastPlayedOn: "2026-12-10" } }, c = { row: { lastPlayedOn: null } };
    expect(continuePick([a, b, c])).toBe(b);
    expect(continuePick([c, { row: { lastPlayedOn: null } }])).toBe(c);
    expect(continuePick([])).toBeUndefined();
  });
});
