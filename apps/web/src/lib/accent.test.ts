import { describe, expect, it } from "vitest";
import { ALL_VAR_NAMES, DEFAULT_ACCENT, PRESETS, accentFill, accentVars, allVars, buildStored, clampContrast, contrast, hexToOklch, normalizePrefs, oklchToHex, parseHex, secondaryVars, surfaceVars } from "./accent.ts";

describe("colour conversion", () => {
  it("parses hex forms", () => {
    expect(parseHex("#abc")).toBe("#AABBCC");
    expect(parseHex("8b7cf6")).toBe("#8B7CF6");
    expect(parseHex("#12345")).toBeNull();
    expect(parseHex("zzzzzz")).toBeNull();
  });
  it("matches known OKLCH values", () => {
    const w = hexToOklch("#FFFFFF");
    expect(w.l).toBeCloseTo(1, 2);
    expect(w.c).toBeLessThan(0.01);
    const red = hexToOklch("#FF0000");
    expect(red.l).toBeCloseTo(0.628, 2);
    expect(red.c).toBeCloseTo(0.2577, 2);
    expect(red.h).toBeCloseTo(29.2, 0);
  });
  it("round-trips through OKLCH", () => {
    for (const p of PRESETS) expect(oklchToHex(hexToOklch(p.hex))).toBe(p.hex);
  });
  it("pulls an out-of-gamut colour back in range", () => {
    expect(oklchToHex({ l: 0.7, c: 0.5, h: 140 })).toMatch(/^#[0-9A-F]{6}$/);
  });
  it("computes WCAG contrast", () => {
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21, 1);
    expect(contrast("#777777", "#777777")).toBeCloseTo(1, 5);
  });
});

describe("derived tokens", () => {
  it("clampContrast reaches the minimum", () => {
    const hex = clampContrast({ l: 0.4, c: 0.15, h: 270 }, ["#1B1B22"], 4.5, 1);
    expect(contrast(hex, "#1B1B22")).toBeGreaterThanOrEqual(4.5);
  });
  it("keeps accent text at 4.5:1 or better for any hue, both themes", () => {
    for (let h = 0; h < 360; h += 15) {
      const hex = oklchToHex({ l: 0.6, c: 0.2, h });
      for (const [theme, bg] of [["dark", "#1B1B22"], ["light", "#E6E6EE"]] as const) {
        const v = accentVars(hex, theme);
        for (const k of ["--acc", "--acc2", "--acc3"]) expect(contrast(v[k]!, bg), `${k} h=${h} ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  it("text on the fill reaches 4.5:1 for any hue", () => {
    for (let h = 0; h < 360; h += 10) {
      const { fill, on } = accentFill(hexToOklch(oklchToHex({ l: 0.7, c: 0.2, h })));
      expect(contrast(fill, on), `h=${h}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("picks dark text on a yellow fill and white on a deep blue one", () => {
    expect(accentFill(hexToOklch("#F2B84B")).on).toBe("#0B0B0E");
    expect(accentFill(hexToOklch("#2040C0")).on).toBe("#FFFFFF");
  });
  it("derives the calendar, hover and tint tokens from the accent", () => {
    const v = accentVars("#14B8A6", "dark");
    expect(v["--t-backlog"]).toMatch(/^rgb\(\d+ \d+ \d+ \/ 0.14\)$/);
    expect(hexToOklch(v["--acc"]!).h).toBeCloseTo(hexToOklch("#14B8A6").h, -1);
    expect(v["--sel"]).not.toBe(accentVars("#F58A42", "dark")["--sel"]);
  });
  it("keeps surfaces inside a readable range", () => {
    const v = surfaceVars("#FFFFFF", "dark");
    expect(hexToOklch(v["--panel"]!).l).toBeLessThanOrEqual(0.261);
    expect(contrast("#8E8E9B", v["--inset2"]!)).toBeGreaterThan(4);
  });
  it("makes secondary colours text-safe", () => {
    const v = secondaryVars("done", "#003300", "dark");
    expect(contrast(v["--h-done"]!, "#1B1B22")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("prefs", () => {
  it("treats the default accent and junk as unset", () => {
    expect(normalizePrefs({ accent: DEFAULT_ACCENT, bg: "nope" })).toEqual({});
    expect(buildStored({ accent: DEFAULT_ACCENT })).toBeNull();
  });
  it("stores finished variables for both themes", () => {
    const s = buildStored({ accent: "#34b874" })!;
    expect(s.accent).toBe("#34B874");
    expect(s.v!.dark["--acc-fill"]).toBeTruthy();
    expect(s.v!.light["--acc"]).not.toBe(s.v!.dark["--acc"]);
  });
  it("lists every variable a pick can set", () => {
    for (const k of Object.keys(allVars({ accent: "#336699", bg: "#101010", surface: "#202020", playing: "#3366FF", done: "#33FF66", goal: "#FFCC00", warn: "#FF8800", danger: "#FF3333" }, "dark")))
      expect(ALL_VAR_NAMES).toContain(k);
  });
});
