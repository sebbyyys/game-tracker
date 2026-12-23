/**
 * The canvas side of the share cards: the app's bundled fonts, loading same-origin art (so the canvas stays clean and can
 * be saved), cropping it as the app's pictures are cropped, and text. Nothing leaves the page.
 */
import type { ArtFocus, ArtSpot } from "@gt/core";
import { focusOf, initials, pickArt, steamTallUrl, type ArtCandidate, type ArtKind, type PickableArt } from "../../lib/art.ts";
import { wideKind } from "../wrapped/mood.ts";
import { colourFromPixels, mix } from "./colour.ts";
import { containRect, cropRect, type Rect } from "./layout.ts";
import { ellipsize, type Measure } from "./text.ts";

const DISPLAY = '"Archivo Cond", "Archivo Fallback", "Arial Narrow", sans-serif';
const UI = '"Schibsted Grotesk", "Schibsted Fallback", "Helvetica Neue", Arial, sans-serif';

/** The big condensed face. */
export const display = (size: number) => `extra-condensed 800 ${size}px ${DISPLAY}`;
export const ui = (size: number, weight = 400) => `${weight} ${size}px ${UI}`;

export const loadFonts = () => Promise.all([document.fonts.load(display(100)), document.fonts.load(ui(30)), document.fonts.load(ui(30, 500)), document.fonts.load(ui(30, 700))]).catch(() => []);

const images = new Map<string, Promise<HTMLImageElement | null>>();
const missing = new Set<string>();

/** A picture that failed is asked for again the next time the window opens. */
export function retryMissingImages() {
  for (const src of missing) images.delete(src);
  missing.clear();
}

/** Cached by address, failures too, so flipping a switch redraws without fetching anything again. */
function loadImage(src: string): Promise<HTMLImageElement | null> {
  const hit = images.get(src);
  if (hit) return hit;
  const p = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth ? img : null);
    img.onerror = () => {
      missing.add(src);
      resolve(null);
    };
    img.src = src;
  });
  images.set(src, p);
  return p;
}

export interface Art {
  img: HTMLImageElement;
  focus: ArtFocus | null;
}

export type ArtGameRef = PickableArt & { title: string; artKinds?: readonly ArtKind[] };

/** Whether there is any picture to try. */
export const hasPicture = (g: ArtGameRef) => pickArt(g, "wide", { kind: wideKind(g) }).length > 0;

/**
 * The picture for one box, chosen and framed as the app does it: your cover or banner first, else fetched art, held at the
 * point you saved. `kind`: which fetched art when you have none of your own. `steamTall`: try Steam's tall cover first
 * (lookups on), as the Completed wall does.
 */
export async function loadArt(game: ArtGameRef, spot: ArtSpot, { kind, portraits = false, steamTall = false }: { kind?: ArtKind | null; portraits?: boolean; steamTall?: boolean } = {}): Promise<Art | null> {
  const own = !!(game.artPrefs?.cover || game.artPrefs?.banner);
  const upgrade: ArtCandidate[] = steamTall && portraits && !own && game.steamAppId != null && game.artKinds?.includes("header") ? [{ src: steamTallUrl(game.steamAppId), slot: "cover" }] : [];
  for (const c of [...upgrade, ...pickArt(game, spot, { kind, portraits })]) {
    const img = await loadImage(c.src);
    if (!img) continue;
    const slot = c.slot ?? (img.naturalWidth > img.naturalHeight * 1.2 ? "banner" : "cover");
    return { img, focus: focusOf(game, slot) };
  }
  return null;
}

/** The card colour of a game's art, or null when there is none to read. */
export async function artColour(game: ArtGameRef): Promise<string | null> {
  const art = await loadArt(game, "wide", { kind: wideKind(game) });
  if (!art) return null;
  const c = document.createElement("canvas");
  c.width = 48;
  c.height = 48;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(art.img, 0, 0, 48, 48);
    return colourFromPixels(ctx.getImageData(0, 0, 48, 48).data);
  } catch {
    return null;
  }
}

/** Draws the picture into the box: filling it around your point, or whole on a blurred copy of itself. */
export function drawArt(ctx: CanvasRenderingContext2D, art: Art, box: Rect, radius = 0) {
  const { img, focus } = art;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, radius);
  ctx.clip();
  ctx.imageSmoothingQuality = "high";
  if (focus?.fit === "whole") {
    // A tiny copy stretched back up blurs in every browser (canvas filters don't).
    const small = document.createElement("canvas");
    small.width = 24;
    small.height = 24;
    const sctx = small.getContext("2d")!;
    const fill = cropRect(img.naturalWidth, img.naturalHeight, { x: 0, y: 0, w: 24, h: 24 });
    sctx.drawImage(img, fill.x, fill.y, fill.w, fill.h);
    ctx.drawImage(small, box.x, box.y, box.w, box.h);
    ctx.fillStyle = "rgb(0 0 0 / .35)";
    ctx.fillRect(box.x, box.y, box.w, box.h);
    const r = containRect(img.naturalWidth, img.naturalHeight, box);
    ctx.drawImage(img, r.x, r.y, r.w, r.h);
  } else {
    const r = cropRect(img.naturalWidth, img.naturalHeight, box, focus);
    ctx.drawImage(img, r.x, r.y, r.w, r.h);
  }
  ctx.restore();
}

/** The stand-in for a game without art: its initials, large and faint, on a tint of its colour. */
export function drawInitials(ctx: CanvasRenderingContext2D, title: string, box: Rect, colour: string, centre: Rect = box, radius = 0) {
  ctx.fillStyle = mix(colour, "#ffffff", 0.08);
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, radius);
  ctx.fill();
  const size = Math.min(centre.w * 0.55, centre.h * 0.8);
  draw(ctx, initials(title), centre.x + centre.w / 2, centre.y + centre.h / 2 + size * 0.36, { font: display(size), align: "center", colour: "rgb(255 255 255 / .28)" });
}

export interface TextStyle {
  font: string;
  colour?: string;
  align?: CanvasTextAlign;
  /** Letter spacing in px (tightens the big numerals where the browser can). */
  spacing?: number;
}

function set(ctx: CanvasRenderingContext2D, { font, colour = "#fff", align = "left", spacing = 0 }: TextStyle) {
  ctx.font = font;
  ctx.fillStyle = colour;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${spacing}px`;
}

/** One line at a baseline; cut with an ellipsis when `maxWidth` is given and it doesn't fit. */
export function draw(ctx: CanvasRenderingContext2D, text: string, x: number, baseline: number, style: TextStyle, maxWidth?: number) {
  set(ctx, style);
  ctx.fillText(maxWidth === undefined ? text : ellipsize((s) => ctx.measureText(s).width, text, maxWidth), x, baseline);
}

export function measurer(ctx: CanvasRenderingContext2D, font: string, spacing = 0): Measure {
  return (s) => {
    set(ctx, { font, spacing });
    return ctx.measureText(s).width;
  };
}

/** Letter spacing of the big display face, -0.02em. */
export const tight = (size: number) => -0.02 * size;

/** Lines of one paragraph, the top of the first at `top`. `ascent`: where the baseline sits, as a part of the size. */
export function drawLines(ctx: CanvasRenderingContext2D, lines: string[], x: number, top: number, size: number, lineHeight: number, style: TextStyle, ascent = 0.8) {
  lines.forEach((l, i) => draw(ctx, l, x, top + i * size * lineHeight + ((lineHeight - 1) * size) / 2 + size * ascent, style));
}

export const WHITE_SOFT = "rgb(255 255 255 / .86)";
