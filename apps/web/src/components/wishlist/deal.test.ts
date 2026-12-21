import { describe, expect, it } from "vitest";
import { goodDeal, lowestEver } from "./deal.ts";

/** A checked price in pence: now, the regular price and the lowest ever; `mine` is a price set by hand. */
const item = (current: number | null, regular: number | null, lowest: number | null, extra: { mine?: number; target?: number } = {}) => ({
  price: { currentMinor: current, regularMinor: regular, lowestMinor: lowest, effectiveMinor: extra.mine ?? current },
  priceTargetMinor: extra.target ?? null,
});

describe("lowestEver", () => {
  it("is the stored low, or today's price when that is under it", () => {
    expect(lowestEver({ currentMinor: 1500, lowestMinor: 1000 })).toBe(1000);
    expect(lowestEver({ currentMinor: 800, lowestMinor: 1000 })).toBe(800);
    expect(lowestEver({ currentMinor: null, lowestMinor: 1000 })).toBe(1000);
  });
  it("is never guessed from today's price alone", () => {
    expect(lowestEver({ currentMinor: 800, lowestMinor: null })).toBeNull();
  });
});

describe("goodDeal", () => {
  it("marks a price at its lowest ever, or under it (a new low)", () => {
    expect(goodDeal(item(1000, 3000, 1000))).toBe("lowest");
    expect(goodDeal(item(900, 3000, 1000))).toBe("lowest");
  });
  it("marks a discounted price within 10% of the low, to the penny", () => {
    expect(goodDeal(item(1100, 3000, 1000))).toBe("near");
    expect(goodDeal(item(1101, 3000, 1000))).toBeNull();
  });
  it("does not call a full price near its low", () => {
    expect(goodDeal(item(1050, 1050, 1000))).toBeNull();
    expect(goodDeal(item(1050, null, 1000))).toBeNull(); // no regular price: not known to be discounted
  });
  it("marks a price at or under your target", () => {
    expect(goodDeal(item(2000, 3000, 1000, { target: 2000 }))).toBe("target");
    expect(goodDeal(item(1999, 3000, 1000, { target: 2000 }))).toBe("target");
    expect(goodDeal(item(2001, 3000, 1000, { target: 2000 }))).toBeNull();
    expect(goodDeal(item(2500, 2500, 1000, { target: 3000 }))).toBe("target"); // full price now, but it has been cheaper
  });
  it("names the low before the target when both hold", () => {
    expect(goodDeal(item(1000, 3000, 1000, { target: 2000 }))).toBe("lowest");
    expect(goodDeal(item(1050, 3000, 1000, { target: 2000 }))).toBe("near");
  });
  it("uses a price you set by hand", () => {
    expect(goodDeal(item(2500, 3000, 1000, { mine: 1000 }))).toBe("lowest");
    expect(goodDeal(item(1000, 3000, 1000, { mine: 2500 }))).toBeNull();
    expect(goodDeal(item(null, null, 1000, { mine: 900 }))).toBe("lowest");
    expect(goodDeal(item(3000, 3000, 3000, { mine: 2000 }))).toBe("lowest");
    // The store has been cheaper than the stored low says, so your price is measured against that.
    expect(goodDeal(item(500, 3000, 1000, { mine: 1000 }))).toBeNull();
  });
  it("stays quiet when the price or the low is unknown", () => {
    expect(goodDeal(item(null, null, 1000))).toBeNull();
    expect(goodDeal(item(1000, 3000, null, { target: 2000 }))).toBeNull();
    expect(goodDeal(item(null, null, null, { mine: 500, target: 2000 }))).toBeNull();
  });
  it("stays quiet for a free game", () => {
    expect(goodDeal(item(0, 0, 0))).toBeNull();
    expect(goodDeal(item(0, 3000, 1000, { target: 2000 }))).toBeNull();
  });
  it("stays quiet for a game that has never been discounted", () => {
    expect(goodDeal(item(3000, 3000, 3000))).toBeNull();
    expect(goodDeal(item(3000, 3000, 3000, { target: 4000 }))).toBeNull();
  });
});
