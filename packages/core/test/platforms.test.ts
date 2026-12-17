import { describe, expect, it } from "vitest";
import { autoIconFor, normalizePlatformName, platformIconKey, platformMonogram } from "../src/platforms.ts";

describe("platform keys", () => {
  it("normalises case, edges and inner spaces", () => {
    expect(normalizePlatformName("  Nintendo   Switch ")).toBe("nintendo switch");
  });
  it("maps aliases to one key", () => {
    expect(platformIconKey("PS5")).toBe(platformIconKey("PlayStation 5"));
    expect(platformIconKey("Nintendo Switch")).toBe("switch");
    expect(platformIconKey("PC (Microsoft Windows)")).toBe("pc");
    expect(platformIconKey("Windows")).toBe("pc");
    expect(platformIconKey("Xbox Series X/S")).toBe("xbox series");
  });
  it("keeps unknown names as normalised text", () => {
    expect(platformIconKey(" Amiga  500 ")).toBe("amiga 500");
  });
  it("picks a built-in icon family, or none", () => {
    expect(autoIconFor("PS4")).toBe("playstation");
    expect(autoIconFor("PS5")).toBe("playstation");
    expect(autoIconFor("Switch 2")).toBe("switch");
    expect(autoIconFor("Steam Deck")).toBe("steamdeck");
    expect(autoIconFor("Amiga")).toBeNull();
  });
  it("makes monograms", () => {
    expect(platformMonogram("Amiga")).toBe("AM");
    expect(platformMonogram("Sega Mega Drive")).toBe("SM");
    expect(platformMonogram("3DO")).toBe("3D");
    expect(platformMonogram("")).toBe("?");
  });
});
