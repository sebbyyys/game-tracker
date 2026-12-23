/** Year wall: the covers of the year's finished games, the year big underneath. */
import { display, draw, drawArt, drawInitials, drawLines, measurer, tight, ui, WHITE_SOFT, type Art } from "./canvas.ts";
import { colourFromTitle, mix } from "./colour.ts";
import { CREDIT, type WallContent } from "./facts.ts";
import { SIZES, U, wallFrame, type Rect, type SizeKey } from "./layout.ts";
import { clampLines } from "./text.ts";

const BACK = "#0b0b0b";
const MORE = "#1f1f1f";

export interface WallTile {
  title: string;
  score: number | null;
  art: Art | null;
}

const YEAR = 21 * U;
const COUNT = 5.4 * U;
const NOTE = 3 * U;

const rightHeight = (c: WallContent) => COUNT * 1.15 + (c.hours ? U + NOTE * 1.3 : 0) + (c.credit ? U + NOTE * 1.3 : 0);
/** The room the year and the counts take under the covers. */
export const footerHeight = (c: WallContent) => Math.max(YEAR * 0.76, rightHeight(c));

/** A game without art: its name, above any score badge, with its initials over it where the tile has the height. */
function drawNameTile(ctx: CanvasRenderingContext2D, title: string, r: Rect, radius: number, badge: number) {
  const colour = colourFromTitle(title);
  const name = Math.max(14, Math.min(4 * U, r.w * 0.11));
  const lines = clampLines(measurer(ctx, ui(name, 700)), title, r.w * 0.86, Math.max(1, Math.min(3, Math.floor((r.h - badge - name) / (name * 1.2)))));
  const nameH = lines.length * name * 1.2;
  const foot = Math.max(badge, name * 0.5);
  const above = r.h - foot - nameH;
  const initialsFit = above >= r.h * 0.35;
  if (initialsFit) drawInitials(ctx, title, r, colour, { x: r.x, y: r.y, w: r.w, h: above }, radius);
  else {
    ctx.fillStyle = mix(colour, "#ffffff", 0.08);
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, radius);
    ctx.fill();
  }
  const top = initialsFit ? r.y + above : r.y + (r.h - badge - nameH) / 2;
  drawLines(ctx, lines, r.x + r.w / 2, top, name, 1.2, { font: ui(name, 700), align: "center" });
}

/** `rects`: one for each tile, and one more for "+N", from `wallLayout` in the frame above `footerHeight`. */
export function drawWall(ctx: CanvasRenderingContext2D, size: SizeKey, c: WallContent, { tiles, rects, more, badges }: { tiles: WallTile[]; rects: Rect[]; more: number; badges: boolean }) {
  const { w: W, h: H } = SIZES[size];
  ctx.fillStyle = BACK;
  ctx.fillRect(0, 0, W, H);
  const frame = wallFrame(size, footerHeight(c));
  const radius = 0.8 * U;

  tiles.forEach((tile, i) => {
    const r = rects[i]!;
    const badge = badges && tile.score !== null ? 3.4 * U * 1.7 : 0;
    if (tile.art) drawArt(ctx, tile.art, r, radius);
    else drawNameTile(ctx, tile.title, r, radius, badge);
    if (badge) {
      const font = ui(3.4 * U, 700);
      const h = badge;
      const w = measurer(ctx, font)(String(tile.score)) + 3 * U;
      ctx.fillStyle = "rgb(0 0 0 / .8)";
      ctx.beginPath();
      ctx.roundRect(r.x + r.w - w, r.y + r.h - h, w, h, [radius, 0, radius, 0]);
      ctx.fill();
      draw(ctx, String(tile.score), r.x + r.w - w / 2, r.y + r.h - h * 0.28, { font, align: "center" });
    }
  });
  if (more) {
    const r = rects[tiles.length]!;
    ctx.fillStyle = MORE;
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, radius);
    ctx.fill();
    const s = Math.min(r.w * 0.45, r.h * 0.4);
    draw(ctx, `+${more}`, r.x + r.w / 2, r.y + r.h / 2 + s * 0.2, { font: display(s), align: "center" });
    draw(ctx, "more", r.x + r.w / 2, r.y + r.h / 2 + s * 0.65, { font: ui(Math.max(16, s * 0.3)), align: "center", colour: WHITE_SOFT });
  }

  const base = frame.footerBottom;
  const year = String(c.year);
  draw(ctx, year, frame.side, base - 0.4 * U, { font: display(YEAR), spacing: tight(YEAR) });
  const x = W - frame.side;
  const room = frame.w - measurer(ctx, display(YEAR), tight(YEAR))(year) - 4 * U;
  let y = base - 0.6 * U;
  const note = (text: string) => {
    draw(ctx, text, x, y, { font: ui(NOTE), align: "right", colour: WHITE_SOFT }, room);
    y -= NOTE * 1.3 + U * 0.6;
  };
  if (c.credit) note(CREDIT);
  if (c.hours) note(c.hours);
  // Shrinks rather than loses a word.
  let count = COUNT;
  while (count > NOTE && measurer(ctx, ui(count, 700))(c.count) > room) count -= 2;
  draw(ctx, c.count, x, y, { font: ui(count, 700), align: "right" }, room);
}
