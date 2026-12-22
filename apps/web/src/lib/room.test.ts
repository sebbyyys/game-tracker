import { describe, expect, it } from "vitest";
import { contrast, oklchToHex } from "./accent.ts";
import { CALM_HUE, hueFrom, roomVars } from "./room.ts";
import css from "../styles/lamplight.css?raw";

/** Every text colour against every surface it sits on. */
const PAIRS: [string, string[]][] = [
  ["--room-ink", ["--room", "--sleeve", "--raise"]],
  ["--room-ink2", ["--room", "--sleeve", "--raise"]],
  ["--room-ink3", ["--room", "--sleeve", "--raise"]],
  ["--lamp", ["--room", "--sleeve", "--raise"]],
  ["--onsolid", ["--solid"]],
];

describe("room colours", () => {
  it("keeps every text at 4.5:1 or better for any hue and strength, both themes", () => {
    for (const theme of ["dark", "light"] as const)
      for (const c of [0.09, 0.12, 0.15])
        for (let h = 0; h <= 350; h += 10) {
          const v = roomVars({ h, c }, theme);
          for (const [ink, surfaces] of PAIRS) for (const s of surfaces) expect(contrast(v[ink]!, v[s]!), `${ink} on ${s} h=${h} c=${c} ${theme}`).toBeGreaterThanOrEqual(4.5);
        }
  });
  it("takes the hue from a colourful cover and keeps the strength in range", () => {
    const red = hueFrom("#C03028");
    expect(red.h).toBeGreaterThan(20);
    expect(red.h).toBeLessThan(40);
    expect(red.c).toBe(0.15);
    expect(hueFrom(oklchToHex({ l: 0.5, c: 0.05, h: 250 })).c).toBe(0.09);
  });
  it("falls back to the calm lamp with no art or a grey cover", () => {
    for (const none of [null, undefined, "", "#808080", "#000000", "#FFFFFF", "#7A7C80"]) expect(hueFrom(none)).toEqual(CALM_HUE);
  });
});

describe("lamplight.css", () => {
  it("starts on the calm room, so the page looks right before any colour is painted", () => {
    for (const theme of ["dark", "light"] as const) {
      const block = new RegExp(`\\[data-theme="${theme}"\\] \\{([^}]*)\\}`).exec(css)![1]!;
      for (const [k, v] of Object.entries(roomVars(CALM_HUE, theme))) expect(block, `${k} ${theme}`).toContain(`${k}: ${v};`);
    }
  });
});
