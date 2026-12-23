import type { Wrapped, WrappedCompletion } from "@gt/core";
import { describe, expect, it } from "vitest";
import { DEFAULT_SHOW, gameContent, hoursText, loadPrefs, posterFacts, savePrefs, summaryContent, SWITCHES, wallContent, wallPick, yearGames, type GameInfo, type Show } from "./facts.ts";

const info: GameInfo = {
  title: "Zz game",
  score: 9,
  completedOn: "2026-03-14",
  startedOn: "2026-01-02",
  playedMin: 41 * 60 + 10,
  platform: "Steam Deck",
  achievements: { unlocked: 38, total: 49 },
  review: "A secret thought.",
};
const all: Show = { score: true, hours: true, date: true, platform: true, ach: true, exact: true, review: true, goal: true, app: true };

describe("game card", () => {
  it("shows score, hours and month by default and nothing else", () => {
    expect(gameContent(info, DEFAULT_SHOW, "finished")).toEqual({
      title: "Zz game",
      score: "9",
      hours: "41h",
      finished: "Finished March 2026",
      started: null,
      dates: "March 2026",
      platform: null,
      achievements: null,
      review: null,
      credit: false,
    });
  });

  it("adds the rest only when asked, with exact dates", () => {
    const c = gameContent(info, all, "finished");
    expect(c).toMatchObject({ finished: "Finished 14 March 2026", started: "Started 2 January", dates: "2 January to 14 March 2026", platform: "Steam Deck", achievements: "38 of 49 achievements", review: "A secret thought.", credit: true });
  });

  it("never gives a card a switch it doesn't use", () => {
    expect(gameContent(info, all, "poster")).toMatchObject({ review: null, achievements: null, started: null, finished: "Finished March 2026" });
    expect(gameContent(info, all, "ticket")).toMatchObject({ review: null, achievements: null });
    expect(SWITCHES.finished).toContain("review");
  });

  it("leaves missing facts out", () => {
    const bare: GameInfo = { ...info, score: null, playedMin: null, platform: null, achievements: null, review: null, startedOn: null };
    const c = gameContent(bare, all, "finished");
    expect(c).toMatchObject({ score: null, hours: null, platform: null, achievements: null, review: null, started: null });
    expect(posterFacts(c)).toEqual(["Finished 14 March 2026"]);
  });

  it("writes hours plainly", () => {
    expect(hoursText(0)).toBeNull();
    expect(hoursText(45)).toBe("45m");
    expect(hoursText(1500 * 60)).toBe("1,500h");
  });
});

describe("remembered choices", () => {
  const store = () => {
    const m = new Map<string, string>();
    return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };

  it("keeps card, size and switches, but the review and exact dates always start off", () => {
    const s = store();
    savePrefs({ size: "story", game: "poster", year: "summary", show: all }, s);
    expect(s.m.get("gt-share")).not.toContain("review");
    const back = loadPrefs(s);
    expect(back).toMatchObject({ size: "story", game: "poster", year: "summary" });
    expect(back.show).toMatchObject({ platform: true, app: true, review: false, exact: false });
  });

  it("starts with the defaults when the stored value is broken or storage is blocked", () => {
    const s = store();
    s.setItem("gt-share", "{nonsense");
    expect(loadPrefs(s).show).toEqual(DEFAULT_SHOW);
    expect(loadPrefs({ getItem: () => { throw new Error("blocked"); }, setItem: () => {} }).size).toBe("post");
  });
});

const done = (gameId: number, completedOn: string, score: number | null = null, playedMin: number | null = 60): WrappedCompletion => ({
  gameId,
  title: `Zz ${gameId}`,
  completedOn,
  score,
  playedMin,
  hundredPercent: false,
  platform: null,
});

describe("year wall", () => {
  it("has each game once, with the latest score and all its hours", () => {
    const games = yearGames([done(1, "2026-05-01", null, 30), done(1, "2026-01-01", 7, 60), done(2, "2026-02-01")]);
    expect(games).toEqual([
      { gameId: 1, title: "Zz 1", score: 7, playedMin: 90 },
      { gameId: 2, title: "Zz 2", score: null, playedMin: 60 },
    ]);
  });

  it("keeps the best 59 and counts the rest, leaving out what you untick", () => {
    const games = yearGames(Array.from({ length: 75 }, (_, i) => done(i + 1, `2026-01-${String((i % 28) + 1).padStart(2, "0")}`, i < 10 ? 10 : 5)));
    const pick = wallPick(games, new Set([75]));
    expect(pick.shown).toHaveLength(59);
    expect(pick.more).toBe(15);
    expect(pick.count).toBe(74);
    expect(pick.shown.filter((g) => g.score === 10)).toHaveLength(10);
    expect(wallPick(games.slice(0, 60), new Set()).more).toBe(0);
  });

  it("words one game as one game", () => {
    expect(wallContent(2026, { count: 1, playedMin: 60 }, DEFAULT_SHOW)).toMatchObject({ count: "1 game finished", hours: "1 hour played" });
    expect(wallContent(2026, { count: 24, playedMin: 0 }, DEFAULT_SHOW)).toMatchObject({ count: "24 games finished", hours: null });
  });
});

describe("year summary", () => {
  const year = (over: Partial<Wrapped>): Wrapped =>
    ({
      year: 2026,
      completions: [done(1, "2026-01-01", null, null), done(2, "2026-02-01", null, 90)],
      completedCount: 2,
      completedPlayedMin: 90,
      avgScore: null,
      favourite: null,
      achievements: { unlocked: 0, rarest: null },
      goal: { goal: 0, done: 2, reached: false },
      ...over,
    }) as unknown as Wrapped;

  it("copes with a year with no scores: no average, and the longest game leads", () => {
    const c = summaryContent(year({}), all);
    expect(c.favourite).toEqual({ label: "Most played", title: "Zz 2", score: null });
    expect(c.stats.map((s) => s.label)).toEqual(["games finished", "hours played"]);
    expect(c.goal).toBeNull();
  });

  it("shows the favourite, average, goal and achievements when there are any", () => {
    const c = summaryContent(year({ favourite: done(1, "2026-01-01", 10), avgScore: 8, achievements: { unlocked: 1, rarest: null }, goal: { goal: 2, done: 2, reached: true } as Wrapped["goal"] }), all);
    expect(c.favourite).toEqual({ label: "Favourite", title: "Zz 1", score: "10 out of 10" });
    expect(c.stats.map((s) => `${s.value} ${s.label}`)).toContain("8.0 average score");
    expect(c.stats.map((s) => `${s.value} ${s.label}`)).toContain("1 achievement");
    expect(c.goal).toBe("Goal of 2 reached");
  });
});
