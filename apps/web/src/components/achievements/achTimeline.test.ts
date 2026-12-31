import { describe, expect, it } from "vitest";
import type { Achievement } from "../../lib/types.ts";
import { drawCount, milestones, monthsBetween, quietText, rowsToYear, timelineEntries, type TlEntry } from "./achTimeline.ts";

const ach = (id: number, gameId: number, unlockedOn: string | null, o: Partial<Achievement> = {}) => ({ id, gameId, name: `A${id}`, status: "Unlocked", unlockedOn, rarityPct: null, ...o }) as Achievement;
const title = (id: number) => ({ 1: "Zelda", 2: "Alan Wake" })[id] ?? String(id);
const shape = (entries: TlEntry[]) => entries.map((e) => (e.kind === "gap" ? `gap ${e.months}` : e.kind === "day" ? e.date : e.kind === "year" ? e.year : e.kind === "month" ? e.month : e.kind));
const none = new Map();

describe("timeline entries", () => {
  it("runs newest first with a year and month mark at each change, and undated ones at the end", () => {
    const list = [ach(1, 1, "2026-03-05"), ach(2, 1, "2026-03-04"), ach(3, 2, "2026-02-27"), ach(4, 2, "2025-12-30"), ach(5, 1, null), ach(6, 1, "2026-03-05", { status: "Locked" })];
    expect(shape(timelineEntries(list, none, title))).toEqual(["2026", "2026-03", "2026-03-05", "2026-03-04", "2026-02", "2026-02-27", "2025", "2025-12", "2025-12-30", "nodate", "undated"]);
  });
  it("writes a quiet stretch of two months or more, above the older year and month", () => {
    const list = [ach(1, 1, "2026-03-10"), ach(2, 1, "2026-01-10"), ach(3, 1, "2025-11-11"), ach(4, 1, "2024-09-01")];
    expect(shape(timelineEntries(list, none, title))).toEqual(["2026", "2026-03", "2026-03-10", "gap 2", "2026-01", "2026-01-10", "2025", "2025-11", "2025-11-11", "gap 14", "2024", "2024-09", "2024-09-01"]);
  });
  it("groups a day by game, rarest first, and marks a rare day", () => {
    const list = [ach(1, 1, "2026-03-05", { rarityPct: 40 }), ach(2, 2, "2026-03-05"), ach(3, 1, "2026-03-05", { rarityPct: 2 })];
    const day = timelineEntries(list, none, title).find((e) => e.kind === "day")!;
    expect(day.kind === "day" && [day.rare, day.blocks.map((b) => [b.gameId, b.items.map((a) => a.id)])]).toEqual([true, [[2, [2]], [1, [3, 1]]]]);
  });
});

describe("quiet stretches", () => {
  it("counts whole months", () => {
    expect(monthsBetween("2026-01-10", "2026-03-09")).toBe(1);
    expect(monthsBetween("2026-01-10", "2026-03-10")).toBe(2);
    expect(monthsBetween("2025-12-31", "2026-03-01")).toBe(2);
  });
  it("says how long in words", () => {
    expect(quietText(3)).toBe("Nothing unlocked for 3 months");
    expect(quietText(12)).toBe("Nothing unlocked for 1 year");
    expect(quietText(26)).toBe("Nothing unlocked for 2 years and 2 months");
    expect(quietText(13)).toBe("Nothing unlocked for 1 year and 1 month");
  });
});

describe("milestones", () => {
  const all = [ach(1, 1, "2026-01-02"), ach(2, 1, "2026-03-05"), ach(3, 2, "2026-01-01"), ach(4, 2, null), ach(5, 3, "2026-01-01"), ach(6, 3, null, { status: "Locked" }), ach(7, 4, "2026-01-01")];
  it("needs every one unlocked with a date, and a list that is loaded", () => {
    expect([...milestones(all, (id) => id === 4)]).toEqual([[1, { date: "2026-03-05", total: 2 }]]);
  });
  it("sits on the block of that day only, even when a filter hides some", () => {
    const done = milestones(all, () => false);
    const entries = timelineEntries(all.slice(0, 2), done, title);
    expect(entries.flatMap((e) => (e.kind === "day" ? e.blocks.map((b) => [e.date, b.allDone]) : []))).toEqual([["2026-03-05", 2], ["2026-01-02", null]]);
  });
});

describe("drawing in steps", () => {
  const list = [...Array.from({ length: 2000 }, (_, i) => ach(i + 1, 1 + (i % 2), `202${i < 1000 ? 6 : 5}-0${1 + (i % 9)}-1${i % 10}`))];
  const entries = timelineEntries(list, none, title);
  it("draws about as many rows as asked, ending on a day", () => {
    const n = drawCount(entries, 60);
    expect(n).toBeLessThan(40);
    expect(entries[n - 1]!.kind).toBe("day");
    expect(drawCount(entries, 1_000_000)).toBe(entries.length);
  });
  it("knows how far to draw to reach a year", () => {
    const n = drawCount(entries, rowsToYear(entries, "2025"));
    expect(entries.slice(0, n).some((e) => e.kind === "day" && e.date.startsWith("2025"))).toBe(true);
  });
});
