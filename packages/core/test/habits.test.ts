import { describe, expect, it } from "vitest";
import { addDays, habitSentence, habitTime, playingHabits, playTimeOfDay, timeOfDaySentence, timeOfDayThin, usualWords, type Habits, type SessionPoint } from "../src/index.ts";

/** A Wednesday; its week starts on 2026-12-14. */
const TODAY = "2026-12-16";
/** A day of the week `n` weeks before this one (0 = Monday). */
const day = (n: number, weekday = 0) => addDays("2026-12-14", -7 * n + weekday);
/** One session on the Monday of each of the last `minutes.length` complete weeks, oldest first. */
const weekly = (minutes: number[]): SessionPoint[] => minutes.map((m, i) => ({ playedOn: day(minutes.length - i), minutes: m }));

describe("playingHabits: the usual week", () => {
  it("has nothing to say without sessions", () => {
    const h = playingHabits([], TODAY);
    expect(h).toEqual({ weeks: 0, usual: null, lately: null, weekdaysFrom: null, weekdays: [], favourite: null });
    expect(habitSentence(h)).toBe("After 8 full weeks of play time your usual week shows here. None so far.");
  });

  it("needs 8 complete weeks, and says how many there are", () => {
    const h = playingHabits(weekly([60, 60, 60]), TODAY);
    expect(h).toMatchObject({ weeks: 3, usual: null, lately: null });
    expect(habitSentence(h)).toBe("After 8 full weeks of play time your usual week shows here. 3 so far.");
    expect(h.weekdays).toHaveLength(7);
    expect(playingHabits(weekly([60, 60, 60, 60, 60, 60, 60]), TODAY).usual).toBeNull();
  });

  it("takes the 25th to 75th percentile, to the quarter hour", () => {
    expect(playingHabits(weekly([480, 60, 420, 120, 360, 180, 300, 240]), TODAY)).toMatchObject({ weeks: 8, usual: { from: 165, to: 375 } });
    // 127 minutes rounds to 2h.
    const same = playingHabits(weekly(new Array(8).fill(127)), TODAY);
    expect(same.usual).toEqual({ from: 120, to: 120 });
    expect(same.lately!.against).toBeNull();
    expect(habitSentence(same)).toContain("A usual week is about 2h.");
  });

  it("counts weeks without play as 0", () => {
    const h = playingHabits(weekly([600, 0, 0, 0, 0, 0, 0, 600]), TODAY);
    expect(h).toMatchObject({ weeks: 8, usual: { from: 0, to: 150 } });
    expect(habitSentence(h)).toContain("A usual week is up to 2h 30m.");

    const mostly = playingHabits([{ playedOn: day(8), minutes: 600 }], TODAY);
    expect(mostly).toMatchObject({ weeks: 8, usual: null, lately: null });
    expect(habitSentence(mostly)).toBe("Most of your weeks have no play time, so there is no usual week to show yet.");
  });

  it("starts weeks on Monday and leaves the current one out", () => {
    const base = weekly(new Array(8).fill(60));
    // Sunday belongs to the week before this one; Monday to this one.
    const h = playingHabits([...base, { playedOn: "2026-12-13", minutes: 600 }, { playedOn: "2026-12-14", minutes: 6000 }], TODAY);
    expect(h.weeks).toBe(8);
    expect(h.usual).toEqual({ from: 60, to: 60 });
    const sunday = playingHabits([...weekly(new Array(8).fill(0)), ...Array.from({ length: 8 }, (_, i) => ({ playedOn: day(i + 1, 6), minutes: 45 }))], TODAY);
    expect(sunday.usual).toEqual({ from: 45, to: 45 });
  });

  it("adds up a day's rows before anything else", () => {
    const rows = weekly(new Array(8).fill(30)).flatMap((s) => [s, s, { ...s, minutes: -30 }]);
    expect(playingHabits(rows, TODAY).usual).toEqual({ from: 30, to: 30 });
  });

  it("keeps a week together across the new year", () => {
    const earlier = Array.from({ length: 7 }, (_, i) => ({ playedOn: addDays("2026-11-09", 7 * i), minutes: 90 }));
    const h = playingHabits([...earlier, { playedOn: "2026-12-31", minutes: 45 }, { playedOn: "2027-01-02", minutes: 45 }], "2027-01-06");
    // Weeks from 2026-11-09 to 2027-01-03: seven of 90, none for 28 December's neighbour, then 45 + 45.
    expect(h.weeks).toBe(8);
    expect(h.usual).toEqual({ from: 90, to: 90 });
  });

  it("looks at 52 weeks at most", () => {
    const h = playingHabits([{ playedOn: "2024-01-01", minutes: 9000 }, ...weekly(new Array(52).fill(60))], TODAY);
    expect(h).toMatchObject({ weeks: 52, usual: { from: 60, to: 60 } });
  });
});

describe("playingHabits: lately", () => {
  const against = (older: number, recent: number) => playingHabits(weekly([...new Array(39).fill(older), ...new Array(13).fill(recent)]), TODAY);

  it("compares the last 90 days with the range", () => {
    const below = against(300, 0);
    expect(below.lately).toEqual({ perWeek: 0, against: "below" });
    expect(habitSentence(below)).toContain("Nothing is logged in the last 90 days.");

    const above = against(300, 900);
    expect(above.lately!.against).toBe("above");
    expect(habitSentence(above)).toContain("which is more than usual.");

    const within = playingHabits(weekly(Array.from({ length: 52 }, (_, i) => (i % 2 ? 240 : 360))), TODAY);
    expect(within.usual).toEqual({ from: 240, to: 360 });
    expect(within.lately!.against).toBe("within");
  });

  it("says less than usual without blaming anyone", () => {
    const h = playingHabits(weekly([...Array.from({ length: 39 }, (_, i) => (i % 2 ? 300 : 420)), ...new Array(13).fill(60)]), TODAY);
    expect(h.lately!.against).toBe("below");
    expect(habitSentence(h)).toContain("which is less than usual.");
  });
});

describe("playingHabits: weekdays", () => {
  const saturdays = (n: number, minutes = 120) => Array.from({ length: n }, (_, i) => ({ playedOn: day(i + 1, 5), minutes }));

  it("averages each weekday over the days that have passed, Monday first", () => {
    const h = playingHabits([...saturdays(5), { playedOn: day(2, 0), minutes: 40 }], TODAY);
    expect(h.weekdaysFrom).toBe(day(5, 5));
    expect(h.weekdays[5]).toEqual({ minutes: 120, played: 5, days: 5 });
    expect(h.weekdays[0]).toEqual({ minutes: 8, played: 1, days: 5 });
    expect(h.favourite).toBe(5);
  });

  it("counts today only once something is logged", () => {
    const first = { playedOn: day(4, 2), minutes: 30 };
    expect(playingHabits([first], TODAY).weekdays[2]).toMatchObject({ days: 4, played: 1 });
    expect(playingHabits([first, { playedOn: TODAY, minutes: 30 }], TODAY).weekdays[2]).toMatchObject({ days: 5, played: 2 });
  });

  it("names no favourite on a tie or with under 4 weeks of history", () => {
    const tie = [...saturdays(5), ...Array.from({ length: 5 }, (_, i) => ({ playedOn: day(i + 1, 6), minutes: 120 }))];
    expect(playingHabits(tie, TODAY).favourite).toBeNull();
    const since = (days: number) => playingHabits([{ playedOn: addDays(TODAY, -days), minutes: 60 }], TODAY);
    expect(since(26).favourite).toBeNull();
    expect(since(27).favourite).not.toBeNull();
  });

  it("looks back 12 months", () => {
    const h = playingHabits([{ playedOn: "2024-05-04", minutes: 600 }, ...saturdays(5)], TODAY);
    expect(h.weekdaysFrom).toBe("2025-12-17");
    expect(h.weekdays.reduce((n, d) => n + d.days, 0)).toBe(364);
    expect(h.weekdays[5]).toMatchObject({ played: 5 });
    expect(playingHabits([{ playedOn: "2024-05-04", minutes: 600 }], TODAY)).toMatchObject({ weekdays: [], weekdaysFrom: null, favourite: null });
  });
});

describe("habit words", () => {
  it("writes times and ranges", () => {
    expect([habitTime(0), habitTime(45), habitTime(240), habitTime(380), habitTime(605)]).toEqual(["0m", "45m", "4h", "6h 20m", "10h 05m"]);
    expect(usualWords({ from: 240, to: 540 })).toBe("4h to 9h");
  });

  it("puts the sentence together", () => {
    const h: Habits = { weeks: 52, usual: { from: 240, to: 540 }, lately: { perWeek: 380, against: "within" }, weekdaysFrom: "2025-12-17", weekdays: [], favourite: 5 };
    expect(habitSentence(h)).toBe("A usual week is 4h to 9h. Lately you average 6h 20m, which is about usual. You play most on Saturdays.");
  });
});

describe("playTimeOfDay", () => {
  /** `n` days before today, with these minutes per hour. */
  const at = (n: number, hours: Record<string, number>) => ({ playedOn: addDays(TODAY, -n), minutes: Object.values(hours).reduce((a, b) => a + b, 0), hours });
  /** Two hours on each of five days: exactly enough. */
  const five = (hours: Record<string, number>) => [1, 2, 3, 4, 5].map((n) => at(n, hours));

  it("waits for 10 hours over 5 days, and says how far it is", () => {
    const none = playTimeOfDay([{ playedOn: TODAY, minutes: 600 }], TODAY);
    expect(none).toEqual({ minutes: 0, days: 0, hours: [], mostly: null });
    expect(timeOfDayThin(none)).toBe("Time of day fills in as Steam, a launcher or the timer records your play. None so far.");
    const little = playTimeOfDay([at(0, { "20": 60, "21": 60 }), at(1, { "20": 15 })], TODAY);
    expect(timeOfDayThin(little)).toBe("Time of day fills in as Steam, a launcher or the timer records your play. 2h 15m so far.");
    const fewDays = playTimeOfDay([1, 2, 3, 4].map((n) => at(n, { "20": 60, "21": 60, "22": 60 })), TODAY);
    expect(fewDays.hours).toEqual([]);
    expect(timeOfDayThin(fewDays)).toBe("Time of day fills in as Steam, a launcher or the timer records your play. 12h, on 4 days so far.");
    expect(playTimeOfDay(five({ "20": 60, "21": 59 }), TODAY).hours).toEqual([]);
    expect(playTimeOfDay(five({ "20": 60, "21": 60 }), TODAY).hours).toHaveLength(24);
  });

  it("adds up each hour over the last 12 months only", () => {
    const t = playTimeOfDay([...five({ "20": 60, "21": 60 }), at(364, { "9": 30 }), at(365, { "9": 30 }), at(-1, { "9": 30 }), { playedOn: TODAY, minutes: 500 }], TODAY);
    expect(t).toMatchObject({ minutes: 630, days: 6 });
    expect([t.hours[9], t.hours[20], t.hours[21], t.hours[22]]).toEqual([30, 300, 300, 0]);
  });

  it("names the shortest stretch holding half, also across midnight", () => {
    const night = playTimeOfDay(five({ "23": 60, "0": 60, "1": 10, "13": 20 }), TODAY);
    expect(night.mostly).toEqual({ from: 23, to: 1 });
    expect(timeOfDaySentence(night)).toBe("You mostly play between 23:00 and 01:00.");
    const over = playTimeOfDay(five({ "22": 40, "23": 40, "0": 40, "12": 50 }), TODAY);
    expect(over.mostly).toEqual({ from: 22, to: 1 });
    expect(timeOfDaySentence(over)).toBe("You mostly play between 22:00 and 01:00.");
  });

  it("says nothing when half of the play needs more than 8 hours", () => {
    const even = Object.fromEntries(Array.from({ length: 24 }, (_, h) => [String(h), 30]));
    const t = playTimeOfDay(five(even), TODAY);
    expect(t.hours).toHaveLength(24);
    expect(t.mostly).toBeNull();
    expect(timeOfDaySentence(t)).toBeNull();
    // Exactly 8 hours is still said.
    const eight = Object.fromEntries(Array.from({ length: 16 }, (_, h) => [String(h), 30]));
    expect(playTimeOfDay(five(eight), TODAY).mostly).toEqual({ from: 0, to: 8 });
  });
});
