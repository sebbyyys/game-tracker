import { describe, expect, it } from "vitest";
import { releaseAgeSplit, releaseAgeSentence, type ReleaseAgeData } from "../src/calc/release-age.ts";

const game = (id: number, releaseYear: number | null, releaseDate: string | null = null) => ({ id, releaseYear, releaseDate });
const played = (gameId: number, minutes: number, playedOn = "2026-05-01") => ({ gameId, playedOn, minutes });
const split = (data: Partial<ReleaseAgeData>, ...rest: [Parameters<typeof releaseAgeSplit>[1], number]) => releaseAgeSplit({ games: [], playthroughs: [], completions: [], ...data }, ...rest);
const run = (id: number, gameId: number, playedMin: number, more: object = {}) => ({ id, gameId, playedMin, clockStartMin: 0, startedOn: "2026-01-02", lastPlayedOn: null, endedOn: null, ...more });
const done = (gameId: number, playedMin: number | null, playthroughId: number | null = null, completedOn = "2026-06-01") => ({ gameId, playedMin, playthroughId, completedOn });
const minutes = (r: ReturnType<typeof releaseAgeSplit>) => Object.fromEntries(r.groups.map((g) => [g.label, g.minutes]));

describe("releaseAgeSplit", () => {
  it("puts each game in a group by its age in the year played, at every edge", () => {
    const games = [2027, 2026, 2025, 2024, 2023, 2017, 2016, 1993].map((y) => game(y, y));
    const r = split({ games }, games.map((g) => played(g.id, 10)), 2026);
    expect(minutes(r)).toEqual({ "Out that year": 20, "1 to 2 years old": 20, "3 to 9 years old": 20, "10 years or older": 20 });
    expect(r.total).toBe(80);
    expect(r.year).toBe(2026);
  });

  it("ages a game by the chosen year, not by today", () => {
    const r = split({ games: [game(1, 2020)] }, [played(1, 60, "2021-02-01"), played(1, 90, "2026-02-01")], 2021);
    expect(minutes(r)).toMatchObject({ "1 to 2 years old": 60, "3 to 9 years old": 0 });
    expect(r.total).toBe(60);
  });

  it("uses the release date when there is no year, and shows No release year only with time in it", () => {
    const games = [game(1, null, "2026-03-05"), game(2, null)];
    expect(split({ games }, [played(1, 30)], 2026).groups.map((g) => g.id)).toEqual(["new", "recent", "older", "classic"]);
    const r = split({ games }, [played(1, 30), played(2, 15)], 2026);
    expect(r.groups.at(-1)).toEqual({ id: "unknown", label: "No release year", minutes: 15 });
    expect(minutes(r)["Out that year"]).toBe(30);
  });

  it("leaves out games that are gone and other years", () => {
    const r = split({ games: [game(1, 2000)] }, [played(1, 30, "2025-12-31"), played(1, 40, "2027-01-01"), played(9, 50)], 2026);
    expect(r.total).toBe(0);
    expect(releaseAgeSentence(r)).toBeNull();
  });
});

describe("hours that were never logged day by day", () => {
  const games = [game(1, 2026), game(2, 2010)];

  it("count in the year a game was finished", () => {
    const completions = [done(2, 600), done(1, 90, null, "2025-12-31"), done(1, null)];
    expect(split({ games, completions }, [], 2026)).toMatchObject({ total: 600 });
    expect(split({ games, completions }, [], 2025)).toMatchObject({ total: 90 });
  });

  it("are only what the logged time leaves over, never counted twice", () => {
    const data = { games, playthroughs: [run(7, 2, 600)], completions: [done(2, 600, 7)] };
    const at = (minutes: number, playedOn: string) => ({ ...played(2, minutes, playedOn), playthroughId: 7 });
    expect(split(data, [at(200, "2026-02-01")], 2026).total).toBe(600);
    expect(split(data, [at(700, "2026-02-01")], 2026).total).toBe(700);
    expect(split(data, [at(200, "2025-12-01")], 2026).total).toBe(400);
    expect(split(data, [at(200, "2025-12-01")], 2025).total).toBe(200);
  });

  it("of a run without a finish count when it ended or was last played, without the time from before tracking", () => {
    expect(split({ games, playthroughs: [run(7, 1, 500, { clockStartMin: 300, lastPlayedOn: "2026-03-01" })] }, [], 2026).total).toBe(200);
    expect(split({ games, playthroughs: [run(7, 1, 500, { lastPlayedOn: "2026-01-03", endedOn: "2025-12-30" })] }, [], 2026).total).toBe(0);
    expect(split({ games, playthroughs: [run(7, 1, 500, { startedOn: null })] }, [], 2026).total).toBe(0);
  });

  it("use the run when its completion has no time of its own", () => {
    expect(split({ games, playthroughs: [run(7, 1, 80, { endedOn: "2026-06-01" })], completions: [done(1, null, 7)] }, [], 2026).total).toBe(80);
  });
});

describe("releaseAgeSentence", () => {
  const games = [game(1, 2026), game(2, 2025), game(3, 2020), game(4, 2000), game(5, null)];
  const say = (...parts: [number, number][]) => releaseAgeSentence(split({ games }, parts.map(([id, m]) => played(id, m)), 2026));

  it("says where most of the time went", () => {
    expect(say([3, 61], [1, 39])).toBe("Most of your 2026 play time went to games 3 to 9 years old.");
    expect(say([4, 50])).toBe("All of your 2026 play time went to games 10 years or older.");
  });

  it("says biggest share when no group has more than half", () => {
    expect(say([1, 50], [2, 30], [4, 20])).toBe("The biggest share of your 2026 play time went to games out that year.");
    expect(say([1, 40], [2, 40], [5, 10])).toBe("The biggest shares of your 2026 play time went equally to games out that year and games 1 to 2 years old.");
    expect(say([1, 20], [2, 20], [3, 20])).toBe("The biggest shares of your 2026 play time went equally to games out that year, games 1 to 2 years old and games 3 to 9 years old.");
  });
});
