import { describe, expect, it } from "vitest";
import { defaultGotDate } from "./gotDate.ts";

describe("the date the Add game form starts with", () => {
  it("is today with no start or finish date", () => {
    expect(defaultGotDate("2026-12-12")).toBe("2026-12-12");
    expect(defaultGotDate("2026-12-12", null, null)).toBe("2026-12-12");
    expect(defaultGotDate("2026-12-12", "")).toBe("2026-12-12");
  });

  it("is never after the start or the finish date", () => {
    expect(defaultGotDate("2026-12-12", "2026-11-01")).toBe("2026-11-01");
    expect(defaultGotDate("2026-12-12", null, "2025-03-09")).toBe("2025-03-09");
    expect(defaultGotDate("2026-12-12", "2025-01-02", "2025-03-09")).toBe("2025-01-02");
  });

  it("stays today when the form's date is later than today", () => {
    expect(defaultGotDate("2026-12-12", "2027-01-01")).toBe("2026-12-12");
  });
});
