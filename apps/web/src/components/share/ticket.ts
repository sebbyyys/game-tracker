/** Ticket: a stub in the game's colour on light paper, with notches and a tear line. Uses no art. */
import { display, draw, drawLines, measurer, tight, ui, WHITE_SOFT } from "./canvas.ts";
import { CREDIT, type GameContent } from "./facts.ts";
import { SIZES, U, type SizeKey } from "./layout.ts";
import { fitText } from "./text.ts";

const PAPER = "#e9e4d6";

export function drawTicket(ctx: CanvasRenderingContext2D, size: SizeKey, c: GameContent, { colour }: { colour: string }) {
  const { w: W, h: H } = SIZES[size];
  const story = size === "story";
  const side = 8 * U;
  const inner = { x: side, y: story ? 30 * U : side, w: W - 2 * side, h: 0 };
  inner.h = H - inner.y - (story ? 36 * U : side);
  const pad = 7 * U;
  const left = inner.x + pad;
  const width = inner.w - 2 * pad;
  const tear = inner.y + 0.68 * inner.h;

  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = colour;
  ctx.fillRect(inner.x, inner.y, inner.w, inner.h);
  const r = 4 * U;
  ctx.fillStyle = PAPER;
  for (const x of [inner.x, inner.x + inner.w]) {
    ctx.beginPath();
    ctx.arc(x, tear, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.save();
  ctx.strokeStyle = "rgb(255 255 255 / .55)";
  ctx.lineWidth = 0.6 * U;
  ctx.setLineDash([1.6 * U, 1.1 * U]);
  ctx.beginPath();
  ctx.moveTo(inner.x + r + U, tear);
  ctx.lineTo(inner.x + inner.w - r - U, tear);
  ctx.stroke();
  ctx.restore();

  // Above the tear line: what it is at the top, the title and dates at the bottom.
  const small = 4 * U;
  const labelTop = inner.y + pad;
  // With nothing for the stub it says "Finished" there, so not up here as well.
  const stub = !!(c.hours || c.score || c.credit);
  if (c.platform || stub) draw(ctx, c.platform ? `Played on ${c.platform}` : "Finished", left, labelTop + small * 0.8, { font: ui(small) }, width);
  const datesH = c.dates ? 3 * U + small * 1.35 : 0;
  const floor = tear - pad;
  const titleBottom = floor - datesH;
  const title = fitText(c.title, {
    maxWidth: width,
    maxLines: 3,
    maxHeight: titleBottom - (labelTop + small + 4 * U),
    from: (c.title.length > 9 ? 17 : 27) * U,
    to: 6 * U,
    lineHeight: 0.9,
    measureAt: (s) => measurer(ctx, display(s), tight(s)),
  });
  drawLines(ctx, title.lines, left, titleBottom - title.lines.length * title.size * 0.9, title.size, 0.9, { font: display(title.size), spacing: tight(title.size) }, 0.82);
  if (c.dates) draw(ctx, c.dates, left, floor - small * 0.3, { font: ui(small) }, width);

  // The stub.
  const big = 12 * U;
  const note = 3.5 * U;
  const items = [
    c.hours && { value: c.hours, label: "played" },
    c.score && { value: c.score, label: "out of 10" },
  ].filter((i): i is { value: string; label: string } => !!i);
  const mid = (tear + inner.y + inner.h) / 2;
  const top = mid - (big * 0.86 + note * 1.3) / 2;
  const creditW = c.credit ? measurer(ctx, ui(note))("Game Tracker") : 0;
  const widths = items.map((i) => Math.max(measurer(ctx, display(big))(i.value), measurer(ctx, ui(note))(i.label)));
  const count = items.length + (c.credit ? 1 : 0);
  // Spread from edge to edge.
  const gap = count > 1 ? (width - widths.reduce((a, b) => a + b, 0) - creditW) / (count - 1) : 0;
  let x = left;
  items.forEach((i, n) => {
    draw(ctx, i.value, x, top + big * 0.78, { font: display(big) });
    draw(ctx, i.label, x, top + big * 0.86 + note, { font: ui(note) });
    x += widths[n]! + gap;
  });
  // Credit goes to the right edge; alone it starts where the figures would.
  if (c.credit) {
    const [a, b] = [CREDIT.slice(0, 9).trim(), CREDIT.slice(9).trim()];
    const cx = items.length ? left + width - creditW : left;
    draw(ctx, a, cx, mid - note * 0.25, { font: ui(note), colour: WHITE_SOFT });
    draw(ctx, b, cx, mid + note * 1.05, { font: ui(note), colour: WHITE_SOFT });
  }
  if (!count) draw(ctx, "Finished", left, mid + big * 0.36, { font: display(big) });
}
