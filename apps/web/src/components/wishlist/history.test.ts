import { describe, expect, it } from "vitest";
import { changeTimes, chooseSeries, findOffer, labelBaselines, monthTicks, niceScale, priceMarks, stepPath, valueAt, type HistorySeries } from "./history.ts";

const s = (store: string, pts: [string, number][], kind: "retail" | "keyshop" = "retail"): HistorySeries => ({ store, kind, points: pts.map(([at, priceMinor]) => ({ at, priceMinor })) });
const steam = s("Steam", [["2026-10-01T00:00:00Z", 1999], ["2026-11-20T00:00:00Z", 999]]);
const gog = s("GOG", [["2026-10-05T00:00:00Z", 1499]]);
const keys = s("GG.deals key shops", [["2026-12-01T00:00:00Z", 849]], "keyshop");

describe("chooseSeries", () => {
  it("uses the shown stores in their order with stable slots, skipping ones without history", () => {
    const out = chooseSeries([steam, gog, keys], ["Fanatical", "gog", "GG.deals key shops"], null);
    expect(out.map((p) => [p.series.store, p.slot])).toEqual([["GOG", 1], ["GG.deals key shops", 2]]);
  });
  it("falls back to the best-price store, else the lowest latest price", () => {
    expect(chooseSeries([steam, gog], [], "GOG")[0]?.series.store).toBe("GOG");
    expect(chooseSeries([steam, gog], [], null)[0]?.series.store).toBe("Steam");
    expect(chooseSeries([s("Empty", [])], [], null)).toEqual([]);
  });
});

describe("valueAt and changeTimes", () => {
  it("holds a price until the next change and is null before the first", () => {
    expect(valueAt(steam, Date.parse("2026-09-01T00:00:00Z"))).toBeNull();
    expect(valueAt(steam, Date.parse("2026-11-01T00:00:00Z"))).toBe(1999);
    expect(valueAt(steam, Date.parse("2026-12-01T00:00:00Z"))).toBe(999);
  });
  it("lists each moment once", () => {
    expect(changeTimes(chooseSeries([steam, gog], ["Steam", "GOG"], null))).toHaveLength(3);
  });
});

describe("scales and paths", () => {
  it("niceScale rounds up to a clean maximum", () => {
    expect(niceScale(1999)).toMatchObject({ max: 2000 });
    expect(niceScale(1999).ticks).toEqual([0, 500, 1000, 1500, 2000]);
    expect(niceScale(0).max).toBeGreaterThan(0);
    expect(niceScale(5999).max).toBeGreaterThanOrEqual(5999);
  });
  it("stepPath steps horizontally then vertically and holds to the end", () => {
    expect(stepPath([{ x: 0, y: 10 }, { x: 5, y: 20 }], 9)).toBe("M0 10H5V20H9");
    expect(stepPath([], 9)).toBe("");
  });
  it("monthTicks gives month starts, thinned", () => {
    const t = monthTicks(Date.parse("2026-01-15"), Date.parse("2026-12-14"), 4);
    expect(t.length).toBeLessThanOrEqual(6);
    expect(new Date(t[0]!).getDate()).toBe(1);
  });
});

it("findOffer matches names case-insensitively", () => {
  const o = { store: "GOG", kind: "retail" as const, priceMinor: 1, regularMinor: null, cutPct: null, url: null, source: "itad" as const };
  expect(findOffer([o], " gog ")).toBe(o);
  expect(findOffer([o], "Steam")).toBeUndefined();
});

describe("priceMarks", () => {
  const item = { price: { currency: "GBP", currentMinor: 1749, lowestMinor: 1249 }, priceTargetMinor: 1500 };
  it("labels the lowest price ever and your target", () => {
    expect(priceMarks(item, "GBP").map((m) => [m.kind, m.priceMinor, m.label])).toEqual([
      ["low", 1249, "Lowest ever £12.49"],
      ["target", 1500, "Your target £15.00"],
    ]);
  });
  it("draws today's price as the low when it is under the stored one", () => {
    expect(priceMarks({ price: { ...item.price, currentMinor: 999 } }, "GBP")[0]?.priceMinor).toBe(999);
  });
  it("leaves out what isn't known, and everything in another currency", () => {
    expect(priceMarks({ price: { ...item.price, lowestMinor: null } }, "GBP")).toEqual([]);
    expect(priceMarks(item, "USD")).toEqual([]);
  });
});

describe("labelBaselines", () => {
  it("puts each label just above its line when they have room", () => {
    expect(labelBaselines([100, 40], 160)).toEqual([95, 35]);
  });
  it("splits two close labels above and below, whichever order they come in", () => {
    expect(labelBaselines([100, 96], 160)).toEqual([114, 91]);
    expect(labelBaselines([96, 100], 160)).toEqual([91, 114]);
    expect(labelBaselines([100, 100], 160)).toEqual([114, 95]);
  });
  it("stacks both above when there is no room under the lower line", () => {
    const [lower, upper] = labelBaselines([158, 154], 160);
    expect(lower).toBe(153);
    expect(upper).toBe(139);
  });
});
