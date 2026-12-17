import { describe, expect, it } from "vitest";
import { splitPlayByDay, startOfLocalDay } from "../src/calc/play-days.ts";

const sum = (r: { minutes: number }[]) => r.reduce((a, b) => a + b.minutes, 0);

describe("splitPlayByDay", () => {
  it("splits 10 hours ending at 01:14 into 526 and 74 minutes", () => {
    const r = splitPlayByDay(new Date("2026-12-17T01:14:00Z"), 600, "UTC");
    expect(r).toEqual([{ date: "2026-12-16", minutes: 526 }, { date: "2026-12-17", minutes: 74 }]);
  });

  it("keeps play inside one day as one part", () => {
    expect(splitPlayByDay(new Date("2026-12-17T15:00:00Z"), 90, "UTC")).toEqual([{ date: "2026-12-17", minutes: 90 }]);
  });

  it("uses the local midnight of the time zone", () => {
    // 01:14 in Sydney (UTC+11) on 17 Dec is 14:14 UTC on 16 Dec.
    const r = splitPlayByDay(new Date("2026-12-16T14:14:00Z"), 600, "Australia/Sydney");
    expect(r).toEqual([{ date: "2026-12-16", minutes: 526 }, { date: "2026-12-17", minutes: 74 }]);
  });

  it("spreads an offline catch-up over several midnights and sums exactly", () => {
    const r = splitPlayByDay(new Date("2026-12-18T02:00:00Z"), 3000, "UTC"); // 50 hours
    expect(r.map((x) => x.date)).toEqual(["2026-12-16", "2026-12-17", "2026-12-18"]);
    expect(r).toEqual([{ date: "2026-12-16", minutes: 1440 }, { date: "2026-12-17", minutes: 1440 }, { date: "2026-12-18", minutes: 120 }]);
    expect(sum(r)).toBe(3000);
  });

  it("handles the day the clocks go back (25 hour day)", () => {
    // London 25 Oct 2026: clocks go back at 02:00 BST -> 01:00 GMT. Midnight 26 Oct is 00:00 GMT = 00:00 UTC.
    const r = splitPlayByDay(new Date("2026-10-26T00:30:00Z"), 120, "Europe/London");
    expect(r).toEqual([{ date: "2026-10-25", minutes: 90 }, { date: "2026-10-26", minutes: 30 }]);
    expect(startOfLocalDay("2026-10-26", "Europe/London").toISOString()).toBe("2026-10-26T00:00:00.000Z");
    expect(startOfLocalDay("2026-10-25", "Europe/London").toISOString()).toBe("2026-10-24T23:00:00.000Z");
  });

  it("handles the day the clocks go forward", () => {
    // London 29 Mar 2026: midnight 30 Mar is 23:00 UTC on the 29th.
    const r = splitPlayByDay(new Date("2026-03-29T23:30:00Z"), 60, "Europe/London");
    expect(r).toEqual([{ date: "2026-03-29", minutes: 30 }, { date: "2026-03-30", minutes: 30 }]);
  });

  it("returns nothing for no minutes, and the parts always sum to the minutes", () => {
    expect(splitPlayByDay(new Date(), 0, "UTC")).toEqual([]);
    expect(splitPlayByDay(new Date(), -5, "UTC")).toEqual([]);
    const end = new Date("2026-12-17T00:00:20Z"); // seconds past the minute
    for (const m of [1, 2, 59, 600, 5000]) expect(sum(splitPlayByDay(end, m, "Europe/London"))).toBe(m);
  });
});
