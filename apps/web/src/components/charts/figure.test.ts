import { describe, expect, it } from "vitest";
import { figureAt, offLine } from "./figure.ts";

const bar = (x: number, top: number) => ({ x, w: 16, top });

describe("figureAt", () => {
  it("sits over its bar when nothing is in the way", () => {
    expect(figureAt([bar(0, 100), bar(30, 60), bar(60, 100)], 1, "10h 50m", 200)).toEqual({ x: 38, y: 54 });
  });
  it("moves aside from a taller neighbour", () => {
    const { x, y } = figureAt([bar(60, 20), bar(90, 80)], 1, "2h 10m", 200);
    expect(x - 21).toBeGreaterThan(76);
    expect(y).toBe(74);
  });
  it("stays inside the chart unless a taller bar on its left pushes it out", () => {
    expect(figureAt([bar(150, 90), bar(184, 40)], 1, "2h 10m", 200).x).toBe(179);
    expect(figureAt([bar(150, 10), bar(184, 40)], 1, "2h 10m", 200).x).toBe(192);
  });
  it("goes above the neighbours when there is no room beside them", () => {
    expect(figureAt([bar(10, 20), bar(30, 80), bar(50, 30)], 1, "2h 10m", 200).y).toBe(14);
  });
});

describe("offLine", () => {
  it("lifts a figure that a gridline would strike through, and leaves the others", () => {
    expect(offLine(60, [90, 55])).toBe(52);
    expect(offLine(60, [90, 20])).toBe(60);
  });
});
