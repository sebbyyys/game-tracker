import { describe, expect, it } from "vitest";
import { weekStartOf, weekSummary } from "../src/index.ts";

describe("weekStartOf", () => {
  it("starts on Monday", () => {
    expect(weekStartOf("2026-12-21")).toBe("2026-12-21"); // Monday
    expect(weekStartOf("2026-12-27")).toBe("2026-12-21"); // Sunday
    expect(weekStartOf("2027-01-01")).toBe("2026-12-28"); // across the year end
  });
});

describe("weekSummary", () => {
  const today = "2026-12-24"; // Thursday
  it("sums this week against last week", () => {
    const s = weekSummary(
      [
        { playedOn: "2026-12-21", minutes: 60 },
        { playedOn: "2026-12-24", minutes: 30 },
        { playedOn: "2026-12-24", minutes: 15 },
        { playedOn: "2026-12-20", minutes: 100 },
        { playedOn: "2026-12-14", minutes: 20 },
        { playedOn: "2026-12-13", minutes: 999 },
        { playedOn: "2026-12-25", minutes: 500 },
        { playedOn: "2026-12-22", minutes: 0 },
      ],
      [],
      today,
    );
    expect(s).toMatchObject({ weekStart: "2026-12-21", prevStart: "2026-12-14", thisMin: 105, lastMin: 120, deltaMin: -15, sessions: 3, days: 2, unlockCount: 0 });
  });
  it("lists the newest three unlocks of this week", () => {
    const a = (id: number, on: string | null) => ({ id, gameId: 1, name: `A${id}`, unlockedOn: on });
    const s = weekSummary([], [a(1, "2026-12-20"), a(2, "2026-12-21"), a(3, "2026-12-23"), a(4, "2026-12-23"), a(5, "2026-12-24"), a(6, null)], today);
    expect(s.unlockCount).toBe(4);
    expect(s.unlocks.map((u) => u.name)).toEqual(["A5", "A4", "A3"]);
  });
  it("handles an empty week", () => {
    expect(weekSummary([], [], today)).toMatchObject({ thisMin: 0, lastMin: 0, deltaMin: 0, sessions: 0, unlocks: [] });
  });
});
