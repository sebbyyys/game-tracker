import { describe, expect, it } from "vitest";
import { cropRect, containRect, mostlyWide, SIZES, TILE_MAX, TILE_MIN, WALL_MAX, wallFrame, wallLayout, WIDE_MAX, WIDE_MIN, type Rect, type SizeKey, type TileShape } from "./layout.ts";

const counts = [1, 2, 3, 5, 7, 12, 13, 24, 30, 31, 60, 75];
const sizes = Object.keys(SIZES) as SizeKey[];
const shapes: [TileShape, number, number][] = [["auto", TILE_MIN, TILE_MAX], ["wide", WIDE_MIN, WIDE_MAX]];
const columns = (rects: Rect[]) => rects.filter((r) => r.y === rects[0]!.y).length;
const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;

describe.each(sizes.flatMap((size) => shapes.map((s) => [size, ...s] as const)))("wall layout, %s, %s tiles", (size, shape, min, max) => {
  const { w: W, h: H, top, bottom } = SIZES[size];
  const area = wallFrame(size, 180);

  it.each(counts)("%i games: inside the safe area, no overlap, tiles in shape", (n) => {
    const rects = wallLayout(n, area, shape);
    expect(rects).toHaveLength(Math.min(n, WALL_MAX));
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(W + 0.01);
      expect(r.y).toBeGreaterThanOrEqual(top);
      expect(r.y + r.h).toBeLessThanOrEqual(H - bottom - 180 + 0.01);
      expect(r.x).toBeGreaterThanOrEqual(area.x - 0.01);
      expect(r.x + r.w).toBeLessThanOrEqual(area.x + area.w + 0.01);
      expect(r.w / r.h).toBeGreaterThanOrEqual(min - 0.001);
      expect(r.w / r.h).toBeLessThanOrEqual(max + 0.001);
    }
    rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)));
  });

  it.each(counts)("%i games: the last row is at least half full, or centred", (n) => {
    const rects = wallLayout(n, area, shape);
    const last = rects.filter((r) => r.y === rects.at(-1)!.y);
    const left = last[0]!.x - area.x;
    const right = area.x + area.w - (last.at(-1)!.x + last.at(-1)!.w);
    expect(Math.abs(left - right)).toBeLessThan(0.01);
    expect(last.length * 2).toBeGreaterThanOrEqual(columns(rects));
  });
});

it("uses the columns that suit the number of games", () => {
  const area = wallFrame("post", 180);
  const cols = (n: number) => columns(wallLayout(n, area));
  expect(cols(1)).toBe(1);
  for (const n of [2, 3, 4]) expect(cols(n)).toBe(2);
  for (const n of [5, 7, 12]) expect([3, 4]).toContain(cols(n));
  for (const n of [13, 24, 30]) expect([5, 6]).toContain(cols(n));
  for (const n of [31, 60]) expect(cols(n)).toBeGreaterThanOrEqual(6);
});

it("uses fewer columns for wide tiles", () => {
  const area = wallFrame("post", 180);
  const cols = (n: number) => columns(wallLayout(n, area, "wide"));
  expect(cols(1)).toBe(1);
  for (const n of [2, 3, 5]) expect([1, 2]).toContain(cols(n));
  for (const n of [7, 12, 13]) expect([2, 3]).toContain(cols(n));
  for (const n of [24, 30]) expect([3, 4]).toContain(cols(n));
  for (const n of [31, 60]) expect([4, 5, 6]).toContain(cols(n));
});

describe("mostly wide pictures", () => {
  const wide = { naturalWidth: 460, naturalHeight: 215 };
  const tall = { naturalWidth: 600, naturalHeight: 900 };

  it("is more than half of the pictures there are", () => {
    expect(mostlyWide([wide, wide, tall])).toBe(true);
    expect(mostlyWide([wide, tall, tall])).toBe(false);
    // Games without a picture don't count either way.
    expect(mostlyWide([wide, null, null, null])).toBe(true);
    expect(mostlyWide([tall, null, null])).toBe(false);
  });

  it("keeps the tall wall on a tie, and with no pictures at all", () => {
    expect(mostlyWide([wide, tall])).toBe(false);
    expect(mostlyWide([wide, tall, null])).toBe(false);
    expect(mostlyWide([null, null])).toBe(false);
    expect(mostlyWide([])).toBe(false);
  });

  it("counts a square picture as not wide", () => {
    expect(mostlyWide([{ naturalWidth: 500, naturalHeight: 500 }])).toBe(false);
  });
});

it("crops as object-fit cover does, at the saved point and zoom", () => {
  const box = { x: 0, y: 0, w: 100, h: 100 };
  expect(cropRect(200, 100, box)).toEqual({ x: -50, y: 0, w: 200, h: 100 });
  expect(cropRect(200, 100, box, { x: 0, y: 50, zoom: 1, fit: "fill" })).toEqual({ x: 0, y: 0, w: 200, h: 100 });
  expect(cropRect(200, 100, box, { x: 100, y: 50, zoom: 1, fit: "fill" })).toEqual({ x: -100, y: 0, w: 200, h: 100 });
  // Zoom 2 about the middle: twice the size, the middle stays put.
  expect(cropRect(100, 100, box, { x: 50, y: 50, zoom: 2, fit: "fill" })).toEqual({ x: -50, y: -50, w: 200, h: 200 });
  expect(containRect(200, 100, box)).toEqual({ x: 0, y: 25, w: 100, h: 50 });
});

it("shares the gaps between the rows of wide tiles", () => {
  const rects = wallLayout(13, wallFrame("post", 180), "wide");
  const rows = [...new Set(rects.map((r) => r.y))].map((y) => rects.filter((r) => r.y === y).length);
  expect(rows).toEqual([3, 3, 3, 2, 2]);
});
