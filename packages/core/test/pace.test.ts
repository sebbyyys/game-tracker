import { describe, expect, it } from "vitest";
import {
  addDays,
  buildRuns,
  DEFAULT_SETTINGS,
  hasPaceChart,
  isFirstRun,
  paceDateTicks,
  paceFinishDate,
  paceHourTicks,
  paceHours,
  paceMoments,
  paceSummary,
  paceWindow,
  playingRow,
  runPace,
  type Completion,
  type Game,
  type PaceSession,
  type Playthrough,
} from "../src/index.ts";

const TODAY = "2026-12-12";

const game = (over: Partial<Game> = {}): Game =>
  ({ id: 1, title: "Game", status: "playing", ongoing: false, steamPlaytimeMin: null, hltbMainMin: 1560, hltbExtraMin: null, hltb100Min: null, platform: null, ...over }) as Game;

const pt = (over: Partial<Playthrough> = {}): Playthrough => ({
  id: 1,
  gameId: 1,
  active: true,
  target: "Main",
  startedOn: "2026-11-28",
  onHold: false,
  clockStartMin: 0,
  playedMin: 0,
  currentArea: null,
  lastPlayedOn: null,
  notes: null,
  hltbMainMin: null,
  hltbExtraMin: null,
  hltb100Min: null,
  name: null,
  result: null,
  endedOn: null,
  review: null,
  ...over,
});

const completion = (over: Partial<Completion> = {}): Completion => ({
  id: 1,
  gameId: 1,
  playthroughId: 1,
  startedOn: "2026-11-01",
  completedOn: "2026-11-20",
  playedMin: null,
  score: null,
  hundredPercent: false,
  recommend: null,
  notes: null,
  hltbMainMin: null,
  ...over,
});

const day = (playedOn: string, minutes: number): PaceSession => ({ playedOn, minutes });

/** The pace of the playthrough's run, built the way the Runs tab builds it. */
function pace(g: Game, p: Playthrough, sessions: PaceSession[], opts: { today?: string; completions?: Completion[] } = {}) {
  const today = opts.today ?? TODAY;
  const completions = opts.completions ?? [];
  const run = buildRuns(g, [p], completions).find((r) => r.playthroughId === p.id)!;
  return runPace({ run, playthrough: p, game: g, sessions, settings: DEFAULT_SETTINGS, today, firstRun: isFirstRun(p, [p], completions) })!;
}

describe("runPace", () => {
  it("has no points and no chart without sessions", () => {
    const p = pace(game(), pt({ playedMin: 840 }), []);
    expect(p.points).toEqual([]);
    expect(p.startMin).toBe(840);
    expect(hasPaceChart(p)).toBe(false);
  });

  it("has no chart with one dated day", () => {
    const p = pace(game(), pt({ playedMin: 120 }), [day("2026-12-01", 120)]);
    expect(p.points).toEqual([{ date: "2026-12-01", dayMin: 120, totalMin: 120 }]);
    expect(hasPaceChart(p)).toBe(false);
  });

  it("adds up several sessions on a day", () => {
    const p = pace(game(), pt({ playedMin: 200 }), [day("2026-12-03", 30), day("2026-12-01", 60), day("2026-12-03", 50), day("2026-12-01", 60)]);
    expect(p.points).toEqual([
      { date: "2026-12-01", dayMin: 120, totalMin: 120 },
      { date: "2026-12-03", dayMin: 80, totalMin: 200 },
    ]);
    expect(hasPaceChart(p)).toBe(true);
  });

  it("matches Now playing's total, time left, pace and finish date", () => {
    const g = game();
    const p = pt({ playedMin: 320 });
    const row = playingRow(p, g, DEFAULT_SETTINGS, TODAY);
    const out = pace(g, p, [day("2026-11-29", 120), day("2026-12-05", 200)]);
    expect(out.state).toBe("projected");
    expect([out.totalMin, out.leftMin, out.paceMinPerWeek, out.estFinish, out.targetMin]).toEqual([row.playedMin, row.hoursLeftMin, row.paceMinPerWeek, row.estFinish, row.targetMin]);
    expect(paceSummary(out, TODAY)).toBe("At 2h 40m a week you'd finish around 5 February.");
  });

  it("starts the line at the time that isn't dated", () => {
    const p = pace(game(), pt({ playedMin: 1000 }), [day("2026-12-01", 100), day("2026-12-02", 60)]);
    expect(p.startMin).toBe(840);
    expect(p.points.map((q) => q.totalMin)).toEqual([940, 1000]);
    expect(paceMoments(p)[0]).toEqual({ kind: "start", date: "2026-11-28", dayMin: 0, totalMin: 840 });
  });

  it("counts back from the total when more time is dated than the run has", () => {
    const p = pace(game(), pt({ playedMin: 100 }), [day("2026-11-29", 90), day("2026-12-01", 60), day("2026-12-02", 60)]);
    expect(p.overDatedMin).toBe(110);
    expect(p.startMin).toBe(0);
    expect(p.points.map((q) => q.totalMin)).toEqual([0, 40, 100]);
  });

  it("leaves a replay's clock start out", () => {
    const p = pace(game(), pt({ clockStartMin: 600, playedMin: 780 }), [day("2026-12-01", 60), day("2026-12-02", 120)]);
    expect(p.totalMin).toBe(180);
    expect(p.startMin).toBe(0);
    expect(p.points.at(-1)!.totalMin).toBe(180);
  });

  it("uses Steam's total when it is ahead of the logged time", () => {
    const g = game({ steamPlaytimeMin: 900 });
    const p = pt({ playedMin: 120 });
    const out = pace(g, p, [day("2026-12-01", 60), day("2026-12-02", 60)]);
    expect(out.totalMin).toBe(900);
    expect(out.totalMin).toBe(playingRow(p, g, DEFAULT_SETTINGS, TODAY).playedMin);
    expect(out.startMin).toBe(780);
  });

  it("does not project a run on hold", () => {
    const p = pace(game(), pt({ onHold: true, playedMin: 320 }), [day("2026-11-29", 120), day("2026-12-05", 200)]);
    expect(p.state).toBe("on-hold");
    expect(p.estFinish).toBeNull();
    expect(paceWindow(p).projectionEnd).toBeNull();
    expect(paceSummary(p, TODAY)).toBe("On hold at 5h 20m of Main (26h), so there's no finish date.");
  });

  it("says how far past the target a run is, with no projection", () => {
    const p = pace(game({ hltbMainMin: 120 }), pt({ playedMin: 310 }), [day("2026-11-29", 110), day("2026-12-05", 200)]);
    expect(p.state).toBe("reached");
    expect(p.estFinish).toBeNull();
    expect(paceSummary(p, TODAY)).toBe("You're 3h 10m past Main (2h).");
  });

  it("shows hours only without a HowLongToBeat time", () => {
    const p = pace(game({ hltbMainMin: null }), pt({ playedMin: 90 }), [day("2026-12-01", 90)]);
    expect([p.state, p.targetMin, p.estFinish]).toEqual(["no-length", null, null]);
    expect(paceSummary(p, TODAY)).toBe("1h 30m played. There's no HowLongToBeat time for Main yet.");
  });

  it("gives an ongoing game no target or finish date", () => {
    const p = pace(game({ ongoing: true }), pt({ playedMin: 90 }), []);
    expect([p.state, p.targetMin, p.estFinish]).toEqual(["ongoing", null, null]);
    expect(paceSummary(p, TODAY)).toContain("ongoing");
  });

  it("gives no date when the pace would put the finish past the calendar", () => {
    const p = pace(game({ hltbMainMin: 60_000 }), pt({ startedOn: "2025-01-01", playedMin: 1 }), []);
    expect([p.state, p.estFinish, p.noPaceReason]).toEqual(["no-pace", null, "too-slow"]);
  });

  it("says why there is no pace", () => {
    expect(paceSummary(pace(game(), pt({ startedOn: TODAY }), []), TODAY)).toBe("26h 00m left to Main (26h). No finish date yet, as the run started today.");
    expect(pace(game(), pt({ startedOn: null, playedMin: 60 }), []).noPaceReason).toBe("no-start");
    expect(pace(game(), pt(), []).noPaceReason).toBe("nothing-logged");
    // Time it already had when it was started says nothing about the pace.
    const before = pace(game(), pt({ playedMin: 60 }), [day("2026-11-20", 60)]);
    expect([before.state, before.noPaceReason]).toEqual(["no-pace", "nothing-logged"]);
    expect(paceSummary(before, TODAY)).toBe("25h 00m left to Main (26h). No finish date yet, as nothing is logged since the run started.");
  });

  it("works out the pace from the time since the start, as Now playing does", () => {
    const sessions = [day("2026-11-27", 600), day("2026-11-29", 60), day("2026-12-05", 60)];
    const run = pt({ playedMin: 720 });
    const p = pace(game(), run, sessions);
    const row = playingRow(run, game(), DEFAULT_SETTINGS, TODAY, true, sessions);
    expect(p.paceMinPerWeek).toBe(60); // 2h over the 14 days since the start, the earlier 10h aside
    expect([p.paceMinPerWeek, p.estFinish, p.totalMin]).toEqual([row.paceMinPerWeek, row.estFinish, 720]);
  });

  it("ends a finished run where it ended, using the completion's time", () => {
    const p = pace(game({ status: "completed", hltbMainMin: 600 }), pt({ active: false, startedOn: "2026-11-01", playedMin: 500 }), [day("2026-11-02", 200), day("2026-11-19", 300)], {
      completions: [completion({ playedMin: 720 })],
    });
    expect([p.state, p.totalMin, p.to, p.estFinish]).toEqual(["ended", 720, "2026-11-20", null]);
    expect(p.startMin).toBe(220);
    expect(paceMoments(p).at(-1)).toMatchObject({ kind: "end", date: "2026-11-20", totalMin: 720 });
    expect(paceSummary(p, TODAY)).toBe("Finished at 12h 00m, 2h 00m over Main (10h).");
  });

  it("says a dropped run fell short", () => {
    const p = pace(game({ status: "backlog" }), pt({ active: false, result: "dropped", endedOn: "2026-12-02", playedMin: 60 }), []);
    expect(paceSummary(p, TODAY)).toBe("Dropped at 1h 00m, 25h 00m short of Main (26h).");
  });

  it("cuts a far-off finish to keep the history readable, and names only its month", () => {
    const p = pace(game({ hltbMainMin: 60_000 }), pt({ playedMin: 120 }), [day("2026-11-29", 60), day("2026-12-05", 60)]);
    expect(p.estFinish! > "2040").toBe(true);
    const w = paceWindow(p);
    expect(w.clipped).toBe(true);
    expect(w.to).toBe(addDays(TODAY, 60));
    // 1h a week for the 60 days shown, on top of the 2h played.
    expect(w.projectionEnd!.totalMin).toBeCloseTo(120 + (60 / 7) * 60, 0);
    expect(paceSummary(p, TODAY)).toMatch(/finish around [A-Z][a-z]+ \d{4}\.$/);
    expect(paceMoments(p).at(-1)).toMatchObject({ kind: "finish", totalMin: 60_000 });
  });

  it("reaches a near finish on the chart", () => {
    const p = pace(game({ hltbMainMin: 400 }), pt({ playedMin: 320 }), [day("2026-11-29", 120), day("2026-12-05", 200)]);
    expect(paceWindow(p)).toEqual({ from: "2026-11-28", to: p.estFinish, projectionEnd: { date: p.estFinish, totalMin: 400 }, clipped: false });
  });
});

describe("paceFinishDate", () => {
  it("shortens with distance", () => {
    expect(paceFinishDate("2027-01-14", "2026-12-21")).toBe("14 January");
    expect(paceFinishDate("2027-11-30", "2026-12-21")).toBe("30 November 2027");
    expect(paceFinishDate("2029-03-05", "2026-12-21")).toBe("March 2029");
  });
});

describe("pace ticks", () => {
  it("steps in days over a short span", () => {
    expect(paceDateTicks("2026-12-01", "2026-12-15", 5).map((t) => t.label)).toEqual(["1 Dec", "4 Dec", "7 Dec", "10 Dec", "13 Dec"]);
  });

  it("stays readable over a year and over many years", () => {
    const year = paceDateTicks("2026-01-01", "2026-12-31", 5);
    expect(year.map((t) => t.label)).toEqual(["Jan", "Apr", "Jul", "Oct"]);
    const spanning = paceDateTicks("2025-12-20", "2026-12-20", 5);
    expect(spanning.length).toBeLessThanOrEqual(5);
    expect(spanning.map((t) => t.label)).toEqual(["2026", "Apr", "Jul", "Oct"]);
    const long = paceDateTicks("2026-01-01", "2036-01-01", 5);
    expect(long.length).toBeLessThanOrEqual(5);
    expect(long.map((t) => t.label)).toEqual(["2030", "2035"]);
  });

  it("uses round hours", () => {
    expect(paceHourTicks(1560)).toEqual([0, 600, 1200, 1800]);
    expect(paceHourTicks(20)).toEqual([0, 15, 30]);
    expect(paceHourTicks(90_000).length).toBeLessThanOrEqual(5);
    expect(paceHours(1560)).toBe("26h");
    expect(paceHours(1590)).toBe("26h 30m");
    expect(paceHours(45)).toBe("45m");
  });
});
