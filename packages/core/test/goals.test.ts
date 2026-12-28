import { describe, expect, it } from "vitest";
import { computeExtraGoals, goalsSessionsFrom, settingsSchema, DEFAULT_SETTINGS, type TrackerData } from "../src/index.ts";

const data = {
  games: [],
  playthroughs: [],
  completions: [{ completedOn: "2026-12-02" }, { completedOn: "2026-11-30" }, { completedOn: "2026-12-10" }],
  achievements: [{ unlockedOn: "2026-12-03" }, { unlockedOn: "2026-12-09" }, { unlockedOn: null }, { unlockedOn: "2026-11-20" }],
} as unknown as TrackerData;
// 2026-12-09 is a Wednesday, so the week starts Monday 2026-12-07.
const sessions = [
  { playedOn: "2026-12-01", minutes: 120 },
  { playedOn: "2026-12-06", minutes: 60 },
  { playedOn: "2026-12-07", minutes: 90 },
  { playedOn: "2026-12-09", minutes: 30 },
  { playedOn: "2026-12-10", minutes: 600 },
];

describe("extra goals", () => {
  it("is empty when nothing is switched on", () => {
    expect(computeExtraGoals(data, sessions, {}, "2026-12-09")).toEqual([]);
    expect(computeExtraGoals(data, sessions, undefined, "2026-12-09")).toEqual([]);
    expect(computeExtraGoals(data, sessions, { weekHours: null }, "2026-12-09")).toEqual([]);
  });
  it("counts the week from Monday and ignores future days", () => {
    const [g] = computeExtraGoals(data, sessions, { weekHours: 4 }, "2026-12-09");
    expect(g).toMatchObject({ kind: "weekHours", done: 2, goal: 4, pct: 0.5, from: "2026-12-07" });
  });
  it("gives an hour goal its exact minutes beside the rounded hours", () => {
    const [g] = computeExtraGoals(data, [{ playedOn: "2026-12-07", minutes: 130 }], { weekHours: 8 }, "2026-12-09");
    expect(g).toMatchObject({ done: 2.2, minutes: 130 });
    expect(computeExtraGoals(data, sessions, { monthGames: 1 }, "2026-12-09")[0]).not.toHaveProperty("minutes");
  });
  it("counts the month", () => {
    const rows = computeExtraGoals(data, sessions, { monthHours: 10, monthAchievements: 4, monthGames: 1 }, "2026-12-09");
    expect(rows.map((r) => [r.kind, r.done])).toEqual([["monthHours", 5], ["monthAchievements", 2], ["monthGames", 1]]);
    expect(rows[2]!.pct).toBe(1);
  });
  it("loads sessions from the earlier of Monday and the 1st", () => {
    expect(goalsSessionsFrom("2026-12-09")).toBe("2026-12-01");
    expect(goalsSessionsFrom("2026-12-31")).toBe("2026-12-01");
    expect(goalsSessionsFrom("2026-12-02")).toBe("2026-11-30");
  });
});

describe("goals setting", () => {
  it("old settings without goals still validate, and keep the yearly goal", () => {
    const { goals: _g, ...old } = DEFAULT_SETTINGS;
    const r = settingsSchema.parse({ ...old, yearlyGoal: 55 });
    expect(r.yearlyGoal).toBe(55);
    expect(r.goals).toEqual({});
  });
  it("rejects a zero goal", () => {
    expect(settingsSchema.safeParse({ ...DEFAULT_SETTINGS, goals: { weekHours: 0 } }).success).toBe(false);
  });
});
