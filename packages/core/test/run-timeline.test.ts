import { describe, expect, it } from "vitest";
import { buildRunTimeline } from "../src/index.ts";

const base = { achievements: [], startedOn: null, endedOn: null, status: "playing" as const, today: "2026-03-10" };

describe("buildRunTimeline", () => {
  it("has a day for every date, minutes summed, and unlocks on their day", () => {
    const t = buildRunTimeline({
      ...base,
      startedOn: "2026-03-01",
      sessions: [{ playedOn: "2026-03-01", minutes: 30 }, { playedOn: "2026-03-01", minutes: 20 }, { playedOn: "2026-03-04", minutes: 90 }],
      achievements: [{ name: "First", unlockedOn: "2026-03-04" }, { name: "Other run", unlockedOn: "2026-02-01" }, { name: "Locked", unlockedOn: null }],
    })!;
    expect([t.from, t.to, t.days.length, t.maxMin]).toEqual(["2026-03-01", "2026-03-10", 10, 90]);
    expect(t.days[0]).toMatchObject({ minutes: 50 });
    expect(t.days[0]!.sessions).toHaveLength(2);
    expect(t.days[3]!.unlocks.map((u) => u.name)).toEqual(["First"]);
    expect(t.days[1]!.minutes).toBe(0);
    expect(t.marks).toEqual([{ date: "2026-03-01", kind: "start", label: "Started" }]);
  });

  it("marks shelve and resume around a long quiet stretch, and the end of a finished run", () => {
    const t = buildRunTimeline({
      ...base,
      status: "completed",
      startedOn: "2026-01-01",
      endedOn: "2026-03-05",
      sessions: [{ playedOn: "2026-01-02", minutes: 60 }, { playedOn: "2026-01-10", minutes: 60 }, { playedOn: "2026-03-01", minutes: 60 }, { playedOn: "2026-03-05", minutes: 30 }],
    })!;
    expect(t.to).toBe("2026-03-05");
    expect(t.marks.map((m) => `${m.kind}@${m.date}`)).toEqual(["start@2026-01-01", "shelve@2026-01-10", "resume@2026-03-01", "end@2026-03-05"]);
  });

  it("uses recorded shelve and resume events, and only guesses where none is recorded (drawn approx)", () => {
    const sessions = [{ playedOn: "2026-01-02", minutes: 60 }, { playedOn: "2026-01-10", minutes: 60 }, { playedOn: "2026-03-01", minutes: 60 }, { playedOn: "2026-05-01", minutes: 30 }];
    const t = buildRunTimeline({
      ...base,
      today: "2026-06-01",
      startedOn: "2026-01-01",
      sessions,
      events: [{ date: "2026-01-12", kind: "shelve" }, { date: "2026-02-20", kind: "resume" }, { date: "2025-12-01", kind: "shelve" }],
    })!;
    expect(t.marks.map((m) => `${m.kind}@${m.date}${m.approx ? "~" : ""}`)).toEqual(["start@2026-01-01", "shelve@2026-01-12", "resume@2026-02-20", "shelve@2026-03-01~", "resume@2026-05-01~"]);
    // No events at all: both gaps are guesses.
    const g = buildRunTimeline({ ...base, today: "2026-06-01", startedOn: "2026-01-01", sessions })!;
    expect(g.marks.filter((m) => m.approx)).toHaveLength(4);
  });

  it("does not repeat the end mark when a shelve was recorded on the same day", () => {
    const t = buildRunTimeline({ ...base, status: "shelved", startedOn: "2026-03-01", endedOn: "2026-03-05", sessions: [{ playedOn: "2026-03-02", minutes: 30 }], events: [{ date: "2026-03-05", kind: "shelve" }] })!;
    expect(t.marks.map((m) => m.kind)).toEqual(["start", "shelve"]);
  });

  it("puts notes and area entries on their day and leaves off those outside the span", () => {
    const t = buildRunTimeline({
      ...base,
      status: "completed",
      startedOn: "2026-03-01",
      endedOn: "2026-03-05",
      sessions: [{ playedOn: "2026-03-02", minutes: 30 }],
      notes: [
        { id: 1, notedOn: "2026-02-28", kind: "note", text: "before" },
        { id: 2, notedOn: "2026-03-02", kind: "area", text: "Caves" },
        { id: 3, notedOn: "2026-03-02", kind: "note", text: "found the key" },
        { id: 4, notedOn: "2026-03-09", kind: "note", text: "after" },
      ],
    })!;
    expect([t.from, t.to]).toEqual(["2026-03-01", "2026-03-05"]);
    expect(t.days.map((d) => d.notes.map((n) => n.id))).toEqual([[], [2, 3], [], [], []]);
  });

  it("is not made by a note alone", () => {
    expect(buildRunTimeline({ ...base, sessions: [], notes: [{ notedOn: "2026-03-02", kind: "note", text: "x" }] })).toBeNull();
  });

  it("ignores empty and future sessions, and returns null with nothing to draw", () => {
    expect(buildRunTimeline({ ...base, sessions: [{ playedOn: "2026-03-02", minutes: 0 }, { playedOn: "2026-04-01", minutes: 50 }] })).toBeNull();
    const t = buildRunTimeline({ ...base, startedOn: "2026-03-09", sessions: [] })!;
    expect(t.days).toHaveLength(2);
    expect(t.maxMin).toBe(0);
  });
});
