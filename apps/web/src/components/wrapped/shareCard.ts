import { formatDuration, formatNumber, type Wrapped } from "@gt/core";
import { artUrl, initials, type ArtKind } from "../../lib/art.ts";

/**
 * The "2026 in games" share card, drawn in the browser on a canvas (1080 by 1350, a 4:5 portrait). Nothing leaves the
 * page: the fonts are the app's own bundled files and the cover is the same-origin cached art, so the canvas stays
 * clean and can be saved as a PNG. The card is always dark, whatever theme the app is in; its colours are read from
 * the dark theme tokens.
 */
export const CARD_W = 1080;
export const CARD_H = 1350;

export interface CardCover {
  id: number;
  artVersion?: number;
  artKinds?: readonly ArtKind[];
}

const PAD = 72;
const DISPLAY = '"Archivo Cond", "Archivo Fallback", "Arial Narrow", sans-serif';
const UI = '"Schibsted Grotesk", "Schibsted Fallback", "Helvetica Neue", Arial, sans-serif';

/** The dark theme's tokens, read from a hidden element so the card never hard-codes a colour. */
function tokens() {
  const el = document.createElement("div");
  el.dataset.theme = "dark";
  el.style.display = "none";
  document.body.append(el);
  const cs = getComputedStyle(el);
  const t = (name: string) => cs.getPropertyValue(name).trim();
  const tokens = {
    page: t("--page"),
    panel: t("--panel"),
    inset: t("--inset"),
    line: t("--line2"),
    text: t("--text"),
    text2: t("--text2"),
    text3: t("--text3"),
    done: t("--h-done"),
    play: t("--h-play"),
    goal: t("--h-goal"),
    backlog: t("--h-backlog"),
  };
  el.remove();
  return tokens;
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });

/** Draws an image to fill the box, cropping the overflow. */
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * s;
  const dh = img.naturalHeight * s;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

const rounded = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
};

/** Cuts text to fit a width, with an ellipsis. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

export async function renderShareCard(w: Wrapped, cover: CardCover | null): Promise<HTMLCanvasElement> {
  await Promise.all([
    document.fonts.load(`condensed 650 100px ${DISPLAY}`),
    document.fonts.load(`600 30px ${UI}`),
    document.fonts.load(`400 30px ${UI}`),
  ]);
  const c = tokens();
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d")!;
  const art = cover && cover.artKinds?.includes("header") ? await loadImage(artUrl({ id: cover.id, artVersion: cover.artVersion ?? 0 }, "header")) : null;

  // Background: the page colour with a soft glow of the "finished" green in the top corner.
  ctx.fillStyle = c.page;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  const glow = ctx.createRadialGradient(CARD_W * 0.85, 0, 0, CARD_W * 0.85, 0, 760);
  glow.addColorStop(0, `color-mix(in srgb, ${c.done} 26%, transparent)`);
  glow.addColorStop(1, "transparent");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  ctx.textBaseline = "alphabetic";
  const display = (size: number) => (ctx.font = `condensed 650 ${size}px ${DISPLAY}`);
  const ui = (size: number, weight = 400) => (ctx.font = `${weight} ${size}px ${UI}`);

  // Header line
  ui(30, 600);
  ctx.fillStyle = c.text2;
  ctx.textAlign = "left";
  ctx.fillText("Game Tracker", PAD, PAD + 28);
  ctx.textAlign = "right";
  ui(30);
  ctx.fillStyle = c.text3;
  ctx.fillText("My year in games", CARD_W - PAD, PAD + 28);
  ctx.textAlign = "left";

  // The year
  const year = String(w.year);
  display(380);
  ctx.letterSpacing = "-10px";
  const head = year.slice(0, 2);
  ctx.fillStyle = c.done;
  ctx.fillText(head, PAD - 8, 440);
  const hw = ctx.measureText(head).width;
  ctx.fillStyle = c.text;
  ctx.fillText(year.slice(2), PAD - 8 + hw, 440);
  ctx.letterSpacing = "0px";

  // Headline number
  display(210);
  ctx.fillStyle = c.done;
  const big = formatNumber(w.completedCount);
  ctx.fillText(big, PAD - 4, 660);
  const bw = ctx.measureText(big).width;
  display(56);
  ctx.fillStyle = c.text;
  ctx.fillText(w.completedCount === 1 ? "game finished" : "games finished", PAD + bw + 28, 660);
  if (w.goal.goal > 0) {
    ui(28);
    ctx.fillStyle = c.text2;
    ctx.fillText(w.goal.reached ? `Goal of ${w.goal.goal} reached` : `${w.goal.done} of ${w.goal.goal} towards my goal`, PAD + bw + 28, 584);
  }

  // Three smaller figures
  const facts: { value: string; label: string; hue: string }[] = [];
  if (w.completedPlayedMin > 0) facts.push({ value: formatNumber(Math.round(w.completedPlayedMin / 60)), label: "hours played", hue: c.play });
  if (w.avgScore !== null) facts.push({ value: w.avgScore.toFixed(1), label: "average score", hue: c.goal });
  if (w.hundredPercentCount > 0) facts.push({ value: formatNumber(w.hundredPercentCount), label: w.hundredPercentCount === 1 ? "game at 100%" : "games at 100%", hue: c.done });
  if (facts.length < 3 && w.achievements.unlocked > 0) facts.push({ value: formatNumber(w.achievements.unlocked), label: "achievements", hue: c.goal });
  if (facts.length < 3 && w.backlog.added > 0) facts.push({ value: formatNumber(w.backlog.added), label: "added to backlog", hue: c.backlog });
  const shown = facts.slice(0, 3);
  const gap = 24;
  const colW = (CARD_W - PAD * 2 - gap * (shown.length - 1)) / Math.max(1, shown.length);
  shown.forEach((f, i) => {
    const x = PAD + i * (colW + gap);
    ctx.fillStyle = c.panel;
    rounded(ctx, x, 724, colW, 172, 16);
    ctx.fill();
    ctx.strokeStyle = c.line;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = f.hue;
    ctx.fillRect(x + 28, 752, 36, 6);
    display(88);
    ctx.fillStyle = c.text;
    ctx.fillText(f.value, x + 26, 848);
    ui(26);
    ctx.fillStyle = c.text2;
    ctx.fillText(f.label, x + 28, 880);
  });

  // Favourite of the year, with its cover when the art is cached
  const fav = w.favourite;
  const top = 936;
  const boxH = CARD_H - PAD - top;
  ctx.fillStyle = c.panel;
  rounded(ctx, PAD, top, CARD_W - PAD * 2, boxH, 20);
  ctx.fill();
  ctx.strokeStyle = c.line;
  ctx.stroke();
  if (fav) {
    const cw = 520;
    const ch = boxH;
    ctx.save();
    rounded(ctx, PAD, top, CARD_W - PAD * 2, boxH, 20);
    ctx.clip();
    if (art) {
      drawCover(ctx, art, PAD, top, cw, ch);
      const fade = ctx.createLinearGradient(PAD + cw - 160, 0, PAD + cw, 0);
      fade.addColorStop(0, "transparent");
      fade.addColorStop(1, c.panel);
      ctx.fillStyle = fade;
      ctx.fillRect(PAD + cw - 160, top, 160, ch);
    } else {
      ctx.fillStyle = `color-mix(in srgb, ${c.goal} 14%, ${c.panel})`;
      ctx.fillRect(PAD, top, cw, ch);
      display(150);
      ctx.fillStyle = c.goal;
      ctx.textAlign = "center";
      ctx.fillText(initials(fav.title), PAD + cw / 2 - 40, top + ch / 2 + 52);
      ctx.textAlign = "left";
    }
    ctx.restore();
    const tx = PAD + cw + 8;
    const tw = CARD_W - PAD - 36 - tx;
    ui(26, 600);
    ctx.fillStyle = c.goal;
    ctx.fillText("Favourite of the year", tx, top + 74);
    display(60);
    ctx.fillStyle = c.text;
    // The title wraps over at most two lines.
    const words = fav.title.split(/\s+/);
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width > tw && line) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    const two = lines.length > 2 ? [lines[0]!, lines.slice(1).join(" ")] : lines;
    two.forEach((l, i) => ctx.fillText(fit(ctx, l, tw), tx, top + 150 + i * 62));
    const sub = [fav.score !== null ? `${fav.score} out of 10` : null, fav.playedMin ? formatDuration(fav.playedMin) : null].filter(Boolean).join(", ");
    if (sub) {
      ui(28);
      ctx.fillStyle = c.text2;
      ctx.fillText(sub, tx, top + 150 + two.length * 62 + 18);
    }
  } else {
    ui(30);
    ctx.fillStyle = c.text2;
    ctx.textAlign = "center";
    ctx.fillText("Log a score on a finished game to pick a favourite.", CARD_W / 2, top + boxH / 2 + 10);
    ctx.textAlign = "left";
  }
  return canvas;
}

/** Renders the card and saves it as a PNG. */
export async function downloadShareCard(w: Wrapped, cover: CardCover | null) {
  const canvas = await renderShareCard(w, cover);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
  if (!blob) throw new Error("Could not make the image. Try again.");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${w.year}-in-games.png`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
