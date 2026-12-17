import { describe, expect, it } from "vitest";
import { agoWords, buildRhythm, dayTitle, lastWeek, levelOf, median, rhythmStart } from "./rhythm.ts";

// 2026-12-16 is a Wednesday.
const TODAY = "2026-12-16";

describe("play rhythm", () => {
  it("starts on the Monday 11 weeks before this week's Monday", () => {
    expect(rhythmStart(TODAY)).toBe("2026-09-28");
    expect(rhythmStart("2026-12-14")).toBe("2026-09-28"); // a Monday
    expect(rhythmStart("2026-12-20")).toBe("2026-09-28"); // a Sunday
  });
  it("always has 84 days, Monday to Sunday down the rows, with days after today marked", () => {
    const r = buildRhythm([], TODAY);
    expect(r.days).toHaveLength(84);
    expect(r.days[0]).toMatchObject({ date: "2026-09-28", row: 0, col: 0, future: false });
    expect(r.days[83]).toMatchObject({ date: "2026-12-20", row: 6, col: 11, future: true });
    expect(r.days.filter((d) => d.future)).toHaveLength(4);
    expect(r.sessionCount).toBe(0);
    expect(r.streak.days).toBe(0);
    expect(r.favourite).toBeNull();
    expect(r.typicalMin).toBeNull();
  });
  it("buckets minutes per day into four levels", () => {
    expect([0, 1, 44, 45, 119, 120, 600].map(levelOf)).toEqual([0, 1, 1, 2, 2, 3, 3]);
    const r = buildRhythm([{ playedOn: "2026-12-12", minutes: 100 }, { playedOn: "2026-12-12", minutes: 60 }, { playedOn: "2026-12-11", minutes: 20 }], TODAY);
    const sat = r.days.find((d) => d.date === "2026-12-12")!;
    expect(sat).toMatchObject({ minutes: 160, level: 3, row: 5 });
    expect(r.days.find((d) => d.date === "2026-12-11")!.level).toBe(1);
    expect(r.totalMin).toBe(180);
  });
  it("ignores sessions outside the window, in the future or empty", () => {
    const r = buildRhythm([{ playedOn: "2026-09-27", minutes: 60 }, { playedOn: "2026-12-17", minutes: 60 }, { playedOn: "2026-12-10", minutes: 0 }], TODAY);
    expect(r.sessionCount).toBe(0);
    expect(r.totalMin).toBe(0);
  });
  it("finds the longest streak and where it ends", () => {
    const s = ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-10", "2026-11-11"].map((playedOn) => ({ playedOn, minutes: 30 }));
    const r = buildRhythm(s, TODAY);
    expect(r.streak).toEqual({ days: 3, endsOn: "2026-11-03" });
    const live = buildRhythm(["2026-12-14", "2026-12-15", "2026-12-16"].map((playedOn) => ({ playedOn, minutes: 10 })), TODAY);
    expect(live.streak).toEqual({ days: 3, endsOn: "2026-12-16" });
  });
  it("picks the weekday with the most play per week", () => {
    // Two Saturdays at 120 min and one Sunday at 100: Saturday averages higher than Sunday.
    const r = buildRhythm([{ playedOn: "2026-12-12", minutes: 120 }, { playedOn: "2026-12-05", minutes: 120 }, { playedOn: "2026-12-06", minutes: 100 }], TODAY);
    expect(r.favourite?.weekday).toBe("Saturday");
    // 11 Saturdays have happened by 16 Dec in the window (28 Sep + 5 .. 12 Dec).
    expect(r.favourite?.avgMin).toBe(Math.round(240 / 11));
  });
  it("counts a day once however many rows it has", () => {
    const r = buildRhythm([{ playedOn: "2026-12-12", minutes: 60 }, { playedOn: "2026-12-12", minutes: 30 }, { playedOn: "2026-12-13", minutes: 90 }], TODAY);
    expect(r.sessionCount).toBe(2);
    expect(r.typicalMin).toBe(90);
    expect(lastWeek([{ playedOn: "2026-12-12", minutes: 60 }, { playedOn: "2026-12-12", minutes: 30 }], TODAY)).toEqual({ minutes: 90, count: 1 });
  });
  it("takes the median session", () => {
    expect(median([])).toBeNull();
    expect(median([30, 90, 60])).toBe(60);
    expect(median([30, 90, 60, 120])).toBe(75);
    const r = buildRhythm([{ playedOn: "2026-12-12", minutes: 30 }, { playedOn: "2026-12-13", minutes: 90 }, { playedOn: "2026-12-14", minutes: 60 }], TODAY);
    expect(r.typicalMin).toBe(60);
  });
  it("labels each column where a month starts", () => {
    const r = buildRhythm([], TODAY);
    expect(r.months[0]).toBeNull(); // Oct starts in the next column
    expect(r.months).toContain("Oct");
    expect(r.months).toContain("Dec");
    expect(r.months.filter(Boolean)).toEqual(["Oct", "Nov", "Dec"]);
  });
  it("words a day for the tooltip", () => {
    expect(dayTitle({ date: "2026-12-12", minutes: 160 })).toBe("Sat 12 Dec, 2h 40m");
    expect(dayTitle({ date: "2026-12-13", minutes: 0 })).toBe("Sun 13 Dec, no play");
  });
  it("sums the last 7 days for one game", () => {
    const s = [
      { playedOn: "2026-12-16", minutes: 60, gameId: 1 },
      { playedOn: "2026-12-10", minutes: 30, gameId: 1 },
      { playedOn: "2026-12-09", minutes: 99, gameId: 1 },
      { playedOn: "2026-12-15", minutes: 45, gameId: 2 },
    ];
    expect(lastWeek(s, TODAY, 1)).toEqual({ minutes: 90, count: 2 });
    expect(lastWeek(s, TODAY)).toEqual({ minutes: 135, count: 3 });
  });
  it("says how long ago", () => {
    expect([TODAY, "2026-12-15", "2026-12-10", "2026-11-25", "2026-08-01"].map((d) => agoWords(d, TODAY))).toEqual(["Today", "Yesterday", "6 days ago", "3 weeks ago", "4 months ago"]);
  });
});
