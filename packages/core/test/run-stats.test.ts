import { describe, expect, it } from "vitest";
import { runStats } from "../src/index.ts";

const s = (playedOn: string, minutes: number) => ({ playedOn, minutes });

describe("runStats", () => {
  it("returns null for an empty run or zero-minute sessions", () => {
    expect(runStats([], { today: "2026-12-20", open: true })).toBeNull();
    expect(runStats([s("2026-12-01", 0)], { today: "2026-12-20", open: false })).toBeNull();
  });

  it("computes days, sessions, average, longest, streak and gap for an open run", () => {
    const r = runStats([s("2026-12-01", 60), s("2026-12-02", 120), s("2026-12-02", 30), s("2026-12-03", 30), s("2026-12-10", 60)], { today: "2026-12-14", open: true });
    expect(r).toMatchObject({ daysPlayed: 4, sessions: 5, avgSessionMin: 60, longestSessionMin: 120, longestStreak: 3, gapDays: 4 });
    // 300 min over 14 days (Dec 1 to Dec 14 inclusive) = 2 weeks.
    expect(r!.hoursPerWeek).toBeCloseTo(2.5);
  });

  it("has no gap for a finished run and ends the span at the last session", () => {
    const r = runStats([s("2026-12-01", 600), s("2026-12-15", 600)], { today: "2027-01-30", open: false });
    expect(r!.gapDays).toBeNull();
    expect(r!.hoursPerWeek).toBeCloseTo(20 / (15 / 7));
  });

  it("never lets a one-day burst exceed its hours per week", () => {
    expect(runStats([s("2026-12-01", 420)], { today: "2026-12-01", open: false })!.hoursPerWeek).toBeCloseTo(7);
  });
});
