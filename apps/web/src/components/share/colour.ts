/**
 * Colour maths for the share cards. A card is one rich, mid-dark colour taken from the game's art with white text on
 * it, so every colour made here reaches 4.5:1 against white (colour.test.ts). Pure: no canvas, no DOM.
 */
import { toHsl } from "../wrapped/mood.ts";

export type Rgb = [number, number, number];

/** Relative luminance of a card colour: white on it is about 8:1, and it is still clearly a colour. */
const CARD_LUMINANCE = 0.075;
/** Art with no real colour gets a darker neutral. */
const GREY_LUMINANCE = 0.045;

export const hexToRgb = (hex: string): Rgb => [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16)) as Rgb;
export const rgbToHex = (rgb: Rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

export function hslToRgb(h: number, s: number, l: number): Rgb {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}

/** WCAG relative luminance. */
export function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** `over` at `amount` (0 to 1) on top of `base`, as a hex colour. */
export function mix(base: string, over: string, amount: number): string {
  const b = hexToRgb(base);
  const o = hexToRgb(over);
  return rgbToHex(b.map((v, i) => v + (o[i]! - v) * amount) as Rgb);
}

/** The colour of this hue and saturation whose luminance is `target`: yellows come out darker than blues, as they should. */
export function atLuminance(h: number, s: number, target: number): string {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (luminance(hslToRgb(h, s, mid)) > target) hi = mid;
    else lo = mid;
  }
  return rgbToHex(hslToRgb(h, s, lo));
}

const BINS = 36;

/**
 * The card colour of a picture, from its RGBA pixels (a small downscale is plenty). The strongest hue wins, so a red and
 * blue cover comes out red or blue rather than a muddy average; a grey picture gives a near-neutral.
 */
export function colourFromPixels(px: ArrayLike<number>): string {
  const bins = Array.from({ length: BINS }, () => ({ w: 0, x: 0, y: 0, s: 0 }));
  let total = 0;
  const avg: Rgb = [0, 0, 0];
  const count = Math.floor(px.length / 4);
  for (let i = 0; i < count * 4; i += 4) {
    const r = px[i]!;
    const g = px[i + 1]!;
    const b = px[i + 2]!;
    avg[0] += r / count;
    avg[1] += g / count;
    avg[2] += b / count;
    const [h, s, l] = toHsl(r, g, b);
    if (s < 0.25 || l < 0.12 || l > 0.9) continue;
    const w = s * (1 - Math.abs(l - 0.5));
    const bin = bins[Math.floor(h / (360 / BINS)) % BINS]!;
    bin.w += w;
    bin.x += Math.cos((h * Math.PI) / 180) * w;
    bin.y += Math.sin((h * Math.PI) / 180) * w;
    bin.s += s * w;
    total += w;
  }
  // A few coloured pixels on a grey cover don't make it colourful.
  if (total < count * 0.04) {
    const [h, s] = toHsl(...avg);
    return atLuminance(h, Math.min(0.14, s), GREY_LUMINANCE);
  }
  const around = (i: number) => [bins[(i + BINS - 1) % BINS]!, bins[i]!, bins[(i + 1) % BINS]!];
  let best = 0;
  for (let i = 1; i < BINS; i++) if (sum(around(i), "w") > sum(around(best), "w")) best = i;
  const win = around(best);
  const hue = ((Math.atan2(sum(win, "y"), sum(win, "x")) * 180) / Math.PI + 360) % 360;
  return atLuminance(hue, Math.min(0.85, Math.max(0.55, sum(win, "s") / sum(win, "w"))), CARD_LUMINANCE);
}

const sum = <K extends string>(items: Record<K, number>[], key: K) => items.reduce((t, i) => t + i[key], 0);

/** Hues that read well this dark. */
const TITLE_HUES = [354, 14, 38, 150, 182, 212, 258, 322];

/** A game without art still gets its own colour, the same every time. */
export function colourFromTitle(title: string): string {
  let h = 2166136261;
  for (let i = 0; i < title.length; i++) h = Math.imul(h ^ title.charCodeAt(i), 16777619);
  return atLuminance(TITLE_HUES[(h >>> 0) % TITLE_HUES.length]!, 0.55, 0.065);
}
