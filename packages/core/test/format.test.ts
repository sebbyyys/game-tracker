import { describe, expect, it } from "vitest";
import { formatNumber, formatPercent, formatRatio, formatYears, pluralize } from "../src/index.ts";

describe("format", () => {
  it("formatRatio always shows one decimal", () => {
    expect(formatRatio(2.5)).toBe("2.5x");
    expect(formatRatio(2)).toBe("2.0x");
    expect(formatRatio(1.26)).toBe("1.3x");
    expect(formatRatio(null)).toBe("—");
  });

  it("formatPercent takes a 0–1 fraction", () => {
    expect(formatPercent(0.734)).toBe("73%");
    expect(formatPercent(0.734, 1)).toBe("73.4%");
    expect(formatPercent(1)).toBe("100%");
    expect(formatPercent(12.5)).toBe("1,250%");
    expect(formatPercent(null, 0, "")).toBe("");
  });

  it("formatYears", () => {
    expect(formatYears(4.07)).toBe("4.1 years");
    expect(formatYears(1)).toBe("1 year");
    expect(formatYears(1.04)).toBe("1 year");
    expect(formatYears(2)).toBe("2 years");
    expect(formatYears(0)).toBe("0 years");
    expect(formatYears(null)).toBe("—");
  });

  it("pluralize", () => {
    expect(pluralize(1, "year")).toBe("1 year");
    expect(pluralize(0, "game")).toBe("0 games");
    expect(pluralize(2, "day ago", "days ago")).toBe("2 days ago");
    expect(pluralize(1234, "game")).toBe("1,234 games");
  });

  it("formatNumber groups thousands en-GB style", () => {
    expect(formatNumber(1234567)).toBe("1,234,567");
    expect(formatNumber(8.857, 1)).toBe("8.9");
    expect(formatNumber(-1500.5, 1)).toBe("-1,500.5");
  });

  it("never prints NaN or Infinity", () => {
    for (const bad of [Number.NaN, Infinity, -Infinity, undefined]) {
      expect(formatNumber(bad)).toBe("—");
      expect(formatRatio(bad)).toBe("—");
      expect(formatPercent(bad)).toBe("—");
      expect(formatYears(bad)).toBe("—");
    }
  });
});
