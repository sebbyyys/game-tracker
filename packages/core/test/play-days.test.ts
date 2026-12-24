import { describe, expect, it } from "vitest";
import { addHours, fitHours, hourRanges, hourTotal, mergeDays, playedWhen, splitPlayByDay, startOfLocalDay } from "../src/calc/play-days.ts";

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

describe("splitPlayByDay with the time of day", () => {
  const timed = (end: string, minutes: number, zone = "UTC") => splitPlayByDay(new Date(end), minutes, zone, true);

  it("gives no hours unless the time is known", () => {
    expect(splitPlayByDay(new Date("2026-12-17T21:30:00Z"), 75, "UTC")[0]).not.toHaveProperty("hours");
  });

  it("puts each minute in its local hour", () => {
    expect(timed("2026-12-17T21:30:00Z", 75)).toEqual([{ date: "2026-12-17", minutes: 75, hours: { "20": 45, "21": 30 } }]);
    // UTC+5:45: 12:00 UTC is 17:45 there.
    expect(timed("2026-12-17T12:00:00Z", 60, "Asia/Kathmandu")[0]!.hours).toEqual({ "16": 15, "17": 45 });
  });

  it("splits at local midnight", () => {
    expect(timed("2026-12-17T00:40:00Z", 70)).toEqual([
      { date: "2026-12-16", minutes: 30, hours: { "23": 30 } },
      { date: "2026-12-17", minutes: 40, hours: { "0": 40 } },
    ]);
  });

  it("skips the hour the clocks jump over", () => {
    // London, 28 March 2027: 01:00 becomes 02:00.
    expect(timed("2027-03-28T02:30:00Z", 120, "Europe/London")).toEqual([{ date: "2027-03-28", minutes: 120, hours: { "0": 30, "2": 60, "3": 30 } }]);
  });

  it("counts the repeated hour twice", () => {
    // London, 31 October 2027: 02:00 becomes 01:00 again.
    expect(timed("2027-10-31T02:00:00Z", 180, "Europe/London")).toEqual([{ date: "2027-10-31", minutes: 180, hours: { "0": 60, "1": 120 } }]);
  });

  it("never changes the minutes per day, and the hours add up to them", () => {
    for (const zone of ["UTC", "Europe/London", "Australia/Lord_Howe", "Asia/Kathmandu"])
      for (const end of ["2027-03-28T01:10:30Z", "2027-04-03T15:00:29.999Z", "2027-10-31T01:00:30.500Z", "2026-12-31T23:59:59Z", "2026-12-17T00:00:00Z"])
        for (const minutes of [1, 7, 59, 61, 599, 960, 1500]) {
          const plain = splitPlayByDay(new Date(end), minutes, zone);
          const parts = splitPlayByDay(new Date(end), minutes, zone, true);
          expect(parts.map((p) => ({ date: p.date, minutes: p.minutes }))).toEqual(plain);
          for (const p of parts) expect(hourTotal(p.hours)).toBe(p.minutes);
        }
  });
});

describe("hours of a day", () => {
  it("adds up without going over the minutes", () => {
    expect(addHours({ "20": 30 }, { "20": 15, "21": 10 }, 60)).toEqual({ "20": 45, "21": 10 });
    expect(addHours({ "20": 30 }, { "20": 15, "21": 40 }, 60)).toEqual({ "20": 45, "21": 15 });
    expect(addHours({ "20": 60 }, { "9": 5 }, 60)).toEqual({ "20": 60 });
    expect(addHours(null, undefined, 60)).toBeNull();
  });

  it("only takes well formed hours that fit", () => {
    expect(fitHours({ "0": 30, "23": 30 }, 60)).toEqual({ "0": 30, "23": 30 });
    for (const bad of [null, "20", [], {}, { "24": 1 }, { "07": 1 }, { "7": 0 }, { "7": 1.5 }, { "7": "1" }, { "7": 61 }]) expect(fitHours(bad, 60)).toBeNull();
  });

  it("merges days, keeping what is known", () => {
    expect(mergeDays([{ date: "2026-12-02", minutes: 30, hours: { "20": 30 } }], [{ date: "2026-12-02", minutes: 20 }, { date: "2026-12-01", minutes: 5 }])).toEqual([
      { date: "2026-12-01", minutes: 5 },
      { date: "2026-12-02", minutes: 50, hours: { "20": 30 } },
    ]);
  });

  it("words the stretches, and only for entries known all through", () => {
    expect(hourRanges({ "21": 30, "20": 45 })).toBe("20:00 to 22:00");
    expect(hourRanges({ "9": 10, "23": 5 })).toBe("09:00 to 10:00, 23:00 to 00:00");
    expect(playedWhen([{ minutes: 75, hours: { "20": 45, "21": 30 } }, { minutes: 60 }, { minutes: 60, hours: { "8": 10 } }])).toBe("20:00 to 22:00");
    expect(playedWhen([{ minutes: 60, hours: { "8": 10 } }, { minutes: 5 }])).toBeNull();
  });
});
