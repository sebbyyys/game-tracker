/** From what the dialog asks for to a finished canvas and its PNG. */
import { wideKind } from "../wrapped/mood.ts";
import { artColour, loadArt, loadFonts, type ArtGameRef } from "./canvas.ts";
import { colourFromTitle } from "./colour.ts";
import { BADGE_MAX, gameContent, summaryContent, wallContent, wallPick, yearFavourite, type GameCardKind, type GameInfo, type Show, type YearGame } from "./facts.ts";
import { drawFinished, finishedSpot } from "./finished.ts";
import { mostlyWide, SIZES, wallFrame, wallLayout, type SizeKey } from "./layout.ts";
import { drawPoster } from "./poster.ts";
import { drawSummary } from "./summary.ts";
import { drawTicket } from "./ticket.ts";
import { drawWall, footerHeight, type WallTile } from "./wall.ts";
import { shapeOf, type ArtSpot, type Wrapped } from "@gt/core";

export type CardInput =
  | { card: GameCardKind; size: SizeKey; game: ArtGameRef; info: GameInfo; portraits: boolean; show: Show }
  | { card: "summary"; size: SizeKey; wrapped: Wrapped; art: ArtGameRef | null; show: Show }
  | { card: "wall"; size: SizeKey; year: number; games: YearGame[]; leftOut: ReadonlySet<number>; artOf: ReadonlyMap<number, ArtGameRef>; portraits: boolean; show: Show };

export async function renderCard(input: CardInput): Promise<HTMLCanvasElement> {
  await loadFonts();
  const { size, show } = input;
  const canvas = document.createElement("canvas");
  canvas.width = SIZES[size].w;
  canvas.height = SIZES[size].h;
  const ctx = canvas.getContext("2d")!;

  if (input.card === "wall") {
    const pick = wallPick(input.games, input.leftOut);
    const content = wallContent(input.year, pick, show);
    const load = (spot: ArtSpot) =>
      Promise.all(pick.shown.map((g) => loadArt(input.artOf.get(g.gameId) ?? { id: g.gameId, title: g.title }, spot, { portraits: input.portraits, steamTall: spot === "tall" })));
    // Tall pictures first. Where most games only have a wide one, a tall crop would cut their titles off: wide tiles then.
    let art = await load("tall");
    const wide = mostlyWide(art.map((a) => a?.img ?? null));
    const rects = wallLayout(pick.shown.length + (pick.more ? 1 : 0), wallFrame(size, footerHeight(content)), wide ? "wide" : "auto");
    // The tiles' shape decides which of your pictures each game shows. A very few games can get wide tiles either way.
    if (rects[0] && shapeOf(rects[0].w, rects[0].h) === "wide") art = await load("wide");
    const tiles: WallTile[] = pick.shown.map((g, i) => ({ title: g.title, score: g.score, art: art[i] ?? null }));
    drawWall(ctx, size, content, { tiles, rects, more: pick.more, badges: show.score && tiles.length <= BADGE_MAX });
    return canvas;
  }

  if (input.card === "summary") {
    const content = summaryContent(input.wrapped, show);
    const fav = yearFavourite(input.wrapped);
    const ref = input.art ?? (fav ? { id: fav.game.gameId, title: fav.game.title } : null);
    const colour = (ref && (await artColour(ref))) || colourFromTitle(fav?.game.title ?? String(input.wrapped.year));
    drawSummary(ctx, size, content, { colour, art: ref && (await loadArt(ref, "wide", { kind: wideKind(ref) })) });
    return canvas;
  }

  const { game, info, card } = input;
  const content = gameContent(info, show, card);
  const colour = (await artColour(game)) ?? colourFromTitle(info.title);
  if (card === "ticket") drawTicket(ctx, size, content, { colour });
  else {
    const spot = card === "finished" ? finishedSpot(size) : size === "square" ? "wide" : "tall";
    // A tall box looks for a tall picture, as the Completed wall does when lookups are on.
    const art = await loadArt(game, spot, { kind: wideKind(game), portraits: input.portraits, steamTall: spot === "tall" });
    if (card === "finished") drawFinished(ctx, size, content, { colour, art });
    else drawPoster(ctx, size, content, { colour, art });
  }
  return canvas;
}

export const toPng = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not make the picture. Try again."))), "image/png"));
