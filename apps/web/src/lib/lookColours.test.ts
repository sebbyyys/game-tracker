import { describe, expect, it } from "vitest";
import { buildStored, contrast } from "./accent.ts";
import { CLASSIC_PRESETS, LOOK_VAR_NAMES, PALETTES, SHELLS, buildLook, buttonVars, colourKey, lookVars, normalizeLook, shellVars } from "./lookColours.ts";
import { roomVars, hueFrom } from "./room.ts";

const HUES = ["#D7DED7", "#8FB2DC", "#B08CC8", "#D98E70", "#D9C48C", "#A4A7AD", "#FF0000", "#00FF00", "#0000FF", "#FFFF00", "#000000", "#FFFFFF"];

describe("colours per look", () => {
  it("keeps one key per look, and Midnight's is the old one", () => {
    expect(colourKey("midnight")).toBe("gt-accent");
    expect(colourKey("classic")).toBe("gt-accent.classic");
    expect(new Set(["classic", "midnight", "lamplight", "handheld"].map((s) => colourKey(s as "midnight"))).size).toBe(4);
  });
  it("stores Midnight exactly as before", () => {
    const p = { accent: "#14B8A6", bg: "#101820", glow: "off" as const, shell: "#FF0000" };
    expect(buildLook("midnight", p)).toEqual(buildStored(p));
    expect(buildLook("midnight", p)).not.toHaveProperty("shell");
  });
  it("never leaks one look's picks into another, and Classic takes the accent only", () => {
    const p = { accent: "#14B8A6", shell: "#B08CC8", mode: "own" as const, glow: "soft" as const, bg: "#101820" };
    expect(normalizeLook("classic", p)).toEqual({ accent: "#14B8A6" });
    expect(normalizeLook("lamplight", p)).toEqual({ accent: "#14B8A6", mode: "own", glow: "soft" });
    expect(normalizeLook("handheld", p)).toEqual({ accent: "#14B8A6", shell: "#B08CC8" });
  });
  it("leaves Original alone, and offers the seven accents in order", () => {
    expect(buildLook("classic", {})).toBeNull();
    expect(buildLook("classic", { accent: "teal" })).toBeNull();
    expect(lookVars("classic", {}, "dark")).toEqual({});
    expect(CLASSIC_PRESETS.map((p) => p.label)).toEqual(["Blue", "Teal", "Green", "Amber", "Orange", "Rose", "Violet"]);
    // Violet is Midnight's default but a real pick here.
    expect(buildLook("classic", { accent: PALETTES.midnight.accent })?.accent).toBe(PALETTES.midnight.accent);
  });
  it("keeps Classic's status colours out of the accent", () => {
    for (const k of Object.keys(lookVars("classic", { accent: "#F4577A" }, "dark"))) expect(k).not.toMatch(/^--(h-|t-|warn|err|goal|mo|star|btn|on-btn)/);
  });
  it("treats defaults and junk as unset", () => {
    expect(buildLook("lamplight", { accent: PALETTES.lamplight.accent, glow: undefined })).toBeNull();
    expect(buildLook("handheld", { accent: PALETTES.handheld.accent, shell: SHELLS[0]!.hex })).toBeNull();
    expect(buildLook("handheld", { accent: "red", shell: "#12" })).toBeNull();
  });
  it("lights Lamplight from the own colour, only in own mode", () => {
    expect(lookVars("lamplight", { accent: "#4C8DF6" }, "dark")).toEqual({});
    expect(lookVars("lamplight", { accent: "#4C8DF6", mode: "own" }, "dark")).toEqual(roomVars(hueFrom("#4C8DF6"), "dark"));
  });
  it("only ever sets variables that switching can clear", () => {
    for (const vars of [lookVars("classic", { accent: "#14B8A6" }, "light"), lookVars("midnight", { accent: "#14B8A6", bg: "#101820", done: "#00AA00" }, "dark"), lookVars("lamplight", { mode: "own" }, "light"), lookVars("handheld", { shell: "#B08CC8", accent: "#4FB4E8" }, "light")])
      for (const k of Object.keys(vars)) expect(LOOK_VAR_NAMES).toContain(k);
  });
  it("keeps Handheld's ink readable on any shell", () => {
    for (const hex of HUES)
      for (const theme of ["dark", "light"] as const) {
        const v = shellVars(hex, theme);
        for (const ink of ["--ink", "--ink-2", "--ink-3"]) for (const s of ["--shell", "--shell-2", "--plate", "--key", "--well"]) expect(contrast(v[ink]!, v[s]!), `${ink} on ${s} ${hex} ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
  });
  it("keeps any button colour readable, on the key and as text on any shell", () => {
    for (const hex of [...PALETTES.handheld.presets.map((p) => p.hex), ...HUES])
      for (const theme of ["dark", "light"] as const) {
        const v = buttonVars(hex, theme);
        expect(contrast(v["--coral-ink"]!, v["--coral"]!), `cap ${hex}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v["--coral-ink"]!, v["--coral-hi"]!), `hover ${hex}`).toBeGreaterThanOrEqual(4.5);
        for (const shell of SHELLS) {
          const s = shellVars(shell.hex, theme);
          for (const k of ["--shell", "--plate", "--key", "--well"]) expect(contrast(v["--coral-text"]!, s[k]!), `${hex} on ${shell.id} ${k} ${theme}`).toBeGreaterThanOrEqual(4.5);
        }
      }
  });
});
