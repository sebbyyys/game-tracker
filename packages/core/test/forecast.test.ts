import { describe, expect, it } from "vitest";
import { computeDashboard, DEFAULT_SETTINGS, estimateClear, monthFits, paceText, recentPace, stepHours, upNextOrder, weekGoalMark, type Game, type Playthrough, type TrackerData } from "../src/index.ts";

// Monday 21 December 2026.
const TODAY = "2026-12-21";
const s = (playedOn: string, minutes: number) => ({ playedOn, minutes });

describe("recentPace", () => {
  it("averages the last 8 full weeks, weeks without play included", () => {
    // First play is long before the window; only 2 x 240 minutes fall inside it.
    const p = recentPace([s("2026-01-05", 999), s("2026-10-26", 240), s("2026-12-20", 240)], TODAY, 10);
    expect(p).toEqual({ minPerWeek: 60, source: "recent", weeks: 8 });
  });

  it("starts the window at Monday 8 weeks before this week", () => {
    const p = recentPace([s("2026-10-25", 800), s("2026-10-26", 80)], TODAY, 10);
    expect(p).toEqual({ minPerWeek: 10, source: "recent", weeks: 8 });
  });

  it("does not count the week today is in", () => {
    expect(recentPace([s("2026-12-07", 120), s(TODAY, 600)], TODAY, 10)).toEqual({ minPerWeek: 60, source: "recent", weeks: 2 });
    // The same day later in the week: still only the full weeks before it.
    expect(recentPace([s("2026-12-07", 120), s("2026-12-22", 600)], "2026-12-27", 10).minPerWeek).toBe(60);
  });

  it("averages only the weeks since the first logged day", () => {
    expect(recentPace([s("2026-12-03", 300), s("2026-12-15", 300)], TODAY, 10)).toEqual({ minPerWeek: 200, source: "recent", weeks: 3 });
  });

  it("uses the setting with under 2 full weeks of play", () => {
    const setting = { minPerWeek: 600, source: "setting", weeks: 0 };
    expect(recentPace([], TODAY, 10)).toEqual(setting);
    expect(recentPace([s("2026-12-14", 300), s(TODAY, 300)], TODAY, 10)).toEqual(setting);
    expect(recentPace([s("2026-12-01", 0)], TODAY, 10)).toEqual(setting);
    expect(recentPace([], TODAY, 7.5).minPerWeek).toBe(450);
  });

  it("is zero when nothing was played in the window", () => {
    expect(recentPace([s("2026-03-01", 600)], TODAY, 10)).toEqual({ minPerWeek: 0, source: "recent", weeks: 8 });
  });

  it("works across a year boundary", () => {
    const p = recentPace([s("2026-12-21", 70), s("2027-01-01", 70)], "2027-01-04", 10);
    expect(p).toEqual({ minPerWeek: 70, source: "recent", weeks: 2 });
  });

  it("says which pace it is", () => {
    expect(paceText({ minPerWeek: 320, source: "recent", weeks: 8 })).toBe("at 5h 20m a week, your last 8 weeks");
    expect(paceText({ minPerWeek: 600, source: "setting", weeks: 0 })).toBe("at 10h a week, your setting");
  });
});

describe("estimateClear", () => {
  it("gives a month and year within two years, across the year boundary", () => {
    // 20h at 10h a week = 14 days from 21 December.
    expect(estimateClear(1200, 0, 600, TODAY)).toEqual({ totalMin: 1200, label: "January 2027", dated: true });
    expect(estimateClear(600, 0, 600, TODAY)?.label).toBe("December 2026");
  });

  it("puts the games being played first", () => {
    expect(estimateClear(600, 600, 600, TODAY)).toEqual({ totalMin: 1200, label: "January 2027", dated: true });
  });

  it("gives years beyond two years", () => {
    const week = 600;
    expect(estimateClear(week * 104, 0, week, TODAY)).toMatchObject({ dated: true, label: "December 2028" });
    expect(estimateClear(week * 105, 0, week, TODAY)).toMatchObject({ dated: false, label: "about 2 years" });
    expect(estimateClear(week * 313, 0, week, TODAY)?.label).toBe("about 6 years");
    // A tiny pace must not overflow the calendar.
    expect(estimateClear(10_000_000, 0, 1, TODAY)?.label).toMatch(/^about \d+ years$/);
  });

  it("has no date without a pace or without anything to clear", () => {
    expect(estimateClear(600, 0, 0, TODAY)).toBeNull();
    // All lengths missing (or an empty backlog): the games being played don't make a backlog date.
    expect(estimateClear(0, 600, 600, TODAY)).toBeNull();
  });
});

describe("what comes first and what is left out", () => {
  const game = (id: number, over: Partial<Game>) => ({ id, title: `Game ${id}`, type: "Game", owned: true, ongoing: false, status: "backlog", hltbMainMin: 600, ...over }) as Game;
  const run = (gameId: number, over: Partial<Playthrough> = {}) => ({ id: gameId, gameId, active: true, target: "Main", onHold: false, clockStartMin: 0, playedMin: 0, startedOn: null, lastPlayedOn: null, ...over }) as Playthrough;
  const data = {
    games: [game(1, {}), game(2, { ongoing: true }), game(3, { status: "playing" }), game(4, { status: "playing" }), game(5, { status: "playing", ongoing: true })],
    playthroughs: [run(3, { playedMin: 120 }), run(4, { onHold: true }), run(5)],
    completions: [], achievements: [], lookup: [],
  } as unknown as TrackerData;

  it("takes only games being played that aren't on hold or ongoing, and no ongoing backlog games", () => {
    const t = computeDashboard(data, DEFAULT_SETTINGS, TODAY).tiles;
    expect(t.nowPlaying.hoursLeftMin).toBe(480);
    expect(t.ownedBacklog.mainMin).toBe(600);
    expect(estimateClear(t.ownedBacklog.mainMin, t.nowPlaying.hoursLeftMin, 600, TODAY)?.totalMin).toBe(1080);
  });
});

describe("monthFits", () => {
  type G = { name: string; len: number | null };
  const g = (name: string, len: number | null): G => ({ name, len });
  const len = (x: G) => x.len;
  const games = [g("long", 3000), g("a", 500), g("none", null), g("zero", 0), g("b", 300), g("c", 900), g("d", 100), g("e", 200)];

  it("counts the days left including today, less the time on playing games", () => {
    // 21..31 December is 11 days; 700 minutes a week is 100 a day.
    const m = monthFits(games, len, 200, 700, TODAY);
    expect(m).toMatchObject({ monthEnd: "2026-12-31", availableMin: 1100, spareMin: 900, shortest: null });
    expect(m.fits.map((x) => x.name)).toEqual(["a", "b", "c", "d"]);
  });

  it("works on the last day of a month and in February", () => {
    expect(monthFits(games, len, 0, 700, "2026-12-31")).toMatchObject({ monthEnd: "2026-12-31", availableMin: 100 });
    expect(monthFits(games, len, 0, 700, "2028-02-01")).toMatchObject({ monthEnd: "2028-02-29", availableMin: 2900 });
  });

  it("names the shortest game when none fits", () => {
    const m = monthFits(games, len, 5000, 700, TODAY);
    expect(m.spareMin).toBe(0);
    expect(m.fits).toEqual([]);
    expect(m.shortest?.name).toBe("d");
  });

  it("fits nothing at zero pace, and has no shortest when no game has a length", () => {
    expect(monthFits(games, len, 0, 0, TODAY).fits).toEqual([]);
    expect(monthFits([g("none", null), g("zero", 0)], len, 0, 600, TODAY)).toMatchObject({ fits: [], shortest: null });
  });
});

describe("upNextOrder and stepHours", () => {
  it("orders by score, keeps ties as given and drops unscored games", () => {
    const rows = [{ n: "x", s: 40 }, { n: "o", s: null }, { n: "y", s: 90 }, { n: "z", s: 40 }];
    expect(upNextOrder(rows, (r) => r.s).map((r) => r.n)).toEqual(["y", "x", "z"]);
  });

  it("steps to whole hours between 0 and 168", () => {
    expect(stepHours(320, 1)).toBe(360);
    expect(stepHours(320, -1)).toBe(300);
    expect(stepHours(360, 1)).toBe(420);
    expect(stepHours(360, -1)).toBe(300);
    expect(stepHours(0, -1)).toBe(0);
    expect(stepHours(168 * 60, 1)).toBe(168 * 60);
  });
});

describe("weekGoalMark", () => {
  it("marks met weeks and the current week only", () => {
    expect(weekGoalMark(600, 10, "2026-12-07", TODAY)).toEqual({ met: true, current: false });
    expect(weekGoalMark(300, 10, "2026-12-07", TODAY)).toBeNull();
    expect(weekGoalMark(360, 10, "2026-12-21", TODAY)).toEqual({ met: false, current: true });
    expect(weekGoalMark(700, 10, "2026-12-21", "2026-12-27")).toEqual({ met: true, current: true });
  });

  it("shows nothing without a goal or for a week still to come", () => {
    for (const goal of [null, undefined, 0]) expect(weekGoalMark(600, goal, "2026-12-07", TODAY)).toBeNull();
    expect(weekGoalMark(0, 10, "2026-12-28", TODAY)).toBeNull();
  });

  it("rounds hours like the dashboard's weekly goal", () => {
    expect(weekGoalMark(598, 10, "2026-12-07", TODAY)?.met).toBe(true);
    expect(weekGoalMark(596, 10, "2026-12-07", TODAY)).toBeNull();
  });
});
