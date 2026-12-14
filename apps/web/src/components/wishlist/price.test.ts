import { describe, expect, it } from "vitest";
import { formatMinor, formatTotals, isRegion, minorToField, parseMoney, relativeTime, safeStoreUrl, sumByCurrency } from "./price.ts";

const ok = (s: string) => {
  const r = parseMoney(s);
  return r.ok ? r.minor : r.error;
};

describe("parseMoney", () => {
  it("reads plain and symbol-prefixed amounts", () => {
    expect(ok("19.99")).toBe(1999);
    expect(ok("£19.99")).toBe(1999);
    expect(ok("$ 5")).toBe(500);
    expect(ok("20")).toBe(2000);
    expect(ok(" 0 ")).toBe(0);
    expect(ok("EUR 7.5")).toBe(750);
  });
  it("reads a decimal comma", () => {
    expect(ok("19,99")).toBe(1999);
    expect(ok("19,9")).toBe(1990);
  });
  it("tells grouping from decimals", () => {
    expect(ok("1,299.99")).toBe(129_999);
    expect(ok("1.299,99")).toBe(129_999);
    expect(ok("1,299")).toBe(129_900);
    expect(ok("1,299,000")).toMatch(/too high/);
    expect(ok("12,345")).toBe(1_234_500);
  });
  it("rejects what is not a price", () => {
    expect(ok("")).toMatch(/Enter a price/);
    expect(ok("free")).toMatch(/Enter a price/);
    expect(ok("-5")).toMatch(/negative/);
    expect(ok("19.999")).toMatch(/two decimal/);
    expect(ok("19.9999")).toMatch(/two decimal/);
    expect(ok("999999")).toMatch(/too high/);
  });
});

describe("formatMinor", () => {
  it("formats by the price's own currency", () => {
    expect(formatMinor(3499, "GBP")).toBe("£34.99");
    expect(formatMinor(3499, "USD")).toMatch(/34\.99/);
    expect(formatMinor(1000, "EUR")).toContain("10.00");
    expect(formatMinor(null, "GBP")).toBe("");
  });
  it("survives a code Intl does not know", () => {
    expect(formatMinor(250, "??")).toBe("2.50 ??");
  });
  it("round trips through the field text", () => {
    expect(minorToField(1999)).toBe("19.99");
    expect(minorToField(null)).toBe("");
    expect(parseMoney(minorToField(5)).ok && (parseMoney(minorToField(5)) as { minor: number }).minor).toBe(5);
  });
});

describe("totals", () => {
  const item = (effectiveMinor: number | null, currency = "GBP") => ({ price: { effectiveMinor, currency } });
  it("sums per currency and skips unpriced games", () => {
    const t = sumByCurrency([item(1000), item(null), item(250), item(500, "USD")]);
    expect(t).toEqual([
      { currency: "GBP", minor: 1250, count: 2 },
      { currency: "USD", minor: 500, count: 1 },
    ]);
    expect(formatTotals(t)).toContain(" and ");
    expect(formatTotals(sumByCurrency([item(31_240)]))).toBe("£312.40");
    expect(sumByCurrency([])).toEqual([]);
  });
});

describe("safeStoreUrl", () => {
  it("only follows https", () => {
    expect(safeStoreUrl("https://store.steampowered.com/app/1")).toBe("https://store.steampowered.com/app/1");
    expect(safeStoreUrl("http://example.com")).toBeNull();
    expect(safeStoreUrl("javascript:alert(1)")).toBeNull();
    expect(safeStoreUrl("https://")).toBeNull();
    expect(safeStoreUrl(null)).toBeNull();
  });
});

describe("misc", () => {
  it("validates regions", () => {
    expect(isRegion("GB")).toBe(true);
    expect(isRegion(" us ")).toBe(true);
    expect(isRegion("GBR")).toBe(false);
    expect(isRegion("1A")).toBe(false);
  });
  it("words times relative to now", () => {
    const now = Date.parse("2026-12-14T12:00:00Z");
    expect(relativeTime("2026-12-14T11:59:40Z", now)).toBe("just now");
    expect(relativeTime("2026-12-14T09:00:00Z", now)).toBe("3 hr ago");
    expect(relativeTime("2026-12-14T11:58:00Z", now)).toBe("2 min ago");
    expect(relativeTime("2026-12-13T12:00:00Z", now)).toBe("yesterday");
    expect(relativeTime(null, now)).toBe("");
  });
});
