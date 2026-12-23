/** Sizes of the share cards and where things go on them. Pure, so the year wall's layout is unit tested. */
import { DEFAULT_FOCUS, shapeOf, type ArtFocus } from "@gt/core";

export type SizeKey = "post" | "story" | "square";

/** `top` and `bottom` are kept free of text and covers: a phone story puts its own buttons there. */
export const SIZES: Record<SizeKey, { w: number; h: number; label: string; top: number; bottom: number }> = {
  post: { w: 1080, h: 1350, label: "Post 4:5", top: 0, bottom: 0 },
  story: { w: 1080, h: 1920, label: "Story 9:16", top: 250, bottom: 340 },
  square: { w: 1080, h: 1080, label: "Square", top: 0, bottom: 0 },
};

/** One hundredth of a card's width: every size in the design is a multiple of it. */
export const U = 10.8;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A wall tile may be as tall as a box cover (2:3) and as wide as a video (16:9). */
export const TILE_MIN = 2 / 3;
export const TILE_MAX = 16 / 9;
/** Wide tiles, for a year whose pictures are mostly wide: around Steam's header, 460 by 215. */
export const WIDE_MIN = 1.5;
export const WIDE_MAX = 2.14;
/** Beyond this many games the wall shows the best 59 and a "+N" tile. */
export const WALL_MAX = 60;

export const WALL_GAP = 1.4 * U;

/** The margins of the year wall and the room for its covers, above a footer of the given height. */
export function wallFrame(size: SizeKey, footerHeight: number): Rect & { side: number; footerBottom: number } {
  const { w, h } = SIZES[size];
  const side = 4 * U;
  const top = size === "story" ? 27 * U : side;
  const bottom = size === "story" ? 36 * U : side;
  return { x: side, y: top, w: w - 2 * side, h: h - top - bottom - footerHeight - side, side, footerBottom: h - bottom };
}

export type TileShape = "auto" | "wide";

/** How wide or tall a tile may be, and the column counts that suit each number of games. */
const TILES: Record<TileShape, { min: number; max: number; columns: (n: number) => number[] }> = {
  auto: { min: TILE_MIN, max: TILE_MAX, columns: (n) => (n <= 1 ? [1] : n <= 4 ? [2] : n <= 12 ? [3, 4] : n <= 30 ? [5, 6] : [6, 7, 8, 9, 10]) },
  wide: { min: WIDE_MIN, max: WIDE_MAX, columns: (n) => (n <= 1 ? [1] : n <= 6 ? [1, 2] : n <= 15 ? [2, 3] : n <= 30 ? [3, 4] : [4, 5, 6]) },
};

/** Whether the wall wants wide tiles: of the games that have a picture, more than half only came up with a wide one. */
export function mostlyWide(pictures: readonly ({ naturalWidth: number; naturalHeight: number } | null)[]): boolean {
  const have = pictures.filter((p) => p !== null);
  return have.filter((p) => shapeOf(p.naturalWidth, p.naturalHeight) === "wide").length * 2 > have.length;
}

/**
 * Where each of `count` covers goes inside `area`. Of the column counts that suit this many games, the one that fills the
 * most room with the fewest holes wins; tiles keep a cover-like (or header-like) shape, the block is centred, and so is
 * a short last row. Wide tiles are few to a row, so there the gaps are shared out (13 games: 3, 3, 3, 2, 2) rather than
 * leaving one tile alone at the end.
 */
export function wallLayout(count: number, area: Rect, shape: TileShape = "auto", gap = WALL_GAP): Rect[] {
  const n = Math.min(Math.max(0, count), WALL_MAX);
  if (n === 0) return [];
  let best: { score: number; cols: number; rows: number; w: number; h: number } | null = null;
  const { min, max, columns } = TILES[shape];
  const shared = shape === "wide";
  for (const choice of columns(n)) {
    const rows = Math.ceil(n / choice);
    const cols = shared ? Math.ceil(n / rows) : choice;
    let w = (area.w - gap * (cols - 1)) / cols;
    let h = (area.h - gap * (rows - 1)) / rows;
    if (w / h < min) h = w / min;
    else if (w / h > max) w = h * max;
    const holes = cols * rows - n;
    // A last row less than half full looks broken: only when nothing else is on offer.
    const score = (n * w * h) / (area.w * area.h) - (shared ? 0 : 0.35 * (holes / cols) + (holes * 2 > cols ? 0.5 : 0));
    if (!best || score > best.score) best = { score, cols, rows, w, h };
  }
  const { cols, rows, w, h } = best!;
  const top = area.y + (area.h - (rows * h + (rows - 1) * gap)) / 2;
  return Array.from({ length: rows }, (_, row) => {
    const inRow = shared ? Math.floor(n / rows) + (row < n % rows ? 1 : 0) : Math.min(cols, n - row * cols);
    const left = area.x + (area.w - (inRow * w + (inRow - 1) * gap)) / 2;
    return Array.from({ length: inRow }, (_, i) => ({ x: left + i * (w + gap), y: top + row * (h + gap), w, h }));
  }).flat();
}

/**
 * Where to draw a picture of `iw` by `ih` so that it fills the box as the app's `<img>`s do: object-fit cover held at your
 * point, plus your zoom around that point. The caller clips to the box.
 */
export function cropRect(iw: number, ih: number, box: Rect, focus: ArtFocus | null = null): Rect {
  const { x: fx, y: fy, zoom } = focus ?? DEFAULT_FOCUS;
  const s = Math.max(box.w / iw, box.h / ih);
  const w = iw * s;
  const h = ih * s;
  const ox = box.x + (box.w * fx) / 100;
  const oy = box.y + (box.h * fy) / 100;
  const x = box.x + ((box.w - w) * fx) / 100;
  const y = box.y + ((box.h - h) * fy) / 100;
  return { x: ox + (x - ox) * zoom, y: oy + (y - oy) * zoom, w: w * zoom, h: h * zoom };
}

/** The whole picture, centred in the box ("Show whole image"). */
export function containRect(iw: number, ih: number, box: Rect): Rect {
  const s = Math.min(box.w / iw, box.h / ih);
  return { x: box.x + (box.w - iw * s) / 2, y: box.y + (box.h - ih * s) / 2, w: iw * s, h: ih * s };
}
