import { describe, expect, it } from "vitest";
import { paceShare } from "./ExtraGoals.tsx";

describe("where an even pace would be", () => {
  it("counts the days gone, today included, over the week or the month", () => {
    expect(paceShare({ kind: "weekHours", from: "2026-12-21" }, "2026-12-22")).toBeCloseTo(2 / 7);
    expect(paceShare({ kind: "monthHours", from: "2026-12-01" }, "2026-12-22")).toBeCloseTo(22 / 31);
    expect(paceShare({ kind: "monthGames", from: "2027-02-01" }, "2027-02-28")).toBe(1);
  });
  it("stays between none and all", () => {
    expect(paceShare({ kind: "weekHours", from: "2026-12-21" }, "2026-12-20")).toBe(0);
    expect(paceShare({ kind: "weekHours", from: "2026-12-14" }, "2026-12-22")).toBe(1);
  });
});
