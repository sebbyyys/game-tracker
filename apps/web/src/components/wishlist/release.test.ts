import { describe, expect, it } from "vitest";
import { atLowestEver, decadeOf, isNotOutYet, longDate, relativeUntil, releaseSection, releaseSortKey, releaseStatus, releaseText, sectionLabel, sortDecades, titleSortKey, todayIso } from "./release.ts";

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

describe("releaseSection", () => {
  const f = (o: Record<string, unknown>) => ({ year: null, releaseDate: null, releaseNote: null, earlyAccess: null, price: { currentMinor: null }, ...o }) as Parameters<typeof releaseSection>[0];
  it("puts early access first, whatever the date", () => {
    expect(releaseSection(f({ earlyAccess: true, releaseDate: "2027-05-01", year: 2027 }), TODAY)).toBe("early");
    expect(releaseSection(f({ earlyAccess: true }), TODAY)).toBe("early");
  });
  it("splits unreleased games by whether the day is known", () => {
    expect(releaseSection(f({ releaseDate: "2027-03-12", year: 2027 }), TODAY)).toBe("date");
    expect(releaseSection(f({ year: 2027, releaseNote: "Q2 2027" }), TODAY)).toBe("soon");
    expect(releaseSection(f({}), TODAY)).toBe("soon");
  });
  it("released games are out", () => {
    expect(releaseSection(f({ releaseDate: "2026-12-16" }), TODAY)).toBe("out");
    expect(releaseSection(f({ year: 2015 }), TODAY)).toBe("out");
    expect(releaseSection(f({ year: 2026, price: { currentMinor: 100 } }), TODAY)).toBe("out");
  });
  it("labels", () => expect(["out", "early", "date", "soon"].map((s) => sectionLabel(s as "out"))).toEqual(["Out now", "Early access", "Date announced", "Coming soon"]));
  it("early access games are never Not out yet", () => {
    const p = { currentMinor: null, effectiveMinor: null };
    expect(isNotOutYet({ ...g(2027), earlyAccess: true, price: p }, TODAY)).toBe(false);
    expect(isNotOutYet({ ...g(2027), earlyAccess: false, price: p }, TODAY)).toBe(true);
  });
});

describe("release text", () => {
  it("writes dates", () => expect(longDate("2027-03-12")).toBe("12 Mar 2027"));
  it("relative distance", () => {
    expect(relativeUntil("2026-12-16", TODAY)).toBe("today");
    expect(relativeUntil("2026-12-17", TODAY)).toBe("tomorrow");
    expect(relativeUntil("2026-12-21", TODAY)).toBe("in 5 days");
    expect(relativeUntil("2027-01-06", TODAY)).toBe("in 3 weeks");
    expect(relativeUntil("2027-03-16", TODAY)).toBe("in 3 months");
    expect(relativeUntil("2029-06-16", TODAY)).toBe("in 3 years");
  });
  it("shows a date, a note, the year, or To be announced", () => {
    const f = (o: Record<string, unknown>) => ({ year: null, releaseDate: null, releaseNote: null, earlyAccess: null, price: { currentMinor: null }, ...o }) as Parameters<typeof releaseText>[0];
    expect(releaseText(f({ releaseDate: "2027-03-12", year: 2027 }), TODAY)).toEqual({ text: "12 Mar 2027", relative: "in 3 months" });
    expect(releaseText(f({ year: 2027, releaseNote: "Q2 2027" }), TODAY)).toEqual({ text: "Q2 2027", relative: null });
    expect(releaseText(f({ year: 2027 }), TODAY)).toMatchObject({ text: "2027", relative: null });
    expect(releaseText(f({}), TODAY)).toEqual({ text: "TBA", relative: null, full: "To be announced" });
    expect(releaseText(f({ year: 2027, releaseNote: "To be announced" }), TODAY)).toEqual({ text: "TBA", relative: null, full: "To be announced" });
    expect(releaseText(f({ year: 2019, releaseDate: "2019-05-01" }), TODAY)).toEqual({ text: "2019", relative: null });
    expect(releaseText(f({ earlyAccess: true, year: 2024, releaseDate: "2024-02-01" }), TODAY)).toEqual({ text: "2024", relative: null });
  });
  it("sort keys: date announced goes soonest first under the default title sort", () => {
    const a = { ...g(2027, "2027-03-12"), title: "Zed" };
    const b = { ...g(2027, "2027-01-05"), title: "Alpha" };
    const c = { ...g(2027, "2027-01-05"), title: "Beta" };
    const keys = [a, b, c].map((x) => titleSortKey(x, TODAY));
    expect([...keys].sort()).toEqual([keys[1], keys[2], keys[0]]);
    expect(titleSortKey({ ...g(2010), title: "Zed" }, TODAY)).toBe("zed");
    expect(releaseSortKey(g(2027, "2027-03-12"))).toBe("2027-03-12");
    expect(releaseSortKey(g(2019))).toBe("2019-12-31");
    expect(releaseSortKey(g(null))).toBeNull();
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
