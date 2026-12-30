import { useEffect, useState, type CSSProperties } from "react";
import { artUrl, type ArtKind } from "../../lib/art.ts";
import { useArtRetry } from "../../lib/artRetry.ts";

/** Hue and saturation sampled from a game's art. Lightness is set in CSS per theme, so contrast never depends on the picture. */
interface Accent { h: number; s: number }
const cache = new Map<string, Accent | null>();

function sample(img: HTMLImageElement): Accent | null {
  const W = 24;
  const H = 12;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, W, H);
  const { data } = ctx.getImageData(0, 0, W, H);
  // Weight each pixel by its saturation and mid-lightness so a dark or grey picture still yields its colourful part.
  let x = 0;
  let y = 0;
  let wsum = 0;
  let ssum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]! / 255;
    const g = data[i + 1]! / 255;
    const b = data[i + 2]! / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (d < 0.05) continue;
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    const w = s * (1 - Math.abs(2 * l - 1)) ** 2;
    const rad = (h * Math.PI) / 3;
    x += Math.cos(rad) * w;
    y += Math.sin(rad) * w;
    ssum += s * w;
    wsum += w;
  }
  if (wsum < 0.5) return null;
  const hue = ((Math.atan2(y, x) * 3) / Math.PI + 6) % 6;
  return { h: Math.round(hue * 60), s: Math.round(Math.min(75, Math.max(48, (ssum / wsum) * 100))) };
}

/** CSS variables `--acc-h` / `--acc-s` for the drawer, or undefined until the art loads (or when there is none). */
export function useArtAccent(game: { id: number; artVersion: number; artKinds: readonly ArtKind[] }): CSSProperties | undefined {
  const kind: ArtKind | null = game.artKinds.includes("header") ? "header" : game.artKinds.includes("hero") ? "hero" : null;
  const src = kind ? artUrl(game, kind) : null;
  const [acc, setAcc] = useState<Accent | null>(src ? (cache.get(src) ?? null) : null);
  const retry = useArtRetry(src ? [src] : []);
  const failed = src != null && retry.failed(src);
  useEffect(() => {
    if (!src) return setAcc(null);
    if (cache.has(src)) return setAcc(cache.get(src) ?? null);
    if (failed) return;
    let live = true;
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      let a: Accent | null = null;
      try {
        a = sample(img);
      } catch {
        a = null; // tainted canvas: no accent, the neutral one stays
      }
      cache.set(src, a);
      if (live) setAcc(a);
    };
    img.onerror = () => retry.fail(src);
    img.src = src;
    return () => {
      live = false;
      img.onerror = null;
    };
  }, [src, failed, retry]);
  return acc ? ({ "--acc-h": acc.h, "--acc-s": `${acc.s}%` } as CSSProperties) : undefined;
}
