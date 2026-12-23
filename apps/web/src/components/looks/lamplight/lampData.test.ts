import { describe, expect, it } from "vitest";
import { doneSentence, elapsed, eveningsText, heroFacts, usualEvening, verdict, zones } from "./lampData.ts";

const day = (d: number, minutes: number) => ({ playedOn: `2026-12-${String(d).padStart(2, "0")}`, minutes });
const base = { area: null, ago: "today", playedMin: 600, targetMin: 900, target: "Main" as const, ongoing: false, evening: null, unlocked: 0, achievements: 0 };

describe("an evening", () => {
  it("is the median of the minutes per day, to 5 minutes", () => {
    expect(usualEvening([day(1, 30), day(1, 30), day(2, 62), day(3, 71), day(4, 90), day(5, 300)])).toBe(70);
  });
  it("is unknown with fewer than 5 days of play", () => {
    expect(usualEvening([day(1, 60), day(2, 60), day(3, 60), day(4, 60), day(4, 60), day(5, 0)])).toBeNull();
    expect(eveningsText(600, null)).toBeNull();
  });
  it("counts at least one", () => {
    expect(eveningsText(10, 70)).toBe("about 1 evening");
    expect(eveningsText(630, 70)).toBe("about 9 evenings");
  });
});

describe("the hero's sentence", () => {
  it("says where, how far and the achievements", () => {
    expect(heroFacts({ ...base, area: "Greymoor.", evening: 60, unlocked: 8, achievements: 12 })).toBe("In Greymoor, last played today. 5h 00m to the end of the main story, about 5 evenings. 8 of 12 achievements.");
  });
  it("leaves out what it does not know", () => {
    expect(heroFacts({ ...base, ago: null, targetMin: null })).toBe("Not played yet.");
    expect(heroFacts({ ...base, ongoing: true })).toBe("Last played today.");
    expect(heroFacts({ ...base, playedMin: 1000 })).toBe("Last played today. You're past the main story length.");
  });
});

describe("with progress towards game length off", () => {
  it("says how long the game is, never how far in you are", () => {
    const said = heroFacts({ ...base, targetMin: null, length: "About 15h 00m to beat", evening: 60, unlocked: 1, achievements: 4 });
    expect(said).toBe("Last played today. About 15h 00m to beat. 1 of 4 achievements.");
    expect(said).not.toMatch(/left|to the end|past|%/);
  });
  it("uses the goal and the game last played", () => {
    const recent = { id: 2, title: "Outer Wilds" };
    expect(verdict({ done: 13, goal: 14, year: 2026, near: null, recent })).toEqual({ before: "One more finished game makes your 14 for 2026, and you last played ", game: recent, after: "." });
    expect(verdict({ done: 14, goal: 14, year: 2026, near: null, recent }).before).toBe("You've finished 14 games in 2026, so your goal of 14 is done. You last played ");
  });
});

describe("the verdict", () => {
  const near = { id: 3, title: "Nightreign", left: 210 };
  it("names the closest game", () => {
    expect(verdict({ done: 13, goal: 14, year: 2026, near })).toEqual({ before: "One more finished game makes your 14 for 2026, and ", game: { id: 3, title: "Nightreign" }, after: " is only 3h 30m from the end." });
    expect(verdict({ done: 10, goal: 14, year: 2026, near: { ...near, left: 1200 } }).after).toBe(" is the closest, with 20h 00m to go.");
  });
  it("copes with no game and a reached goal", () => {
    expect(verdict({ done: 12, goal: 14, year: 2026, near: null })).toEqual({ before: "2 more finished games make your 14 for 2026.", after: "" });
    expect(verdict({ done: 14, goal: 14, year: 2026, near: null }).before).toBe("You've finished 14 games in 2026, so your goal of 14 is done.");
  });
});

describe("goal zones", () => {
  it("places the value against the pace", () => {
    expect(zones(13, 20, 15, 0.5)).toMatchObject({ state: "behind", at: 65, lo: 72.5, hi: 77.5 });
    expect(zones(15, 20, 15, 0.5).state).toBe("on");
    expect(zones(17, 20, 15, 0.5).state).toBe("ahead");
    expect(zones(21, 20, 15, 0.5)).toMatchObject({ state: "done", at: 100 });
  });
  it("knows how far into the week and month today is", () => {
    expect(elapsed("week", "2026-12-21")).toBeCloseTo(1 / 7);
    expect(elapsed("week", "2026-12-27")).toBe(1);
    expect(elapsed("month", "2026-12-31")).toBe(1);
  });
});

describe("Completed's sentence", () => {
  const g = (title: string, score: number | null, playedMin: number | null) => ({ title, score, playedMin });
  it("counts, averages the scored ones and names the long one", () => {
    expect(doneSentence([g("A", 10, 600), g("B", 7, 5520), g("C", null, null)], 2026)).toBe("3 games finished in 2026, scored 8.5 out of 10 on average. B was the long one at 92h 00m.");
  });
  it("leaves out what it does not know", () => {
    expect(doneSentence([g("A", null, null)], "all")).toBe("1 game finished.");
    expect(doneSentence([], 2025)).toBe("Nothing finished in 2025.");
  });
});
