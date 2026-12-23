import { describe, expect, it } from "vitest";
import { atLuminance, colourFromPixels, colourFromTitle, contrast, hexToRgb, hslToRgb, mix, rgbToHex, type Rgb } from "./colour.ts";

const WHITE: Rgb = [255, 255, 255];
const onWhite = (hex: string) => contrast(hexToRgb(hex), WHITE);
const solid = (r: number, g: number, b: number, n = 256) => Array.from({ length: n }, () => [r, g, b, 255]).flat();

describe("colour", () => {
  it("measures contrast as WCAG does", () => {
    expect(contrast([0, 0, 0], WHITE)).toBeCloseTo(21, 5);
    expect(contrast(WHITE, WHITE)).toBeCloseTo(1, 5);
  });

  it("gives white text at least 4.5:1 on a card of any art, pure colours, pastels and greys included", () => {
    for (let h = 0; h < 360; h += 5)
      for (const s of [0, 0.15, 0.5, 1])
        for (const l of [0.02, 0.2, 0.5, 0.8, 0.98]) {
          const [r, g, b] = hslToRgb(h, s, l).map(Math.round) as Rgb;
          const colour = colourFromPixels(solid(r, g, b, 16));
          expect(onWhite(colour)).toBeGreaterThanOrEqual(4.5);
          // The faintest text on a card is white at 85%.
          expect(contrast(hexToRgb(colour), hexToRgb(mix(colour, "#ffffff", 0.85)))).toBeGreaterThanOrEqual(4.5);
        }
  });

  it("is rich, not near-black, and keeps the art's strongest hue", () => {
    const [r, g, b] = hexToRgb(colourFromPixels([...solid(200, 30, 20, 180), ...solid(30, 60, 200, 60), ...solid(10, 10, 10, 60)]));
    expect(r).toBeGreaterThan(90);
    expect(r).toBeGreaterThan(g * 3);
    expect(r).toBeGreaterThan(b * 3);
  });

  it("stays neutral for grey art with a few coloured pixels", () => {
    const [r, g, b] = hexToRgb(colourFromPixels([...solid(120, 120, 120, 252), ...solid(255, 0, 0, 4)]));
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(20);
  });

  it("gives a game without art its own colour, the same every time, with readable white", () => {
    expect(colourFromTitle("Zz one")).toBe(colourFromTitle("Zz one"));
    const colours = new Set(Array.from({ length: 40 }, (_, i) => colourFromTitle(`Zz game ${i}`)));
    expect(colours.size).toBeGreaterThan(3);
    for (const c of colours) expect(onWhite(c)).toBeGreaterThanOrEqual(4.5);
  });

  it("converts hex both ways", () => {
    expect(rgbToHex(hexToRgb("#8f1d0f"))).toBe("#8f1d0f");
    expect(atLuminance(0, 0, 0)).toBe("#000000");
  });
});
