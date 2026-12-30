import { artUrl, type ArtKind } from "../../lib/art.ts";
import { artRetry } from "../../lib/artRetry.ts";
import type { ArtGame } from "../GameArt.tsx";

/** A card's colour mood, taken from the featured game's cover. */
export interface Mood {
  mood: string;
  deep: string;
  /** The cover's own average colour, not nudged: grey stays grey (lib/room.ts reads it). */
  base: string;
}

/** The art kind for a big picture: hero art when there is some, else the header. */
export const wideKind = (g: ArtGame): ArtKind | null => (g.artKinds?.includes("hero") ? "hero" : g.artKinds?.includes("header") ? "header" : null);

/** The big cover for backgrounds. Null when the game has no art. */
export function coverSrc(g: ArtGame): string | null {
  const kind = wideKind(g);
  return kind ? artUrl({ id: g.id, artVersion: g.artVersion ?? 0 }, kind) : null;
}

export function toHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

/** Small cards only show the header picture, so their colour is read from that rather than the big hero art. */
export const headerOnly = <T extends ArtGame>(g: T): ArtGame => (g.artKinds?.includes("header") ? { ...g, artKinds: ["header"] } : g);

const cache = new Map<string, Promise<Mood | null>>();

/** Average of the vivid pixels of a 24px downscale, nudged into a range that stays readable on the scrim. Cached per game and art version. */
export function sampleMood(g: ArtGame): Promise<Mood | null> {
  const src = coverSrc(g);
  if (!src || typeof document === "undefined") return Promise.resolve(null);
  const hit = cache.get(src);
  if (hit) return hit;
  const p = new Promise<Mood | null>((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = 24; c.height = 24;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, 24, 24);
        const px = ctx.getImageData(0, 0, 24, 24).data;
        let r = 0, gg = 0, b = 0, w = 0, r2 = 0, g2 = 0, b2 = 0;
        for (let i = 0; i < px.length; i += 4) {
          const [, s, l] = toHsl(px[i]!, px[i + 1]!, px[i + 2]!);
          r2 += px[i]!; g2 += px[i + 1]!; b2 += px[i + 2]!;
          if (s < 0.25 || l < 0.18 || l > 0.88) continue;
          const k = s * (1 - Math.abs(l - 0.5));
          r += px[i]! * k; gg += px[i + 1]! * k; b += px[i + 2]! * k; w += k;
        }
        const n = px.length / 4;
        const [h, s0] = w > 0 ? toHsl(r / w, gg / w, b / w) : toHsl(r2 / n, g2 / n, b2 / n);
        // A few coloured pixels on a grey cover don't make it colourful: below a 4% weight, use the plain average.
        const avg = w > n * 0.04 ? [r / w, gg / w, b / w] : [r2 / n, g2 / n, b2 / n];
        const base = `#${avg.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
        const s = Math.round(Math.min(0.85, Math.max(0.5, s0)) * 100);
        resolve({ mood: `hsl(${Math.round(h)} ${s}% 58%)`, deep: `hsl(${Math.round(h)} ${s}% 20%)`, base });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      cache.delete(src); // it may well load next time
      artRetry.fail(src);
      resolve(null);
    };
    img.src = src;
  });
  cache.set(src, p);
  return p;
}
