/** Finished game: art on top fading into its colour, then the title, the facts and a big score. */
import { display, draw, drawArt, drawInitials, drawLines, measurer, tight, ui, WHITE_SOFT, type Art } from "./canvas.ts";
import { CREDIT, type GameContent } from "./facts.ts";
import { SIZES, U, type SizeKey } from "./layout.ts";
import { clampLines, fitText } from "./text.ts";

const DETAIL = 4.2 * U;
const REVIEW = 4.4 * U;
const APP = 3 * U;
const GAP = 3 * U;

export function drawFinished(ctx: CanvasRenderingContext2D, size: SizeKey, c: GameContent, { colour, art }: { colour: string; art: Art | null }) {
  const { w: W, h: H, top: safeTop } = SIZES[size];
  const story = size === "story";
  const padX = 7 * U;
  const bottom = H - (story ? 33 * U : 7 * U);
  const width = W - 2 * padX;
  // The highest the words may start: a story's safe area, else enough to leave some art.
  const limit = story ? safeTop + 6 * U : H * 0.2;

  const layout = (k: number) => {
    const scoreSize = 31 * U * k;
    const smallSize = 3.6 * U * k;
    const scoreW = c.score ? Math.max(measurer(ctx, display(scoreSize), tight(scoreSize))(c.score), measurer(ctx, ui(smallSize, 500))("out of 10")) : 0;
    const leftW = width - (scoreW ? scoreW + GAP : 0);
    const title = fitText(c.title, {
      maxWidth: leftW,
      maxLines: 3,
      from: (c.title.length > 9 ? 9.5 : 12.5) * U * k,
      to: 5.6 * U * k,
      lineHeight: 0.92,
      measureAt: (s) => measurer(ctx, display(s), tight(s)),
    });
    const detailSize = DETAIL * k;
    const detail = measurer(ctx, ui(detailSize));
    const details = [c.finished, c.started, [c.hours && `${c.hours} played`, c.platform].filter(Boolean).join(", "), c.achievements]
      .filter((d): d is string => !!d)
      .flatMap((d) => clampLines(detail, d, leftW, 2));
    const titleH = title.lines.length * title.size * 0.92;
    const detailsH = details.length ? 2.6 * U * k + details.length * detailSize * 1.35 : 0;
    const scoreH = c.score ? scoreSize * 0.74 + 3 * U * k + smallSize : 0;
    const rowH = Math.max(titleH + detailsH, scoreH);
    const reviewSize = REVIEW * k;
    const review = c.review ? clampLines(measurer(ctx, ui(reviewSize)), c.review, width, size === "square" ? 2 : 3) : [];
    const reviewH = review.length ? 3.4 * U * k + review.length * reviewSize * 1.35 : 0;
    const creditH = c.credit ? APP * 1.2 : 0;
    const total = rowH + (reviewH ? GAP + reviewH : 0) + (creditH ? GAP + creditH : 0);
    return { scoreSize, smallSize, title, detailSize, details, titleH, detailsH, rowH, reviewSize, review, reviewH, creditH, total };
  };

  let k = 1;
  let L = layout(k);
  while (bottom - L.total < limit && k > 0.6) L = layout((k -= 0.05));
  const top = bottom - L.total;

  // The colour is solid from just above the words; the art fades into it.
  // Whole pixels, or a faint line shows where the fade ends.
  const solid = Math.round(Math.min(H * (story ? 0.63 : 0.66), top - 4 * U));
  const artH = Math.round(Math.min(H, Math.max(solid + 0.02 * H, H * 0.3)));
  const fade = Math.round(H * (story ? 0.25 : 0.32));
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, W, H);
  const box = { x: 0, y: 0, w: W, h: artH };
  if (art) drawArt(ctx, art, box);
  else drawInitials(ctx, c.title, box, colour, { x: 0, y: safeTop, w: W, h: Math.max(160, solid - safeTop) });
  const g = ctx.createLinearGradient(0, solid - fade, 0, solid);
  g.addColorStop(0, `${colour}00`);
  g.addColorStop(1, colour);
  ctx.fillStyle = g;
  ctx.fillRect(0, solid - fade, W, fade);
  ctx.fillStyle = colour;
  ctx.fillRect(0, solid, W, H - solid);

  const rowBottom = top + L.rowH;
  const leftTop = rowBottom - L.titleH - L.detailsH;
  drawLines(ctx, L.title.lines, padX, leftTop, L.title.size, 0.92, { font: display(L.title.size), spacing: tight(L.title.size) }, 0.8);
  if (L.details.length) drawLines(ctx, L.details, padX, leftTop + L.titleH + 2.6 * U * k, L.detailSize, 1.35, { font: ui(L.detailSize) });
  if (c.score) {
    const smallBase = rowBottom - L.smallSize * 0.22;
    draw(ctx, "out of 10", W - padX, smallBase, { font: ui(L.smallSize, 500), align: "right" });
    draw(ctx, c.score, W - padX, smallBase - L.smallSize - 2.6 * U * k, { font: display(L.scoreSize), align: "right", spacing: tight(L.scoreSize) });
  }
  let y = rowBottom;
  if (L.review.length) {
    y += GAP;
    ctx.fillStyle = "rgb(255 255 255 / .35)";
    ctx.fillRect(padX, y, width, 0.3 * U);
    drawLines(ctx, L.review, padX, y + 3.4 * U * k, L.reviewSize, 1.35, { font: ui(L.reviewSize) });
    y += L.reviewH;
  }
  if (L.creditH) draw(ctx, CREDIT, padX, bottom - APP * 0.25, { font: ui(APP), colour: WHITE_SOFT });
}

/** Where the art sits, for choosing which of your pictures to use. */
export const finishedSpot = (size: SizeKey) => (size === "story" ? "tall" : "wide");

