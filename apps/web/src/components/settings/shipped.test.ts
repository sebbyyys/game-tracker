import { DEFAULT_SETTINGS } from "@gt/core/server";
import { describe, expect, it } from "vitest";
import { SHIPPED_PICK, sameValue } from "./shipped.ts";

describe("the shipped Pick score", () => {
  it("matches what a new install gets", () => {
    expect(SHIPPED_PICK).toEqual({ priorityPoints: DEFAULT_SETTINGS.priorityPoints, lengthBuckets: DEFAULT_SETTINGS.lengthBuckets });
  });
  it("is compared without minding key order, and notices a changed, added or removed value", () => {
    expect(sameValue({ b: [1, { c: 2 }], a: 1 }, { a: 1, b: [1, { c: 2 }] })).toBe(true);
    expect(sameValue({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameValue({ a: 1, b: 2 }, { a: 1 })).toBe(false);
    expect(sameValue([1], [1, 2])).toBe(false);
  });
});
