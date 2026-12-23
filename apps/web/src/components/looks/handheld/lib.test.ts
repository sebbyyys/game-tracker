import { describe, expect, it } from "vitest";
import { contrast } from "../../../lib/accent.ts";
import { dashSentence, expectedSoFar, flickDelay, flickPath, gameDays, goalWord, goalZones, lastSevenDays, shelfSummary, shortHours, spineWidth, tintFrom, titleTint, wallMonths, wallSummary, type SentenceGame } from "./lib.ts";

const game = (title: string, playedMin: number, targetMin: number | null, extra: Partial<SentenceGame> = {}): SentenceGame => ({ title, playedMin, targetMin, target: "Main", ongoing: false, onHold: false, ...extra });
const base = { done: 13, goal: 14, year: 2026, thisYear: 2026, progress: true };

describe("dashSentence", () => {
  it("names the game closest to done", () => {
    expect(dashSentence({ ...base, games: [game("Far", 60, 600), game("Near", 390, 600)] })).toBe("One more finish makes 14 for 2026, and Near is 3h 30m from done.");
    expect(dashSentence({ ...base, done: 11, games: [game("Near", 390, 600)] })).toBe("3 more finishes make 14 for 2026, and Near is 3h 30m from done.");
  });
  it("says when a game is past its target", () => {
    expect(dashSentence({ ...base, games: [game("Long one", 700, 600, { target: "100%" })] })).toBe("Long one is past its 100% time. Finishing it makes 14 of 14 for 2026.");
  });
  it("leaves out ongoing, paused and untimed games", () => {
    const games = [game("Forever", 0, 60, { ongoing: true }), game("Paused", 0, 60, { onHold: true }), game("Unknown", 30, null)];
    expect(dashSentence({ ...base, games })).toBe("1 more finish will make 14 for 2026.");
  });
  it("names the game last played, and no target, with progress off", () => {
    const off = { ...base, progress: false, recent: "Outer Wilds", games: [game("Near", 390, 600), game("Long one", 700, 600)] };
    expect(dashSentence(off)).toBe("One more finish makes 14 for 2026, and you last played Outer Wilds.");
    expect(dashSentence({ ...off, done: 0 })).toBe("Nothing finished yet towards 14 for 2026, and you last played Outer Wilds.");
    expect(dashSentence({ ...off, recent: null })).toBe("1 more finish will make 14 for 2026.");
    expect(dashSentence({ ...off, done: 15 })).toBe("That is 15 of 14: your 2026 goal is done.");
  });
  it("covers a reached goal and a past year", () => {
    expect(dashSentence({ ...base, done: 15, games: [] })).toBe("That is 15 of 14: your 2026 goal is done.");
    expect(dashSentence({ ...base, year: 2025, games: [] })).toBe("You finished 13 of 14 games in 2025.");
    expect(dashSentence({ ...base, done: 0, games: [] })).toBe("Nothing finished yet towards 14 for 2026.");
    expect(dashSentence({ ...base, done: 0, games: [game("Near", 390, 600)] })).toBe("Nothing finished yet towards 14 for 2026, and Near is 3h 30m from done.");
  });
});

describe("goals", () => {
  it("words the pace", () => {
    expect(goalWord(32, 40, 39, 0.5)).toBe("behind");
    expect(goalWord(39, 40, 39, 0.5)).toBe("on");
    expect(goalWord(39, 45, 30, 0.5)).toBe("ahead");
    expect(goalWord(40, 40, 39, 0.5)).toBe("done");
    expect(goalWord(1, 40, null, 0.5)).toBe("on");
  });
  it("keeps the zones inside the bar", () => {
    const z = goalZones(60, 40, 39, 0.5);
    expect(z.max).toBe(60);
    expect(z.fill).toBe(100);
    expect(z.lo).toBeLessThan(z.hi);
    expect(z.mark).toBeCloseTo(66.67, 1);
  });
  it("shares a week and a month out by day", () => {
    expect(expectedSoFar("week", 7, "2026-12-21")).toBe(1); // a Monday
    expect(expectedSoFar("week", 7, "2026-12-27")).toBe(7);
    expect(expectedSoFar("month", 31, "2026-12-10")).toBe(10);
  });
});

it("totals the last seven days, oldest first", () => {
  const days = lastSevenDays([{ playedOn: "2026-12-22", minutes: 30 }, { playedOn: "2026-12-22", minutes: 15 }, { playedOn: "2026-12-10", minutes: 99 }], "2026-12-22");
  expect(days).toHaveLength(7);
  expect(days[0]!.date).toBe("2026-12-16");
  expect(days.map((d) => d.minutes)).toEqual([0, 0, 0, 0, 0, 0, 45]);
});

describe("flick", () => {
  it("ends on the winner", () => {
    expect(flickPath(100, 40, 4)).toEqual([37, 38, 39, 40]);
    expect(flickPath(3, 0, 5)).toEqual([2, 0, 1, 2, 0]);
    expect(flickPath(1, 0)).toEqual([0]);
    expect(flickPath(0, 0)).toEqual([]);
  });
  it("slows down", () => {
    expect(flickDelay(1, 18)).toBeLessThan(flickDelay(17, 18));
  });
});

describe("tints", () => {
  // The two surfaces text sits on: the dark screen and the spine, each mixed with the tint.
  const mix = (a: string, b: string, p: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * p + parseInt(b.slice(i, i + 2), 16) * (1 - p)).toString(16).padStart(2, "0")).join("")}`;
  it("keeps light text readable on any cover colour", () => {
    for (const cover of ["#ffff00", "#ff0000", "#00ff00", "#00ffff", "#ffffff", "#808080", "#000000", "#ff00ff", "#ffa500"]) {
      const tint = tintFrom(cover);
      expect(contrast("#c3d6d2", mix(tint, "#08191c", 0.24)), cover).toBeGreaterThanOrEqual(4.5);
      expect(contrast("#f5f8f0", mix(tint, "#0a191b", 0.48)), cover).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("keeps grey art grey and gives a title one colour", () => {
    const [r, , b] = [1, 3, 5].map((i) => parseInt(tintFrom("#777777").slice(i, i + 2), 16));
    expect(Math.abs(r! - b!)).toBeLessThan(20);
    expect(titleTint("Celeste")).toBe(titleTint("Celeste"));
    expect(titleTint("Celeste")).not.toBe(titleTint("Hades"));
  });
});

describe("shelf", () => {
  it("makes a longer game a thicker spine, within limits", () => {
    expect(spineWidth(null)).toBe(52);
    expect(spineWidth(60)).toBe(46);
    expect(spineWidth(600)).toBe(60);
    expect(spineWidth(1800)).toBe(100);
    expect(spineWidth(60000)).toBe(132);
    expect([shortHours(45), shortHours(750)]).toEqual(["45m", "13h"]);
  });
  it("sums up the shelf in one sentence", () => {
    expect(shelfSummary({ games: "21 games owned", mainMin: 27210, perWeek: 540 })).toBe("21 games owned, 453h 30m of main story: about a year at 9h a week.");
    expect(shelfSummary({ games: "2 games", mainMin: 600, perWeek: null })).toBe("2 games, 10h 00m of main story.");
    expect(shelfSummary({ games: "1 game", mainMin: 0, perWeek: 540 })).toBe("1 game.");
  });
  it("keeps the priority marks visible on any spine", () => {
    const mix = (a: string, b: string, p: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * p + parseInt(b.slice(i, i + 2), 16) * (1 - p)).toString(16).padStart(2, "0")).join("")}`;
    for (const cover of ["#ffff00", "#ff0000", "#00ff00", "#00ffff", "#ff00ff", "#ffa500", "#808080"]) {
      expect(contrast("#ffb29c", mix(tintFrom(cover), "#0a191b", 0.48)), cover).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("wall", () => {
  it("sums up what is on it", () => {
    expect(wallSummary({ count: 13, year: 2026, total: 32, playedMin: 21840, average: 8.3, full: 2 })).toBe("13 games in 2026, 364h 00m of play, 8.3 average score, 2 at 100%. 32 in total.");
    expect(wallSummary({ count: 1, year: "all", total: 1, playedMin: 0, average: null, full: 0 })).toBe("1 game.");
  });
  it("sorts finished games into their months", () => {
    const done = [{ completedOn: "2026-03-05", title: "A" }, { completedOn: "2025-12-31", title: "B" }, { completedOn: undefined, title: "C" }];
    expect(wallMonths(done, "all").map((y) => y.year)).toEqual([2026, 2025]);
    expect(wallMonths(done, 2026)[0]!.months[2]!.titles).toEqual(["A"]);
  });
  // The dark ink on a tinted cartridge, in both themes.
  it("keeps the words on a cartridge readable", () => {
    const mix = (a: string, b: string, p: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * p + parseInt(b.slice(i, i + 2), 16) * (1 - p)).toString(16).padStart(2, "0")).join("")}`;
    for (const cover of ["#ffff00", "#ff0000", "#00ff00", "#0000ff", "#ff00ff", "#808080"]) {
      const tint = tintFrom(cover);
      expect(contrast("#10282c", mix(tint, "#f4f7f1", 0.34)), cover).toBeGreaterThanOrEqual(4.5);
      expect(contrast("#f0f5ea", mix(tint, "#21464c", 0.34)), cover).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("four weeks of one game", () => {
  it("adds up each day and counts the days played", () => {
    const s = [
      { gameId: 1, playedOn: "2026-12-22", minutes: 30 },
      { gameId: 1, playedOn: "2026-12-22", minutes: 15 },
      { gameId: 1, playedOn: "2026-11-25", minutes: 60 },
      { gameId: 1, playedOn: "2026-11-24", minutes: 60 },
      { gameId: 2, playedOn: "2026-12-20", minutes: 99 },
    ];
    const r = gameDays(s, 1, "2026-12-22");
    expect(r.days).toHaveLength(28);
    expect(r.days[0]).toEqual({ date: "2026-11-25", minutes: 60 });
    expect(r.days[27]).toEqual({ date: "2026-12-22", minutes: 45 });
    expect(r.played).toBe(2);
  });
});
