import { describe, expect, it } from "vitest";
import {
  backlogOverTime,
  chartsSessionsFrom,
  computeCharts,
  hoursPerWeek,
  mondayOf,
  platformsPlayed,
  playCalendar,
  playTimeline,
  timelineWindow,
  timeToFinish,
  scoreSpread,
  startedVsFinished,
  type Completion,
  type Game,
  type Playthrough,
  type TrackerData,
} from "../src/index.ts";

const TODAY = "2026-12-16"; // a Wednesday

const data = (p: Partial<TrackerData>): TrackerData => ({ games: [], playthroughs: [], completions: [], achievements: [], ...p });

describe("chart series", () => {
  it("finds Mondays", () => {
    expect(mondayOf("2026-12-16")).toBe("2026-12-14");
    expect(mondayOf("2026-12-14")).toBe("2026-12-14");
    expect(mondayOf("2026-12-20")).toBe("2026-12-14");
    expect(chartsSessionsFrom(TODAY)).toBe("2025-12-22");
  });

  it("sums hours per week over 26 weeks", () => {
    const w = hoursPerWeek(
      [
        { playedOn: "2026-12-16", minutes: 60 },
        { playedOn: "2026-12-14", minutes: 30 },
        { playedOn: "2026-12-13", minutes: 45 }, // previous week (Sunday)
        { playedOn: "2026-06-22", minutes: 10 }, // first week
        { playedOn: "2026-06-21", minutes: 99 }, // before the window
        { playedOn: "2026-12-18", minutes: 99 }, // future
      ],
      TODAY,
    );
    expect(w).toHaveLength(26);
    expect(w[0]).toEqual({ weekStart: "2026-06-22", minutes: 10, sessions: 1 });
    expect(w[25]).toEqual({ weekStart: "2026-12-14", minutes: 90, sessions: 2 });
    expect(w[24]).toEqual({ weekStart: "2026-12-07", minutes: 45, sessions: 1 });
  });

  it("builds the play calendar from a Monday 51 weeks back to today", () => {
    const c = playCalendar([{ playedOn: "2026-12-16", minutes: 30 }, { playedOn: "2026-12-16", minutes: 60 }, { playedOn: "2025-12-22", minutes: 5 }, { playedOn: "2025-12-21", minutes: 5 }], TODAY);
    expect(c.from).toBe("2025-12-22");
    expect(c.days[0]).toEqual({ date: "2025-12-22", minutes: 5 });
    expect(c.days.at(-1)).toEqual({ date: "2026-12-16", minutes: 90 });
    expect(c.days).toHaveLength(51 * 7 + 3);
    expect(c.totalMinutes).toBe(95);
    expect(c.activeDays).toBe(2);
  });

  it("counts started and finished per month", () => {
    const d = data({
      playthroughs: [{ id: 1, gameId: 1, startedOn: "2026-12-01" }, { id: 2, gameId: 2, startedOn: "2026-12-10" }, { id: 3, gameId: 3, startedOn: "2025-12-31" }, { id: 4, gameId: 4, startedOn: null }, { id: 5, gameId: 5, startedOn: "2026-01-05" }] as Playthrough[],
      completions: [{ id: 1, gameId: 1, completedOn: "2026-12-12" }, { id: 2, gameId: 9, completedOn: "2026-01-02" }, { id: 3, gameId: 8, completedOn: "2025-12-31" }] as Completion[],
    });
    const r = startedVsFinished(d, TODAY);
    expect(r).toHaveLength(12);
    expect(r[0]!.month).toBe("2026-01");
    expect(r[11]).toEqual({ month: "2026-12", started: 2, finished: 1 });
    expect(r[0]).toEqual({ month: "2026-01", started: 1, finished: 1 });
    expect(r.reduce((n, x) => n + x.started, 0)).toBe(3);
  });

  it("counts completions per score 1 to 10", () => {
    const s = scoreSpread(data({ completions: [{ score: 9 }, { score: 9 }, { score: 1 }, { score: 10 }, { score: null }] as Completion[] }));
    expect(s.rows).toHaveLength(10);
    expect(s.rows[8]).toEqual({ score: 9, count: 2 });
    expect(s.rows[0]!.count).toBe(1);
    expect(s.rows[9]!.count).toBe(1);
    expect(s.rated).toBe(4);
  });

  it("measures the backlog at each month end", () => {
    const g = (id: number, addedOn: string | null, status: Game["status"] = "backlog") => ({ id, addedOn, status, platform: null }) as Game;
    const d = data({
      games: [g(1, "2026-03-10"), g(2, "2026-03-20", "completed"), g(3, "2026-07-01"), g(4, "2026-05-01", "playing"), g(5, "2026-08-01")],
      completions: [{ id: 1, gameId: 2, completedOn: "2026-06-15" }] as Completion[],
      playthroughs: [{ id: 1, gameId: 4, startedOn: "2026-09-02" }] as Playthrough[],
    });
    const r = backlogOverTime(d, TODAY);
    const at = (m: string) => r.points.find((p) => p.month === m)!;
    expect(r.points).toHaveLength(12);
    expect(r.estimate).toBe(false);
    expect(at("2026-02").size).toBe(0);
    expect(at("2026-03").size).toBe(2);
    expect(at("2026-05").size).toBe(3);
    expect(at("2026-06").size).toBe(2); // game 2 finished
    expect(at("2026-08").size).toBe(4);
    expect(at("2026-09").size).toBe(3); // game 4 started
    expect(at("2026-12")).toEqual({ month: "2026-12", on: TODAY, size: 3 });
  });

  it("flags the backlog series as an estimate when added dates are missing", () => {
    const g = (id: number, addedOn: string | null, status: Game["status"]) => ({ id, addedOn, status }) as Game;
    const r = backlogOverTime(data({ games: [g(1, null, "backlog"), g(2, null, "completed"), g(3, "2026-12-01", "backlog")] }), TODAY);
    expect(r.estimate).toBe(true);
    expect(r.missingAddedOn).toBe(2);
    expect(r.points[0]!.size).toBe(1); // game 2 has no date at all, so it is not counted
    expect(r.points[11]!.size).toBe(2);
  });

  it("ignores an import day that most games share", () => {
    const g = (id: number, addedOn: string | null) => ({ id, addedOn, status: "backlog" }) as Game;
    const games = [...Array.from({ length: 12 }, (_, i) => g(i + 1, "2026-12-12")), g(20, "2026-06-10")];
    const r = backlogOverTime(data({ games }), TODAY);
    expect(r.missingAddedOn).toBe(12);
    expect(r.estimate).toBe(true);
    expect(r.points[0]!.size).toBe(12);
    expect(r.points[11]!.size).toBe(13);
  });

  it("counts platforms of games played, each game once", () => {
    const g = (id: number, platform: string | null, status: Game["status"]) => ({ id, platform, status }) as Game;
    const r = platformsPlayed(
      data({
        games: [g(1, "PC", "completed"), g(2, "PC", "playing"), g(3, "Switch", "completed"), g(4, null, "completed"), g(5, "PC", "backlog")],
        completions: [{ gameId: 1 }, { gameId: 1 }, { gameId: 3 }, { gameId: 4 }] as Completion[],
      }),
    );
    expect(r.rows).toEqual([{ platform: "PC", games: 2 }, { platform: "Switch", games: 1 }]);
    expect(r.noPlatformCount).toBe(1);
    expect(r.total).toBe(4);
  });

  it("computeCharts of nothing is empty but well-formed", () => {
    const c = computeCharts(data({}), [], TODAY);
    expect(c.hoursPerWeek).toHaveLength(26);
    expect(c.startedVsFinished).toHaveLength(12);
    expect(c.backlogOverTime.points.every((p) => p.size === 0)).toBe(true);
    expect(c.platformsPlayed.rows).toEqual([]);
    expect(c.playCalendar.totalMinutes).toBe(0);
  });

  describe("timeline and time to finish", () => {
    const games = [1, 2, 3, 4, 5].map((id) => ({ id, title: `Game ${id}`, status: "backlog" }) as Game);
    const comp = (id: number, gameId: number, startedOn: string | null, completedOn: string) => ({ id, gameId, startedOn, completedOn }) as Completion;
    const pt = (id: number, gameId: number, startedOn: string | null, onHold = false, active = true) => ({ id, gameId, startedOn, onHold, active }) as Playthrough;
    const d = data({
      games,
      completions: [comp(1, 1, "2026-12-01", "2026-12-04"), comp(2, 2, null, "2026-05-10"), comp(3, 3, "2025-11-20", "2026-01-15"), comp(4, 4, "2026-03-01", "2026-03-01")],
      playthroughs: [pt(1, 5, "2026-12-10"), pt(2, 2, "2026-11-01", true), pt(3, 1, null), pt(4, 3, "2026-06-01", false, false)],
    });

    it("lists finished, playing and on-hold bars sorted by start; unknown starts are one-day markers; inactive or undated are skipped", () => {
      const t = playTimeline(d, TODAY);
      expect(t.entries.map((e) => [e.gameId, e.state, e.start, e.end, e.startKnown])).toEqual([
        [3, "finished", "2025-11-20", "2026-01-15", true],
        [4, "finished", "2026-03-01", "2026-03-01", true],
        [2, "finished", "2026-05-10", "2026-05-10", false],
        [2, "onHold", "2026-11-01", "2026-12-16", true],
        [1, "finished", "2026-12-01", "2026-12-04", true],
        [5, "playing", "2026-12-10", "2026-12-16", true],
      ]);
      expect(t.years).toEqual([2026, 2025]);
    });

    it("clips to a year and to the last 12 months, and caps rows", () => {
      const { entries } = playTimeline(d, TODAY);
      const y = timelineWindow(entries, 2026, TODAY);
      expect(y.from).toBe("2026-01-01");
      expect(y.to).toBe("2026-12-31");
      expect(y.rows[0]).toMatchObject({ gameId: 3, start: "2025-11-20", end: "2026-01-15", barStart: "2026-01-01", barEnd: "2026-01-15", clippedStart: true, clippedEnd: false });
      const y25 = timelineWindow(entries, 2025, TODAY);
      expect(y25.rows).toHaveLength(1);
      expect(y25.rows[0]).toMatchObject({ start: "2025-11-20", end: "2026-01-15", barStart: "2025-11-20", barEnd: "2025-12-31", clippedEnd: true });
      const l = timelineWindow(entries, "last12", TODAY);
      expect(l.from).toBe("2025-12-17");
      expect(l.to).toBe(TODAY);
      expect(l.rows).toHaveLength(6);
      const capped = timelineWindow(entries, 2026, TODAY, 2);
      expect(capped.rows).toHaveLength(2);
      expect(capped.more).toBe(4);
    });

    it("buckets days to finish and counts finishes with no start date", () => {
      const t = timeToFinish(
        data({
          completions: [
            comp(1, 1, "2026-01-01", "2026-01-01"), // 1 day
            comp(2, 1, "2026-01-01", "2026-01-07"), // 7
            comp(3, 1, "2026-01-01", "2026-01-08"), // 8
            comp(4, 1, "2026-01-01", "2026-01-28"), // 28
            comp(5, 1, "2026-01-01", "2026-02-15"), // 46
            comp(6, 1, "2026-01-01", "2026-04-01"), // 91
            comp(7, 1, "2026-01-01", "2026-04-02"), // 92
            comp(8, 1, null, "2026-04-02"),
          ],
        }),
      );
      expect(t.buckets.map((b) => b.count)).toEqual([1, 1, 2, 2, 1]);
      expect(t.buckets[0]!.label).toBe("Same day");
      expect(t.noStart).toBe(1);
    });

    it("is part of computeCharts", () => {
      const c = computeCharts(d, [], TODAY);
      expect(c.timeline.entries).toHaveLength(6);
      expect(c.timeToFinish.noStart).toBe(1);
    });
  });
});
