import { describe, expect, it } from "vitest";
import { DUO, LINE, SOLID, TILES } from "./art.ts";
import { tileFit, tilePaths } from "./fit.ts";

const NAMES = [
  "achievements", "activity", "again", "alert", "backlog", "calendar", "completed", "dashboard", "drop", "lists",
  "pause", "pick", "pin", "playing", "rare", "settings", "start", "time", "wishlist",
];

describe("the drawings", () => {
  it.each(Object.entries({ LINE, DUO, SOLID, TILES }))("%s has every icon", (_, set) => {
    expect(Object.keys(set).sort()).toEqual(NAMES);
  });

  it("line, duo and solid icons have at least one part, and only parts a to d", () => {
    for (const set of [LINE, DUO, SOLID])
      for (const [name, drawing] of Object.entries(set)) {
        expect(Object.keys(drawing).length, name).toBeGreaterThan(0);
        for (const [part, d] of Object.entries(drawing)) {
          expect("abcd", name).toContain(part);
          expect(d, `${name} ${part}`).toMatch(/^[Mm]/);
        }
      }
  });

  it("tiles are 9 by 9 and use only # o e and .", () => {
    for (const [name, rows] of Object.entries(TILES)) {
      expect(rows, name).toHaveLength(9);
      for (const row of rows) expect(row, name).toMatch(/^[#oe.]{9}$/);
    }
  });
});

describe("tiles as paths", () => {
  it("draws one rectangle for each run of the same cells, by part", () => {
    expect(tilePaths(["##.oo", ".e#e."])).toEqual({
      a: "M0 0h2v1h-2zM2 1h1v1h-1z",
      b: "M3 0h2v1h-2z",
      e: "M1 1h1v1h-1zM3 1h1v1h-1z",
    });
  });
});

describe("the size of a tiles icon", () => {
  it("takes a whole number of pixels per block and keeps the box it was given", () => {
    expect(tileFit()).toEqual({ size: 18, margin: -1 });
    expect(tileFit(16)).toEqual({ size: 18, margin: -1 });
    expect(tileFit(18)).toEqual({ size: 18, margin: 0 });
    expect(tileFit(30)).toEqual({ size: 27, margin: 1.5 });
    expect(tileFit(32)).toEqual({ size: 36, margin: -2 });
  });

  it("gives way to the solid drawing under 16px", () => {
    for (const px of [11, 12, 14, 15]) expect(tileFit(px)).toBe("solid");
    expect(tileFit(undefined, true)).toBe("solid");
    expect(tileFit(18, true)).toBe("solid");
  });
});
