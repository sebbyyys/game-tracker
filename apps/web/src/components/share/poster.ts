/** Poster: the art fills the card, the title big and centred low over a dark fade, one small line of facts. */
import { display, draw, drawArt, drawInitials, drawLines, measurer, tight, ui, WHITE_SOFT, type Art } from "./canvas.ts";
import { CREDIT, posterFacts, type GameContent } from "./facts.ts";
import { SIZES, U, type SizeKey } from "./layout.ts";
import { fitText, wrapFacts } from "./text.ts";

export function drawPoster(ctx: CanvasRenderingContext2D, size: SizeKey, c: GameContent, { colour, art }: { colour: string; art: Art | null }) {
  const { w: W, h: H } = SIZES[size];
  const bottom = H - (size === "story" ? 33 * U : 6 * U);
  const width = W - 12 * U;

  const note = 3.5 * U;
  const facts = wrapFacts(measurer(ctx, ui(note, 500)), posterFacts(c), width);
  const creditH = c.credit ? note * 1.5 : 0;
  const factsH = facts.length ? 3.6 * U + facts.length * note * 1.5 : 0;
  const title = fitText(c.title, {
    maxWidth: width,
    maxLines: 3,
    from: (c.title.length > 9 ? 15 : 25) * U,
    to: 7 * U,
    lineHeight: 0.9,
    measureAt: (s) => measurer(ctx, display(s), tight(s)),
  });
  const titleH = title.lines.length * title.size * 0.9;
  const top = bottom - creditH - factsH - titleH;

  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, W, H);
  const box = { x: 0, y: 0, w: W, h: H };
  if (art) drawArt(ctx, art, box);
  else drawInitials(ctx, c.title, box, colour, { x: 0, y: SIZES[size].top, w: W, h: top - SIZES[size].top });

  // Dark enough behind the words for white to read on the brightest art.
  const start = Math.max(0, top - 0.26 * H);
  const g = ctx.createLinearGradient(0, start, 0, H);
  const at = (y: number) => Math.min(1, Math.max(0, (y - start) / (H - start)));
  g.addColorStop(0, "rgb(0 0 0 / 0)");
  g.addColorStop(at(top - 0.1 * H), "rgb(0 0 0 / .42)");
  g.addColorStop(at(top + 0.04 * H), "rgb(0 0 0 / .72)");
  g.addColorStop(1, "rgb(0 0 0 / .9)");
  ctx.fillStyle = g;
  ctx.fillRect(0, start, W, H - start);

  drawLines(ctx, title.lines, W / 2, top, title.size, 0.9, { font: display(title.size), align: "center", spacing: tight(title.size) }, 0.82);
  if (facts.length) drawLines(ctx, facts, W / 2, top + titleH + 3.6 * U, note, 1.5, { font: ui(note, 500), align: "center" });
  if (c.credit) draw(ctx, CREDIT, W / 2, bottom - note * 0.3, { font: ui(3 * U), align: "center", colour: WHITE_SOFT });
}
