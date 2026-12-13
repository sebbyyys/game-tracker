import { describe, expect, it } from "vitest";
import { formatDuration, parseDuration, parseOptionalDuration } from "../src/durations.ts";

const ok = (minutes: number) => ({ ok: true, minutes });

describe("parseDuration", () => {
  it.each([
    ["23h 50m", 1430],
    ["23h50m", 1430],
    ["23H 50M", 1430],
    ["  23h   50m ", 1430],
    ["23h", 1380],
    ["50m", 50],
    ["0h 53m", 53],
    ["1h 75m", 135],
    ["23:50", 1430],
    ["0:05", 5],
    ["23.5", 1410],
    ["23,5", 1410],
    [".5", 30],
    ["23", 1380],
    ["0", 0],
    ["1.25h", 75],
    ["2 hrs 5 mins", 125],
    ["3 hours", 180],
    ["45 minutes", 45],
    ["0.01", 1], // 0.6 min rounds to 1
  ])("%s → %i min", (input, minutes) => {
    expect(parseDuration(input)).toEqual(ok(minutes));
  });

  it("treats numbers as hours", () => {
    expect(parseDuration(1.5)).toEqual(ok(90));
  });

  it.each(["", "   ", "abc", "-1h", "23:75", "1h 30", "h", "m", "1:2:3", "1.2.3", "5 days"])("rejects %j", (input) => {
    const r = parseDuration(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.length).toBeGreaterThan(5);
  });

  it("rejects null, NaN, negatives and absurd values", () => {
    expect(parseDuration(null).ok).toBe(false);
    expect(parseDuration(Number.NaN).ok).toBe(false);
    expect(parseDuration(-1).ok).toBe(false);
    expect(parseDuration("99999999h").ok).toBe(false);
  });

  it("parseOptionalDuration maps blank to null", () => {
    expect(parseOptionalDuration("")).toEqual({ ok: true, minutes: null });
    expect(parseOptionalDuration(null)).toEqual({ ok: true, minutes: null });
    expect(parseOptionalDuration("1h")).toEqual(ok(60));
  });
});

describe("formatDuration", () => {
  it.each([
    [1430, "23h 50m"],
    [245, "4h 05m"],
    [53, "0h 53m"],
    [0, "0h 00m"],
    [127_133, "2,118h 53m"],
    [127_132, "2,118h 52m"],
    [59.6, "1h 00m"],
    [-90, "-1h 30m"],
  ])("%d → %s", (min, text) => {
    expect(formatDuration(min)).toBe(text);
  });

  it("shows a marker for missing values", () => {
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(undefined, "-")).toBe("-");
    expect(formatDuration(Number.NaN)).toBe("—");
  });

  it("round-trips", () => {
    for (const m of [0, 1, 59, 60, 61, 1430, 127_133]) {
      const r = parseDuration(formatDuration(m).replace(",", ""));
      expect(r).toEqual(ok(m));
    }
  });
});
