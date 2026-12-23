import { describe, expect, it } from "vitest";
import { releaseAgeSplit, releaseAgeSentence } from "../src/calc/release-age.ts";

const game = (id: number, releaseYear: number | null, releaseDate: string | null = null) => ({ id, releaseYear, releaseDate });
const played = (gameId: number, minutes: number, playedOn = "2026-05-01") => ({ gameId, playedOn, minutes });
const minutes = (r: ReturnType<typeof releaseAgeSplit>) => Object.fromEntries(r.groups.map((g) => [g.label, g.minutes]));

describe("releaseAgeSplit", () => {
  it("puts each game in a group by its age in the year played, at every edge", () => {
    const games = [2027, 2026, 2025, 2024, 2023, 2017, 2016, 1993].map((y) => game(y, y));
    const r = releaseAgeSplit({ games }, games.map((g) => played(g.id, 10)), 2026);
    expect(minutes(r)).toEqual({ "Out that year": 20, "1 to 2 years old": 20, "3 to 9 years old": 20, "10 years or older": 20 });
    expect(r.total).toBe(80);
    expect(r.year).toBe(2026);
  });

  it("ages a game by the chosen year, not by today", () => {
    const r = releaseAgeSplit({ games: [game(1, 2020)] }, [played(1, 60, "2021-02-01"), played(1, 90, "2026-02-01")], 2021);
    expect(minutes(r)).toMatchObject({ "1 to 2 years old": 60, "3 to 9 years old": 0 });
    expect(r.total).toBe(60);
  });

  it("uses the release date when there is no year, and shows No release year only with time in it", () => {
    const games = [game(1, null, "2026-03-05"), game(2, null)];
    expect(releaseAgeSplit({ games }, [played(1, 30)], 2026).groups.map((g) => g.id)).toEqual(["new", "recent", "older", "classic"]);
    const r = releaseAgeSplit({ games }, [played(1, 30), played(2, 15)], 2026);
    expect(r.groups.at(-1)).toEqual({ id: "unknown", label: "No release year", minutes: 15 });
    expect(minutes(r)["Out that year"]).toBe(30);
  });

  it("leaves out games that are gone and other years", () => {
    const r = releaseAgeSplit({ games: [game(1, 2000)] }, [played(1, 30, "2025-12-31"), played(1, 40, "2027-01-01"), played(9, 50)], 2026);
    expect(r.total).toBe(0);
    expect(releaseAgeSentence(r)).toBeNull();
  });
});

describe("releaseAgeSentence", () => {
  const games = [game(1, 2026), game(2, 2025), game(3, 2020), game(4, 2000), game(5, null)];
  const say = (...parts: [number, number][]) => releaseAgeSentence(releaseAgeSplit({ games }, parts.map(([id, m]) => played(id, m)), 2026));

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
