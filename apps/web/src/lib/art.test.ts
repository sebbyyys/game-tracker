import { describe, expect, it } from "vitest";
import type { ArtPrefs } from "@gt/core";
import { focusStyle, pickArt, type PickableArt } from "./art.ts";

const prefs = (p: Partial<ArtPrefs>): ArtPrefs => ({ cover: false, banner: false, coverFocus: null, bannerFocus: null, fetched: [], ...p });
const game = (p: Partial<ArtPrefs> | null, more: Partial<PickableArt> = {}): PickableArt => ({ id: 3, artVersion: 2, artKinds: ["hero", "header"], artPrefs: p && prefs(p), steamAppId: null, ...more });
/** Which pictures a spot tries, in order, without the version and the server's address. */
const tries = (g: PickableArt, spot: "tall" | "wide", portraits = false) => pickArt(g, spot, { portraits }).map((c) => c.src.replace(/^.*\/api\//, "").replace(/[?&]v=\d+/, ""));

describe("pickArt", () => {
  it("leaves a game without pictures of its own as it was", () => {
    expect(tries(game(null), "wide", true)).toEqual(["games/3/art/header"]);
    expect(tries(game(null), "tall")).toEqual(["games/3/art/header"]);
    expect(tries(game(null, { artKinds: [] }), "tall")).toEqual([]);
  });

  it("gives each spot the picture of its shape when you have both", () => {
    const g = game({ cover: true, banner: true });
    expect(tries(g, "tall")[0]).toBe("games/3/art/custom?slot=cover");
    expect(tries(g, "wide")[0]).toBe("games/3/art/custom?slot=banner");
  });

  it("does not let one picture hide good fetched art of the other shape", () => {
    expect(tries(game({ banner: true, fetched: ["tall"] }), "tall").slice(0, 2)).toEqual(["games/3/art/header&fetched=tall", "games/3/art/custom?slot=banner"]);
    expect(tries(game({ cover: true, fetched: ["wide"] }), "wide").slice(0, 2)).toEqual(["games/3/art/header&fetched=wide", "games/3/art/custom?slot=cover"]);
    // Steam's tall cover counts as fetched tall art, only with lookups on.
    expect(tries(game({ banner: true }, { steamAppId: 620 }), "tall", true)[0]).toBe("gameinfo/steam-cover/620");
    expect(tries(game({ banner: true }, { steamAppId: 620 }), "tall")[0]).toBe("games/3/art/custom?slot=banner");
  });

  it("uses a single picture in both kinds of spot when nothing else fits", () => {
    expect(tries(game({ cover: true }), "wide")[0]).toBe("games/3/art/custom?slot=cover");
    expect(tries(game({ banner: true }), "tall")[0]).toBe("games/3/art/custom?slot=banner");
  });
});

describe("focusStyle", () => {
  it("changes nothing without a saved framing", () => {
    expect(focusStyle(null)).toBeUndefined();
  });

  it("holds the point, zooms around it, or shows the whole picture", () => {
    expect(focusStyle({ x: 20, y: 80, zoom: 1, fit: "fill" })).toEqual({ objectPosition: "20% 80%" });
    expect(focusStyle({ x: 20, y: 80, zoom: 1.5, fit: "fill" })).toEqual({ objectPosition: "20% 80%", scale: "1.5", transformOrigin: "20% 80%" });
    expect(focusStyle({ x: 20, y: 80, zoom: 2, fit: "whole" })).toEqual({ objectFit: "contain", objectPosition: "50% 50%" });
  });
});
