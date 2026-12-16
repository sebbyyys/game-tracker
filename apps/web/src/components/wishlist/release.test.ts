import { describe, expect, it } from "vitest";
import { atLowestEver, decadeOf, isNotOutYet, releaseStatus, sortDecades, todayIso } from "./release.ts";

const g = (year: number | null, releaseDate: string | null = null, currentMinor: number | null = null) => ({ year, releaseDate, price: { currentMinor } });
const TODAY = "2026-12-16";

describe("releaseStatus", () => {
  it("trusts an exact date", () => {
    expect(releaseStatus(g(2026, "2026-12-16"), TODAY)).toBe("out");
    expect(releaseStatus(g(2026, "2026-12-17"), TODAY)).toBe("soon");
    expect(releaseStatus(g(2020, "2027-01-01", 999), TODAY)).toBe("soon");
  });
  it("uses the year when there is no date", () => {
    expect(releaseStatus(g(2019), TODAY)).toBe("out");
    expect(releaseStatus(g(2028), TODAY)).toBe("soon");
  });
  it("this year or unknown year: a store price means out, otherwise coming soon", () => {
    expect(releaseStatus(g(2026), TODAY)).toBe("soon");
    expect(releaseStatus(g(2026, null, 1999), TODAY)).toBe("out");
    expect(releaseStatus(g(null), TODAY)).toBe("soon");
    expect(releaseStatus(g(null, null, 500), TODAY)).toBe("out");
  });
});

describe("decadeOf and sortDecades", () => {
  it("groups years by decade", () => {
    expect(decadeOf({ year: 2024 })).toBe("2020s");
    expect(decadeOf({ year: 1999 })).toBe("1990s");
    expect(decadeOf({ year: null, releaseDate: "2011-05-01" })).toBe("2010s");
    expect(decadeOf({ year: null })).toBe("Unknown");
  });
  it("sorts newest first with Unknown last", () => {
    expect(sortDecades(["2010s", "Unknown", "2020s", "2000s", "2020s"])).toEqual(["2020s", "2010s", "2000s", "Unknown"]);
  });
});

describe("price helpers", () => {
  it("isNotOutYet needs no price and not out", () => {
    expect(isNotOutYet({ ...g(2030), price: { currentMinor: null, effectiveMinor: null } }, TODAY)).toBe(true);
    expect(isNotOutYet({ ...g(2030), price: { currentMinor: null, effectiveMinor: 999 } }, TODAY)).toBe(false);
    expect(isNotOutYet({ ...g(2010), price: { currentMinor: null, effectiveMinor: null } }, TODAY)).toBe(false);
  });
  it("atLowestEver", () => {
    expect(atLowestEver({ currentMinor: 500, lowestMinor: 500, overrideMinor: null })).toBe(true);
    expect(atLowestEver({ currentMinor: 600, lowestMinor: 500, overrideMinor: null })).toBe(false);
    expect(atLowestEver({ currentMinor: 400, lowestMinor: 500, overrideMinor: 300 })).toBe(false);
  });
  it("todayIso pads", () => expect(todayIso(new Date(2026, 0, 5))).toBe("2026-01-05"));
});
