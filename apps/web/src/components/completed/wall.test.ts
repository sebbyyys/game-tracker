import { describe, expect, it } from "vitest";
import { coverName, coverWidth, isSteamHeader, yearSections } from "./wall.ts";

const row = (id: number, year: number | null) => ({ id, year });
const yearOf = (r: { year: number | null }) => r.year;
const shape = (s: ReturnType<typeof yearSections<ReturnType<typeof row>>>) => s?.map((x) => [x.year, x.rows.map((r) => r.id)]);

describe("yearSections", () => {
  const newest = [row(1, 2026), row(2, 2026), row(3, 2025), row(4, 2023), row(5, null)];

  it("cuts date-sorted rows into years, newest first, undated last", () => {
    expect(shape(yearSections(newest, yearOf, { id: "date", desc: true }))).toEqual([[2026, [1, 2]], [2025, [3]], [2023, [4]], [null, [5]]]);
    expect(shape(yearSections(newest, yearOf, undefined))).toEqual(shape(yearSections(newest, yearOf, { id: "date", desc: true })));
  });

  it("follows an oldest-first sort and still ends on the undated", () => {
    const oldest = [row(4, 2023), row(3, 2025), row(1, 2026), row(5, null)];
    expect(yearSections(oldest, yearOf, { id: "date", desc: false })?.map((s) => s.year)).toEqual([2023, 2025, 2026, null]);
  });

  it("puts undated rows last wherever they come from", () => {
    expect(shape(yearSections([row(5, null), row(1, 2026)], yearOf, undefined))).toEqual([[2026, [1]], [null, [5]]]);
  });

  it("gives one ungrouped wall for any other sort", () => {
    expect(yearSections(newest, yearOf, { id: "score", desc: true })).toBeNull();
    expect(yearSections(newest, yearOf, { id: "title", desc: false })).toBeNull();
  });

  it("has no sections when there are no rows", () => {
    expect(yearSections([], yearOf, undefined)).toEqual([]);
  });
});

describe("coverWidth", () => {
  it("makes covers larger when there are few", () => {
    expect([1, 3, 6, 12, 60].map(coverWidth)).toEqual([200, 200, 170, 170, 140]);
  });
});

describe("isSteamHeader", () => {
  it("knows Steam's header shape from box art and other pictures", () => {
    expect(isSteamHeader(460, 215)).toBe(true);
    expect(isSteamHeader(920, 430)).toBe(true);
    expect(isSteamHeader(600, 900)).toBe(false);
    expect(isSteamHeader(1920, 1080)).toBe(false);
    expect(isSteamHeader(0, 0)).toBe(false);
  });
});

describe("coverName", () => {
  it("says title, score and year, and what is missing", () => {
    expect(coverName("Portal 2", 10, 2026, true)).toBe("Portal 2, score 10 out of 10, finished in 2026, 100%");
    expect(coverName("Valheim", null, null, null)).toBe("Valheim, not scored, no finish date");
  });
});
