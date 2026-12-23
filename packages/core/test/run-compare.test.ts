import { describe, expect, it } from "vitest";
import { compareRuns, type CompareRun } from "../src/index.ts";

const side = (run: Partial<CompareRun["run"]>, sessions: [string, number][] = [], achievements: number | null = null): CompareRun => ({
  run: { status: "completed", startedOn: null, endedOn: null, runMin: null, score: null, ...run },
  sessions: sessions.map(([playedOn, minutes]) => ({ playedOn, minutes })),
  achievements,
});

describe("compareRuns", () => {
  it("lists both runs' numbers and the second minus the first", () => {
    const r = compareRuns(
      side({ startedOn: "2026-01-01", endedOn: "2026-01-10", runMin: 600, score: 8 }, [["2026-01-01", 60], ["2026-01-02", 120]], 7),
      side({ status: "mastered", startedOn: "2026-03-01", endedOn: "2026-03-07", runMin: 470, score: 9 }, [["2026-03-01", 200]], 2),
      "2026-12-20",
    );
    expect(r.a).toMatchObject({ timeMin: 600, spanDays: 10, daysPlayed: 2, avgSessionMin: 90, score: 8, achievements: 7 });
    expect(r.b).toMatchObject({ status: "mastered", spanDays: 7, daysPlayed: 1, avgSessionMin: 200 });
    expect(r.diff).toEqual({ timeMin: -130, spanDays: -3, daysPlayed: -1, avgSessionMin: 110, score: 1, achievements: -5 });
  });

  it("leaves unknown numbers and their differences empty", () => {
    const r = compareRuns(side({ endedOn: "2026-01-10", runMin: 0 }), side({ startedOn: "2026-02-01", runMin: 300, score: 7 }), "2026-12-20");
    expect(r.a).toMatchObject({ timeMin: null, spanDays: null, daysPlayed: null, avgSessionMin: null, score: null, achievements: null });
    // A closed run with no end date has no span.
    expect(r.b.spanDays).toBeNull();
    expect(Object.values(r.diff)).toEqual([null, null, null, null, null, null]);
  });

  it("counts an open run's days up to today and keeps its zero time", () => {
    const r = compareRuns(side({ runMin: 60 }), side({ status: "playing", startedOn: "2026-12-18", runMin: 0 }), "2026-12-20");
    expect(r.b).toMatchObject({ endedOn: null, spanDays: 3, timeMin: 0 });
    expect(r.diff.timeMin).toBe(-60);
  });
});
