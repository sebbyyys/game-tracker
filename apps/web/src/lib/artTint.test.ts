import { describe, expect, it } from "vitest";
import { accentVars, contrast, secondaryVars, surfaceVars, type ThemeName } from "./accent.ts";
import { artTint, tintVars, type TintStyle } from "./artTint.ts";

/** What the browser shows: `top` at `alpha` over `bottom`, mixed channel by channel. */
const over = (top: string, alpha: number, bottom: string) =>
  `#${[1, 3, 5].map((i) => Math.round(parseInt(top.slice(i, i + 2), 16) * alpha + parseInt(bottom.slice(i, i + 2), 16) * (1 - alpha)).toString(16).padStart(2, "0")).join("")}`.toUpperCase();

/** The surfaces the tinted cards have, and every text colour that sits on them (styles/design.css and midnight.css). */
const LOOKS: Record<TintStyle, Record<ThemeName, { surfaces: string[]; text: string[] }>> = {
  classic: {
    dark: { surfaces: ["#0F1D33", "#171717"], text: ["#FFFFFF", "#CFCFCF", "#9E9E9E", "#A9B9CF", "#FF9C66"] },
    light: { surfaces: ["#EEF4FF", "#FEFCFA"], text: ["#1D1A17", "#47433E", "#5F5A54", "#3D4E66", "#BC1B06"] },
  },
  midnight: {
    dark: { surfaces: ["#15122A", "#0F0F13"], text: ["#ECECF1", "#B5B5C0", "#8E8E9B", "#B3AAD9", "#F4A272"] },
    light: { surfaces: ["#F1EFFF", "#FCFCFE"], text: ["#15151C", "#45454F", "#5E5E6C", "#4D4778", "#B3280A"] },
  },
};

const EXTREMES = ["#FFFFFF", "#000000", "#FFFF00", "#FF0000", "#808080", "#00FF00", "#0000FF", "#00FFFF", "#FF00FF", "#FF8800", "#8B3A2F", "#3F7D4E", "#C9A227", "#2D6CDF"];
/** Colours someone might choose in Midnight's Settings. */
const PICKS = ["#FFFF00", "#FF0000", "#2D6CDF", "#34B874", "#FFFFFF", "#000000"];

/** The lowest contrast of any text colour on any tinted surface, over every extreme art colour. */
function worst(style: TintStyle, theme: ThemeName, surfaces: string[], text: string[]) {
  let low = Infinity;
  for (const art of EXTREMES) {
    const t = artTint(art, theme, style);
    if (!t) continue;
    for (const surface of surfaces)
      for (const alpha of [t.bloom, t.flat]) {
        const shown = over(t.wash, alpha, surface);
        for (const ink of text) low = Math.min(low, contrast(ink, shown));
      }
  }
  return low;
}

describe.each(["classic", "midnight"] as const)("art tint in %s", (style) => {
  describe.each(["dark", "light"] as const)("%s theme", (theme) => {
    const { surfaces, text } = LOOKS[style][theme];

    it("keeps every text colour at 4.5:1 or better, whatever the art", () => {
      expect(worst(style, theme, surfaces, text)).toBeGreaterThanOrEqual(4.5);
    });

    it("leaves art without a real colour, and no art, exactly as today", () => {
      for (const grey of ["#FFFFFF", "#000000", "#808080", "#7E8082"]) expect(artTint(grey, theme, style)).toBeNull();
      expect(artTint(null, theme, style)).toBeNull();
      expect(artTint(undefined, theme, style)).toBeNull();
    });

    it("tints strong colours, keeping their hue apart", () => {
      const reds = artTint("#FF0000", theme, style)!;
      const blues = artTint("#0000FF", theme, style)!;
      expect(reds.wash).not.toBe(blues.wash);
      const vars = tintVars(reds);
      expect(vars["--tint-a"]).toMatch(/^rgb\(\d+ \d+ \d+ \/ [\d.]+\)$/);
      expect(vars["--tint-glow"]).toBe(reds.edge);
    });
  });
});

describe("art tint over your own Midnight colours", () => {
  describe.each(["dark", "light"] as const)("%s theme", (theme) => {
    const { surfaces, text } = LOOKS.midnight[theme];

    it("stays readable on an accent-coloured panel or your own card colour", () => {
      const own = PICKS.flatMap((hex) => [accentVars(hex, theme)["--np"]!, surfaceVars(hex, theme)["--panel"]!]);
      expect(worst("midnight", theme, own, text)).toBeGreaterThanOrEqual(4.5);
    });

    it("stays readable for your own warning colour and accent's quiet text", () => {
      const own = PICKS.flatMap((hex) => [secondaryVars("warn", hex, theme)["--warn"]!, accentVars(hex, theme)["--np-muted"]!]);
      expect(worst("midnight", theme, surfaces, own)).toBeGreaterThanOrEqual(4.5);
    });
  });
});

it("is quieter in Classic than in Midnight", () => {
  for (const theme of ["dark", "light"] as const) {
    const c = artTint("#FF0000", theme, "classic")!;
    const m = artTint("#FF0000", theme, "midnight")!;
    expect(c.bloom).toBeLessThan(m.bloom);
    expect(c.flat).toBeLessThan(m.flat);
  }
});
