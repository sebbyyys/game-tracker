import { describe, expect, it } from "vitest";
import { weekSentence, weekStartOf, weekSummary, type WeekPart } from "../src/index.ts";

describe("weekStartOf", () => {
  it("starts on Monday", () => {
    expect(weekStartOf("2026-12-21")).toBe("2026-12-21"); // Monday
    expect(weekStartOf("2026-12-27")).toBe("2026-12-21"); // Sunday
    expect(weekStartOf("2027-01-01")).toBe("2026-12-28"); // across the year end
  });
});

describe("weekSummary", () => {
  const today = "2026-12-24"; // Thursday
  it("sums this week against last week", () => {
    const s = weekSummary(
      [
        { playedOn: "2026-12-21", minutes: 60 },
        { playedOn: "2026-12-24", minutes: 30 },
        { playedOn: "2026-12-24", minutes: 15 },
        { playedOn: "2026-12-20", minutes: 100 },
        { playedOn: "2026-12-14", minutes: 20 },
        { playedOn: "2026-12-13", minutes: 999 },
        { playedOn: "2026-12-25", minutes: 500 },
        { playedOn: "2026-12-22", minutes: 0 },
      ],
      [],
      today,
    );
    // Today is a Thursday, so last week counts up to Thursday the 17th: Sunday the 20th is in its total but not in the comparison.
    expect(s).toMatchObject({ weekStart: "2026-12-21", prevStart: "2026-12-14", thisMin: 105, lastMin: 120, lastToDateMin: 20, deltaMin: 85, sessions: 3, days: 2, unlockCount: 0 });
  });
  it("lists the newest three unlocks of this week", () => {
    const a = (id: number, on: string | null) => ({ id, gameId: 1, name: `A${id}`, unlockedOn: on });
    const s = weekSummary([], [a(1, "2026-12-20"), a(2, "2026-12-21"), a(3, "2026-12-23"), a(4, "2026-12-23"), a(5, "2026-12-24"), a(6, null)], today);
    expect(s.unlockCount).toBe(4);
    expect(s.unlocks.map((u) => u.name)).toEqual(["A5", "A4", "A3"]);
  });
  it("handles an empty week", () => {
    expect(weekSummary([], [], today)).toMatchObject({ thisMin: 0, lastMin: 0, lastToDateMin: 0, deltaMin: 0, sessions: 0, unlocks: [] });
  });
});

describe("weekSummary compares the same days of both weeks", () => {
  const s = (playedOn: string, minutes: number) => ({ playedOn, minutes });
  const lastWeek = [s("2026-12-14", 60), s("2026-12-15", 45), s("2026-12-19", 600), s("2026-12-20", 300)];

  it("on a Monday, against last Monday only", () => {
    expect(weekSummary([...lastWeek, s("2026-12-21", 90)], [], "2026-12-21")).toMatchObject({ thisMin: 90, lastMin: 1005, lastToDateMin: 60, deltaMin: 30 });
  });
  it("on a Monday with nothing logged yet, keeps last week's total", () => {
    expect(weekSummary(lastWeek, [], "2026-12-21")).toMatchObject({ thisMin: 0, lastMin: 1005, lastToDateMin: 60, deltaMin: -60 });
  });
  it("includes the same weekday of last week", () => {
    expect(weekSummary(lastWeek, [], "2026-12-22").lastToDateMin).toBe(105);
  });
  it("on a Sunday, against the whole of last week", () => {
    expect(weekSummary([...lastWeek, s("2026-12-27", 100)], [], "2026-12-27")).toMatchObject({ thisMin: 100, lastMin: 1005, lastToDateMin: 1005, deltaMin: -905 });
  });
  it("with no play last week, the difference is this week's time", () => {
    expect(weekSummary([s("2026-12-21", 75), s("2026-12-13", 999)], [], "2026-12-23")).toMatchObject({ thisMin: 75, lastMin: 0, lastToDateMin: 0, deltaMin: 75 });
  });
  it("works when last week runs over the year end", () => {
    const sessions = [s("2026-12-28", 30), s("2026-12-29", 40), s("2026-12-31", 500), s("2027-01-01", 200), s("2027-01-04", 10), s("2027-01-05", 20)];
    expect(weekSummary(sessions, [], "2027-01-05")).toMatchObject({ weekStart: "2027-01-04", prevStart: "2026-12-28", thisMin: 30, lastMin: 770, lastToDateMin: 70, deltaMin: -40 });
  });
  it("works when this week runs over the year end", () => {
    const sessions = [s("2026-12-25", 60), s("2026-12-26", 90), s("2026-12-31", 15), s("2027-01-01", 25)];
    expect(weekSummary(sessions, [], "2027-01-01")).toMatchObject({ weekStart: "2026-12-28", prevStart: "2026-12-21", thisMin: 40, lastMin: 150, lastToDateMin: 60, deltaMin: -20 });
  });
});

describe("weekSentence", () => {
  const today = "2026-12-24"; // Thursday
  const s = (gameId: number, playedOn: string, minutes: number) => ({ gameId, title: `Game ${gameId}`, playedOn, minutes });
  const f = (gameId: number, completedOn: string) => ({ gameId, title: `Game ${gameId}`, completedOn });
  /** Games in brackets, so a test shows which parts open one. */
  const text = (parts: WeekPart[] | null) => parts?.map((p) => (typeof p === "string" ? p : `[${p.title}]`)).join("") ?? null;
  const say = (sessions: ReturnType<typeof s>[], finishes: ReturnType<typeof f>[] = []) => text(weekSentence(sessions, finishes, today));

  it("says the time, days, main game and a finish", () => {
    expect(say([s(1, "2026-12-21", 200), s(2, "2026-12-22", 60), s(1, "2026-12-23", 60)], [f(3, "2026-12-23")])).toBe(
      "You've played 5h 20m over 3 days this week, mostly [Game 1], and finished [Game 3].",
    );
  });
  it("says all of it with one game, and leaves out the days when there is one", () => {
    expect(say([s(1, "2026-12-23", 90)])).toBe("You've played 1h 30m this week, all of it [Game 1].");
    expect(say([s(1, "2026-12-22", 30), s(1, "2026-12-23", 30)])).toBe("You've played 1h 00m over 2 days this week, all of it [Game 1].");
  });
  it("names two finishes and counts three or more, each game once", () => {
    const played = [s(1, "2026-12-23", 60)];
    expect(say(played, [f(3, "2026-12-23"), f(2, "2026-12-22"), f(2, "2026-12-23")])).toBe("You've played 1h 00m this week, all of it [Game 1], and finished [Game 2] and [Game 3].");
    expect(say(played, [f(2, "2026-12-22"), f(3, "2026-12-22"), f(4, "2026-12-22")])).toBe("You've played 1h 00m this week, all of it [Game 1], and finished 3 games.");
    expect(say(played, [f(1, "2026-12-22")])).toBe("You've played 1h 00m this week, all of it [Game 1], and finished it.");
  });
  it("says a finish with no time logged", () => {
    expect(say([s(1, "2026-12-15", 60)], [f(2, "2026-12-21")])).toBe("You finished [Game 2] this week.");
    expect(say([], [f(2, "2026-12-21"), f(3, "2026-12-21")])).toBe("You finished [Game 2] and [Game 3] this week.");
  });
  it("falls back to the whole of last week, Monday to Sunday", () => {
    expect(say([s(1, "2026-12-14", 250), s(2, "2026-12-20", 120), s(3, "2026-12-13", 999)])).toBe("Nothing logged yet this week. Last week you played 6h 10m, mostly [Game 1].");
    expect(say([s(1, "2026-12-18", 370)], [f(1, "2026-12-20")])).toBe("Nothing logged yet this week. Last week you played 6h 10m, all of it [Game 1].");
  });
  it("says nothing when neither week has anything", () => {
    expect(say([])).toBeNull();
    expect(say([s(1, "2026-12-13", 60), s(1, "2026-12-23", 0), s(1, "2026-12-25", 60)], [f(1, "2026-12-13"), f(2, "2026-12-25")])).toBeNull();
  });
});
