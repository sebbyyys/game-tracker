import { describe, expect, it } from "vitest";
import { monthTitle, weekdayShort } from "./calendar.ts";
import { countdown, type UpcomingRelease } from "./notifications.ts";
import { daysAgo, groupReleases, isSoon, releaseWhere } from "./releases.ts";

let id = 0;
const game = (releaseDate: string | null, releaseYear: number | null = releaseDate ? Number(releaseDate.slice(0, 4)) : null): UpcomingRelease => ({
  gameId: ++id,
  title: releaseDate ?? String(releaseYear),
  releaseDate,
  releaseYear,
  owned: true,
  status: "backlog",
});
const shape = (g: ReturnType<typeof groupReleases>) => ({
  months: g.months.map((m) => [m.month, m.games.map((x) => x.releaseDate)]),
  years: g.years.map((y) => [y.year, y.games.length]),
});

describe("groupReleases", () => {
  it("keeps this month even when nothing is in it, and no other empty month", () => {
    expect(shape(groupReleases([game("2027-03-02")], "2026-12-21"))).toEqual({ months: [["2026-12", []], ["2027-03", ["2027-03-02"]]], years: [] });
    expect(shape(groupReleases([], "2026-12-21"))).toEqual({ months: [["2026-12", []]], years: [] });
  });

  it("puts today in this month and 1 January in the next year's", () => {
    const g = groupReleases([game("2026-12-31"), game("2027-01-01"), game("2027-12-31")], "2026-12-31");
    expect(shape(g).months).toEqual([["2026-12", ["2026-12-31"]], ["2027-01", ["2027-01-01"]], ["2027-12", ["2027-12-31"]]]);
    expect(monthTitle(`${g.months[1]!.month}-01`)).toBe("January 2027");
  });

  it("groups games with only a year, earliest year first", () => {
    const g = groupReleases([game(null, 2028), game(null, 2027), game(null, 2027), game(null, null)], "2026-12-21");
    expect(shape(g).years).toEqual([[2027, 2], [2028, 1]]);
  });

  it("handles a leap day", () => {
    expect(shape(groupReleases([game("2028-02-29"), game("2028-03-01")], "2028-02-28")).months).toEqual([["2028-02", ["2028-02-29"]], ["2028-03", ["2028-03-01"]]]);
    expect(countdown("2028-02-29", "2028-02-28")).toBe("tomorrow");
    expect(countdown("2028-03-01", "2028-02-28")).toBe("in 2 days");
    expect(weekdayShort("2028-02-29")).toBe("Tue");
    expect(daysAgo("2028-02-29", "2028-03-01")).toBe("yesterday");
  });
});

describe("release wording", () => {
  it("marks today and the next 7 days as soon", () => {
    expect(["2026-12-28", "2026-12-29", "2027-01-04", "2027-01-05"].map((d) => isSoon(d, "2026-12-28"))).toEqual([true, true, true, false]);
    expect(isSoon("2026-12-27", "2026-12-28")).toBe(false);
  });

  it("says how long ago across a year end", () => {
    expect(daysAgo("2026-12-31", "2027-01-01")).toBe("yesterday");
    expect(daysAgo("2026-12-02", "2027-01-01")).toBe("30 days ago");
  });

  it("names where the game is", () => {
    expect(releaseWhere({ owned: true, status: "backlog" })).toBe("In your backlog");
    expect(releaseWhere({ owned: false, status: "backlog" })).toBe("On your wishlist");
    expect(releaseWhere({ owned: true, status: "playing" })).toBe("Now playing");
  });
});
