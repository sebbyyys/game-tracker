/**
 * Now playing in its game's colours, for Classic and Midnight (Lamplight and Handheld have their own rooms and plastics).
 * One colour read from the art (wrapped/mood.ts) becomes a wash over the card, a brighter corner, a thin edge and a glow.
 * The wash is held at a lightness that leaves every text colour readable over it, whatever the art is.
 * Pure functions only; components/playing/useArtTint.ts puts them on the cards.
 */
import { hexToOklch, oklchToHex, type ThemeName } from "./accent.ts";

export type TintStyle = "classic" | "midnight";

export interface Recipe {
  /** Lightness of the wash: dark enough (or pale enough) for the faintest text on a card. */
  l: number;
  /** The most colour it may have. */
  c: number;
  /** How solid it is in the corner the colour comes from, and over the rest of the card. */
  bloom: number;
  wash: number;
  /** The thin edge and the glow: lightness, and how solid the edge is. */
  edgeL: number;
  edgeA: number;
}

/** Classic is a quiet wash; Midnight is stronger, to go with its glow. */
export const RECIPES: Record<TintStyle, Record<ThemeName, Recipe>> = {
  classic: {
    dark: { l: 0.29, c: 0.075, bloom: 0.75, wash: 0.3, edgeL: 0.66, edgeA: 0.3 },
    light: { l: 0.935, c: 0.045, bloom: 0.85, wash: 0.35, edgeL: 0.62, edgeA: 0.35 },
  },
  midnight: {
    dark: { l: 0.265, c: 0.09, bloom: 0.9, wash: 0.45, edgeL: 0.68, edgeA: 0.4 },
    light: { l: 0.938, c: 0.052, bloom: 0.95, wash: 0.55, edgeL: 0.6, edgeA: 0.4 },
  },
};

/** Below this an average colour is a grey, black or white: there is no colour to take. */
const GREY = 0.03;

/** Yellows and limes turn khaki when darkened; in the dark theme they lean towards amber. */
const darkHue = (h: number) => (h > 70 && h < 130 ? 70 + (h - 70) * 0.25 : h);

export interface Tint {
  /** The wash colour and how solid: the bright corner and the rest of the card. */
  wash: string;
  bloom: number;
  flat: number;
  edge: string;
  edgeAlpha: number;
}

/** The colours for one game's art, or null: no art, or art without a real colour, leaves the card as it is. */
export function artTint(base: string | null | undefined, theme: ThemeName, style: TintStyle): Tint | null {
  if (!base) return null;
  const art = hexToOklch(base);
  if (art.c < GREY) return null;
  const r = RECIPES[style][theme];
  const h = theme === "dark" ? darkHue(art.h) : art.h;
  // Muted art still reads as a colour; loud art is held back.
  const c = Math.min(r.c, Math.max(0.05, art.c));
  return {
    wash: oklchToHex({ l: r.l, c, h }),
    bloom: r.bloom,
    flat: r.wash,
    edge: oklchToHex({ l: r.edgeL, c: Math.min(0.13, Math.max(0.06, art.c)), h }),
    edgeAlpha: r.edgeA,
  };
}

const rgb = (hex: string, alpha: number) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ")} / ${alpha})`;

/** The CSS variables styles/art-tint.css reads. */
export const tintVars = (t: Tint): Record<string, string> => ({
  "--tint-a": rgb(t.wash, t.bloom),
  "--tint-b": rgb(t.wash, t.flat),
  "--tint-edge": rgb(t.edge, t.edgeAlpha),
  "--tint-glow": t.edge,
});
