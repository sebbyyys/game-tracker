import { describe, expect, it } from "vitest";
import { buildCalendar, checkCalendarRange, playStats, seriesSlots, levelFor, levelBounds, weekTotals, weekDigest, monthTotals, maxOf, mondayOfIso, CALENDAR_MAX_DAYS, type PlayCalendarRow } from "../src/calc/calendar.ts";

let n = 0;
const row = (o: Partial<PlayCalendarRow>): PlayCalendarRow => ({
  id: ++n, playthroughId: 1, gameId: 1, title: "A", platform: null, status: "playing", artVersion: 0, artKinds: [], playedOn: "2026-12-10", minutes: 30, source: "manual", note: null, ...o,
});

describe("buildCalendar", () => {
  it("counts a game once per day however many rows it has, and splits Steam from logged", () => {
    const r = buildCalendar([row({ minutes: 60, source: "steam" }), row({ minutes: 20 }), row({ minutes: 10 })], "2026-12-01", "2026-12-31");
    expect(r.daysPlayed).toBe(1);
    expect(r.totalMin).toBe(90);
    const g = r.days[0]!.games;
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ minutes: 90, steamMin: 60, manualMin: 30 });
    expect(g[0]!.entries).toHaveLength(3);
  });

  it("counts time from third-party trackers on its own, apart from Steam and logged", () => {
    const r = buildCalendar([row({ minutes: 45, source: "prism" }), row({ minutes: 15, source: "timer" }), row({ minutes: 20 })], "2026-12-01", "2026-12-31");
    expect(r.days[0]!.games[0]).toMatchObject({ minutes: 80, steamMin: 0, manualMin: 20, otherMin: 60 });
  });

  it("sorts days oldest first and games by minutes", () => {
    const r = buildCalendar([row({ gameId: 2, title: "B", minutes: 90, playedOn: "2026-12-11" }), row({ gameId: 1, minutes: 10 }), row({ gameId: 2, title: "B", minutes: 40 }), row({ gameId: 3, title: "C", minutes: 40 })], "2026-12-01", "2026-12-31");
    expect(r.days.map((d) => d.date)).toEqual(["2026-12-10", "2026-12-11"]);
    expect(r.days[0]!.games.map((g) => g.title)).toEqual(["B", "C", "A"]);
    expect(r.days[0]!.minutes).toBe(90);
  });

  it("ignores rows outside the range and empty rows, and picks the latest playthrough", () => {
    const r = buildCalendar([row({ playedOn: "2026-11-30" }), row({ minutes: 0 }), row({ playthroughId: 5, minutes: 5 }), row({ playthroughId: 7, minutes: 5 })], "2026-12-01", "2026-12-31");
    expect(r.totalMin).toBe(10);
    expect(r.days[0]!.games[0]!.playthroughId).toBe(7);
  });
});

describe("buildCalendar and the time of day", () => {
  it("passes the hours on with their entry, and leaves entries without any as they were", () => {
    const r = buildCalendar([row({ minutes: 60, source: "steam", hours: { "20": 60 } }), row({ minutes: 20, hours: null })], "2026-12-01", "2026-12-31");
    const [steam, typed] = r.days[0]!.games[0]!.entries;
    expect(steam!.hours).toEqual({ "20": 60 });
    expect(typed).not.toHaveProperty("hours");
  });
});

describe("checkCalendarRange", () => {
  it("accepts a normal range and the cap, rejects the rest", () => {
    expect(checkCalendarRange("2026-12-01", "2026-12-31")).toBeNull();
    expect(checkCalendarRange("2026-01-01", "2027-02-04")).toBeNull(); // exactly 400 days
    expect(CALENDAR_MAX_DAYS).toBe(400);
    expect(checkCalendarRange("2026-01-01", "2027-02-05")).toMatch(/at most 400/);
    expect(checkCalendarRange("2026-12-05", "2026-12-01")).toMatch(/before/);
    expect(checkCalendarRange("2026-02-30", "2026-03-01")).toMatch(/yyyy-mm-dd/);
  });
});

describe("playStats", () => {
  it("finds the longest streak, the best day and this month's total", () => {
    const d = (date: string, minutes: number) => ({ date, minutes });
    const s = playStats([d("2026-12-03", 30), d("2026-11-29", 60), d("2026-11-30", 45), d("2026-12-01", 200), d("2026-12-02", 10), d("2026-12-20", 15)], "2026-12-17");
    expect(s.longestStreak).toEqual({ days: 5, from: "2026-11-29", to: "2026-12-03" });
    expect(s.bestDay).toEqual({ date: "2026-12-01", minutes: 200 });
    expect(s.thisMonthMin).toBe(255);
    expect(s.allTimeMin).toBe(360);
    expect(s.daysPlayed).toBe(6);
  });
  it("is empty without play", () => {
    expect(playStats([], "2026-12-17")).toEqual({ thisMonthMin: 0, allTimeMin: 0, daysPlayed: 0, longestStreak: null, bestDay: null });
  });
});

describe("seriesSlots", () => {
  it("is gameId mod 8 and does not depend on the other games in view", () => {
    expect(seriesSlots([3, 10, 21]).get(21)).toBe(5);
    expect(seriesSlots([21]).get(21)).toBe(5);
    expect(seriesSlots([21, 4]).get(21)).toBe(seriesSlots([21, 99, 100]).get(21));
  });
  it("bumps a colliding game to the next free slot, deterministically", () => {
    const m = seriesSlots([5, 13, 21]);
    expect([m.get(5), m.get(13), m.get(21)]).toEqual([5, 6, 7]);
    expect(new Set(seriesSlots([1, 9, 17, 25, 2, 3, 4, 6]).values()).size).toBe(8);
  });
});

describe("levelFor", () => {
  it("is 0 for nothing and four equal steps of the max, so more time is a higher step", () => {
    expect(levelFor(0, 300)).toBe(0);
    expect(levelFor(1, 300)).toBe(1);
    expect(levelFor(75, 300)).toBe(1);
    expect(levelFor(76, 300)).toBe(2);
    expect(levelFor(150, 300)).toBe(2);
    expect(levelFor(151, 300)).toBe(3);
    expect(levelFor(225, 300)).toBe(3);
    expect(levelFor(226, 300)).toBe(4);
    expect(levelFor(300, 300)).toBe(4);
    expect(levelFor(999, 300)).toBe(4);
  });
  it("never goes down as time goes up, and handles an empty year", () => {
    let last = 0;
    for (let v = 0; v <= 500; v += 7) {
      const l = levelFor(v, 480);
      expect(l).toBeGreaterThanOrEqual(last);
      last = l;
    }
    expect(levelFor(30, 0)).toBe(0);
    expect(levelBounds(400)).toEqual([100, 200, 300, 400]);
  });
});

describe("weekTotals and monthTotals", () => {
  it("group by Monday and by month", () => {
    const d = (date: string, minutes: number) => ({ date, minutes });
    const days = [d("2026-12-13", 60), d("2026-12-14", 30), d("2026-12-20", 15), d("2026-11-30", 5)];
    expect(mondayOfIso("2026-12-13")).toBe("2026-12-07");
    expect(mondayOfIso("2026-12-14")).toBe("2026-12-14");
    const w = weekTotals(days);
    expect(w.get("2026-12-07")).toBe(60);
    expect(w.get("2026-12-14")).toBe(45);
    expect(w.get("2026-11-30")).toBe(5);
    const m = monthTotals(days);
    expect(m.get("2026-12")).toBe(105);
    expect(maxOf(m.values())).toBe(105);
    expect(maxOf([])).toBe(0);
  });
});

describe("weekDigest", () => {
  it("adds up one Monday-to-Sunday week: minutes, days, sessions and games by time", () => {
    const cal = buildCalendar(
      [
        row({ gameId: 1, title: "Alpha", playedOn: "2026-12-14", minutes: 60 }),
        row({ gameId: 2, title: "Bravo", playedOn: "2026-12-14", minutes: 30, source: "steam" }),
        row({ gameId: 2, title: "Bravo", playedOn: "2026-12-20", minutes: 45 }),
        row({ gameId: 1, title: "Alpha", playedOn: "2026-12-21", minutes: 99 }), // next week
        row({ gameId: 1, title: "Alpha", playedOn: "2026-12-13", minutes: 99 }), // last week
      ],
      "2026-12-01",
      "2026-12-31",
    );
    const w = weekDigest(cal.days, "2026-12-14");
    expect([w.from, w.to, w.minutes, w.daysPlayed, w.sessions]).toEqual(["2026-12-14", "2026-12-20", 135, 2, 3]);
    expect(w.games).toEqual([{ gameId: 2, title: "Bravo", minutes: 75 }, { gameId: 1, title: "Alpha", minutes: 60 }]);
    expect(weekDigest(cal.days, "2026-11-30")).toMatchObject({ minutes: 0, daysPlayed: 0, sessions: 0, games: [] });
  });
});
