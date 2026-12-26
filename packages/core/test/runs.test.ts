import { describe, expect, it } from "vitest";
import { buildRuns, defaultStartMode, earlierScoredRuns, isFirstRun, latestFinishedRun, lifetimeMin, runDays, runTime, type Completion, type Playthrough } from "../src/index.ts";

const pt = (over: Partial<Playthrough> & Pick<Playthrough, "id">): Playthrough => ({
  gameId: 1, active: false, target: "Main", startedOn: "2026-01-01", onHold: false, clockStartMin: 0, playedMin: 0, currentArea: null, lastPlayedOn: null, notes: null,
  hltbMainMin: null, hltbExtraMin: null, hltb100Min: null, name: null, result: null, endedOn: null, review: null, ...over,
});
const comp = (over: Partial<Completion> & Pick<Completion, "id">): Completion => ({
  gameId: 1, playthroughId: null, startedOn: null, completedOn: "2026-02-01", playedMin: null, score: null, hundredPercent: null, recommend: null, notes: null, hltbMainMin: null, ...over,
});
const game = { steamPlaytimeMin: null as number | null, status: "backlog" as const };

describe("run time", () => {
  it("is the clock minus what was on it at the start", () => {
    expect(runTime({ playedMin: 900, clockStartMin: 600 }, null, false)).toEqual({ totalMin: 900, runMin: 300, source: "logged" });
  });
  it("lets Steam lift a first run, or a run that started with a clock, but not a later run that started at 0", () => {
    expect(runTime({ playedMin: 60, clockStartMin: 0 }, 500, true)).toMatchObject({ runMin: 500, source: "steam" });
    expect(runTime({ playedMin: 700, clockStartMin: 600 }, 900, false)).toMatchObject({ totalMin: 900, runMin: 300, source: "steam" });
    expect(runTime({ playedMin: 60, clockStartMin: 0 }, 900, false)).toMatchObject({ runMin: 60, source: "logged" });
  });
  it("never goes below 0", () => {
    expect(runTime({ playedMin: 0, clockStartMin: 53 }, null, true).runMin).toBe(0);
  });
});

describe("runs of a game", () => {
  const pts = [pt({ id: 1, playedMin: 600, startedOn: "2026-01-01" }), pt({ id: 2, playedMin: 900, clockStartMin: 600, startedOn: "2026-03-01", result: "dropped", endedOn: "2026-03-20", name: "100%" })];
  const comps = [comp({ id: 1, playthroughId: 1, playedMin: 600, score: 8, completedOn: "2026-02-01", notes: "Loved it" })];
  it("lists them in order with names, results and per-run hours", () => {
    const runs = buildRuns(game, pts, comps);
    expect(runs.map((r) => [r.label, r.status, r.runMin])).toEqual([["Run 1", "completed", 600], ["100%", "dropped", 300]]);
    expect(runs[0]).toMatchObject({ score: 8, review: "Loved it", endedOn: "2026-02-01" });
    expect(runs[1]).toMatchObject({ endedOn: "2026-03-20", clockStartMin: 600 });
  });
  it("puts the run being played after the earlier ones when its start isn't known", () => {
    const runs = buildRuns(game, [pt({ id: 1, active: true, startedOn: null }), pt({ id: 2, startedOn: null, result: "dropped", endedOn: "2024-02-01" })], []);
    expect(runs.map((r) => r.status)).toEqual(["dropped", "playing"]);
  });
  it("counts a completion without a playthrough as a run and marks mastered", () => {
    const runs = buildRuns(game, [], [comp({ id: 5, hundredPercent: true, score: 10 }), comp({ id: 6, completedOn: "2026-05-01", score: 7 })]);
    expect(runs.map((r) => r.status)).toEqual(["mastered", "completed"]);
    expect(latestFinishedRun(runs)?.score).toBe(7);
    expect(earlierScoredRuns(runs).map((r) => `Run ${r.number}: ${r.score}`)).toEqual(["Run 1: 10"]);
  });
  it("knows the first run and the lifetime total", () => {
    expect(isFirstRun(pts[0]!, pts, comps)).toBe(true);
    expect(isFirstRun(pts[1]!, pts, comps)).toBe(false);
    expect(lifetimeMin({ steamPlaytimeMin: 1200 }, pts, comps)).toBe(1200);
    expect(lifetimeMin({ steamPlaytimeMin: null }, pts, comps)).toBe(900);
  });
});

describe("default start choice", () => {
  const closed = (over: Partial<Playthrough>) => buildRuns(game, [pt({ id: 1, playedMin: 100, ...over })], []);
  it("continues a shelved run or one that ended less than 30 days ago", () => {
    expect(defaultStartMode(closed({ result: "shelved", endedOn: "2025-01-01" }), "2026-12-12")).toBe("continue");
    expect(defaultStartMode(closed({ result: "dropped", endedOn: "2026-12-01" }), "2026-12-12")).toBe("continue");
  });
  it("starts a new run when the latest ended long ago, or there is nothing to continue", () => {
    expect(defaultStartMode(closed({ result: "dropped", endedOn: "2026-06-01" }), "2026-12-12")).toBe("new");
    expect(defaultStartMode([], "2026-12-12")).toBe("new");
    expect(defaultStartMode(buildRuns(game, [], [comp({ id: 1, completedOn: "2026-12-10" })]), "2026-12-12")).toBe("new");
  });
});

describe("the days of a run that is over", () => {
  const over = pt({ id: 1, startedOn: "2026-03-10", endedOn: "2026-03-20" });
  it("go from its start to its end", () => {
    expect(runDays(over, [], "2026-12-12")).toEqual({ from: "2026-03-10", to: "2026-03-20" });
  });
  it("take in an earlier day it already has time on", () => {
    expect(runDays({ ...over, sessions: [{ playedOn: "2026-03-08" }, { playedOn: "2026-03-12" }] }, [], "2026-12-12").from).toBe("2026-03-08");
    expect(runDays({ ...over, startedOn: null, sessions: [{ playedOn: "2026-03-08" }] }, [], "2026-12-12").from).toBeNull();
  });
});
