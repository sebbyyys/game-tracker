import { describe, expect, it } from "vitest";
import { addDays, dayOfYear, daysBetween, daysInYear, isIsoDate, isLeapYear, monthOf, todayIn, yearOf } from "../src/index.ts";

describe("dates", () => {
  it("todayIn uses the given zone and instant", () => {
    const now = new Date("2026-12-12T23:30:00Z");
    expect(todayIn("UTC", now)).toBe("2026-12-12");
    expect(todayIn("Europe/Warsaw", now)).toBe("2026-12-13");
    expect(todayIn("America/Los_Angeles", now)).toBe("2026-12-12");
  });

  it("daysBetween is to − from in whole days, across DST and years", () => {
    expect(daysBetween("2026-12-01", "2026-12-12")).toBe(11);
    expect(daysBetween("2026-12-12", "2026-12-01")).toBe(-11);
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2);
    expect(daysBetween("2023-12-31", "2024-12-31")).toBe(366);
    expect(daysBetween("2026-12-12", "2026-12-12")).toBe(0);
  });

  it("addDays crosses month, year and leap day", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-12-12", 0)).toBe("2026-12-12");
  });

  it("yearOf / monthOf", () => {
    expect(yearOf("2026-12-12")).toBe(2026);
    expect(monthOf("2026-01-31")).toBe(1);
    expect(monthOf("2026-12-12")).toBe(12);
  });

  it("dayOfYear and daysInYear handle leap years", () => {
    expect(dayOfYear("2026-01-01")).toBe(1);
    expect(dayOfYear("2026-12-31")).toBe(365);
    expect(dayOfYear("2024-12-31")).toBe(366);
    expect(dayOfYear("2024-03-01")).toBe(61);
    expect(dayOfYear("2026-03-01")).toBe(60);
    expect(dayOfYear("2026-12-12")).toBe(346);
    expect(daysInYear(2024)).toBe(366);
    expect(daysInYear(2026)).toBe(365);
    expect(daysInYear(1900)).toBe(365);
    expect(daysInYear(2000)).toBe(366);
    expect(daysInYear("2028-06-01")).toBe(366);
    expect(isLeapYear(2100)).toBe(false);
  });

  it("isIsoDate accepts only real yyyy-mm-dd dates", () => {
    expect(isIsoDate("2024-02-29")).toBe(true);
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("2026-1-01")).toBe(false);
    expect(isIsoDate(20260101)).toBe(false);
    expect(isIsoDate(null)).toBe(false);
  });

  it("throws on malformed dates instead of returning NaN", () => {
    expect(() => daysBetween("nope", "2026-01-01")).toThrow(RangeError);
    expect(() => yearOf("2026-02-30")).toThrow(RangeError);
  });
});
