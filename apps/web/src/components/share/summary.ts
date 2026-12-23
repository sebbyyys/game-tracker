/** Year summary: the favourite's art on top, then the year and the year's numbers on its colour. */
import { display, draw, drawArt, drawInitials, measurer, tight, ui, WHITE_SOFT, type Art } from "./canvas.ts";
import { CREDIT, type SummaryContent } from "./facts.ts";
import { SIZES, U, type SizeKey } from "./layout.ts";
import { clampLines } from "./text.ts";

export function drawSummary(ctx: CanvasRenderingContext2D, size: SizeKey, c: SummaryContent, { colour, art }: { colour: string; art: Art | null }) {
  const { w: W, h: H, top: safeTop } = SIZES[size];
  const padX = 7 * U;
  const bottom = H - (size === "story" ? 33 * U : 7 * U);
  const width = W - 2 * padX;
  const yearSize = (size === "square" ? 24 : 34) * U;
  const dd = 12 * U;
  const dt = 3.3 * U;

  // Favourite, beside the year.
  const yearW = measurer(ctx, display(yearSize), tight(yearSize))(String(c.year));
  const favW = width - yearW - 4 * U;
  const favName = c.favourite ? clampLines(measurer(ctx, ui(5 * U, 700)), c.favourite.title, favW, size === "square" ? 2 : 3) : [];
  const favH = c.favourite ? 3.7 * U * 1.3 + favName.length * 5 * U * 1.15 + (c.favourite.score ? 3.7 * U * 1.3 : 0) : 0;
  const topH = Math.max(yearSize * 0.74, favH);

  const label = measurer(ctx, ui(dt));
  const cells = c.stats.map((s) => {
    const valueW = measurer(ctx, display(dd))(s.value);
    // A label wraps under its figure when the row gets full, between words only.
    const word = Math.max(...s.label.split(" ").map(label));
    const labelW = Math.max(word, Math.min(label(s.label), Math.max(valueW, width / c.stats.length - 3 * U)));
    return { ...s, lines: clampLines(label, s.label, labelW, 2), w: Math.max(valueW, labelW) };
  });
  const labelLines = Math.max(...cells.map((s) => s.lines.length));
  const statsH = 3.6 * U + dd * 0.82 + 1.6 * U + labelLines * dt * 1.2;
  const goalH = c.goal ? 3 * U + 3.6 * U * 1.3 : 0;
  const creditH = c.credit ? 3 * U + 3 * U * 1.2 : 0;
  const body = 6 * U + topH + 5 * U + statsH + goalH + creditH;

  // The art gives up room when the numbers need it.
  const artH = Math.min((size === "story" ? 78 : size === "square" ? 38 : 46) * U, bottom - body);
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, W, H);
  const box = { x: 0, y: 0, w: W, h: artH };
  if (art) drawArt(ctx, art, box);
  else if (c.favourite) drawInitials(ctx, c.favourite.title, box, colour, { x: 0, y: safeTop, w: W, h: artH - safeTop });

  const rowBottom = artH + 6 * U + topH;
  draw(ctx, String(c.year), padX, rowBottom, { font: display(yearSize), spacing: tight(yearSize) });
  if (c.favourite) {
    let y = rowBottom - favH;
    draw(ctx, c.favourite.label, W - padX, y + 3.7 * U, { font: ui(3.7 * U), align: "right" });
    y += 3.7 * U * 1.3;
    favName.forEach((l, i) => draw(ctx, l, W - padX, y + i * 5 * U * 1.15 + 5 * U * 0.88, { font: ui(5 * U, 700), align: "right" }));
    y += favName.length * 5 * U * 1.15;
    if (c.favourite.score) draw(ctx, c.favourite.score, W - padX, y + 3.7 * U, { font: ui(3.7 * U), align: "right" });
  }

  const statsTop = bottom - creditH - goalH - statsH;
  ctx.fillStyle = "#fff";
  ctx.fillRect(padX, statsTop, width, 0.4 * U);
  // Spread the figures across the row.
  const used = cells.reduce((t, s) => t + s.w, 0);
  const gap = cells.length > 1 ? Math.min(12 * U, Math.max(2 * U, (width - used) / (cells.length - 1))) : 0;
  let x = padX;
  for (const s of cells) {
    const base = statsTop + 3.6 * U + dd * 0.74;
    draw(ctx, s.value, x, base, { font: display(dd) });
    s.lines.forEach((l, i) => draw(ctx, l, x, base + 1.6 * U + dt + i * dt * 1.2, { font: ui(dt) }));
    x += s.w + gap;
  }
  if (c.goal) draw(ctx, c.goal, padX, bottom - creditH - 0.6 * U, { font: ui(3.6 * U, 500) }, width);
  if (c.credit) draw(ctx, CREDIT, padX, bottom - 0.6 * U, { font: ui(3 * U), colour: WHITE_SOFT });
}
