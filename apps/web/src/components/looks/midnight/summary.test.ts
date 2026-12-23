import { describe, expect, it } from "vitest";
import { summarise, type Summary, type SummaryInput } from "./summary.ts";

const base: SummaryInput = { year: 2026, goal: 40, done: 32, closest: null, playing: 3, backlog: 90, total: 140 };
const text = (s: Summary) => s.before + (s.game?.title ?? "") + s.after;
const say = (over: Partial<SummaryInput>) => text(summarise({ ...base, ...over }));
const hades = { id: 1, title: "Hades II", leftMin: 210 };

describe("Midnight's summary sentence", () => {
  it("says how far the yearly goal is and names the game nearest its end", () => {
    expect(say({ closest: hades })).toBe("8 more finishes make your 40 for 2026, and Hades II is 3h 30m from the end.");
    expect(say({ done: 39 })).toBe("1 more finish makes your 40 for 2026.");
  });
  it("names the game last played when progress is off", () => {
    const recent = { id: 2, title: "Outer Wilds" };
    expect(say({ recent })).toBe("8 more finishes make your 40 for 2026, and you last played Outer Wilds.");
    expect(say({ goal: 0, done: 0, recent })).toBe("You last played Outer Wilds.");
    expect(say({ recent })).not.toMatch(/left|from the end|%/);
  });
  it("says when the goal is reached", () => {
    expect(say({ done: 41 })).toBe("You've reached your goal of 40 games for 2026.");
  });
  it("copes with no goal", () => {
    expect(say({ goal: 0, done: 2 })).toBe("2 games finished in 2026.");
    expect(say({ goal: 0, done: 0, closest: hades })).toBe("Hades II is 3h 30m from the end.");
    expect(say({ goal: 0, done: 0 })).toBe("3 games on the go.");
    expect(say({ goal: 0, done: 0, playing: 0 })).toBe("Nothing on the go, and 90 games waiting in your backlog.");
  });
  it("welcomes an empty app", () => {
    expect(say({ done: 0, playing: 0, backlog: 0, total: 0 })).toBe("Nothing here yet. Add your first game to get started.");
  });
});
