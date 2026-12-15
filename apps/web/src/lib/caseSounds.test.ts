import { describe, expect, it } from "vitest";
import { MIN_TICK_GAP_MS, tickAllowed, tickPitch } from "./caseSounds.ts";

describe("tickAllowed", () => {
  it("lets the first tick through and caps the rate", () => {
    expect(tickAllowed(1000, -1)).toBe(true);
    expect(tickAllowed(1000 + MIN_TICK_GAP_MS - 1, 1000)).toBe(false);
    expect(tickAllowed(1000 + MIN_TICK_GAP_MS, 1000)).toBe(true);
  });
});

describe("tickPitch", () => {
  it("stays within the spread around the base", () => {
    expect(tickPitch(0.5, 1000, 0.1)).toBeCloseTo(1000);
    expect(tickPitch(0, 1000, 0.1)).toBeCloseTo(900);
    expect(tickPitch(1, 1000, 0.1)).toBeCloseTo(1100);
  });
});
