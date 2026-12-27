import { describe, expect, it } from "vitest";
import {
  completedRow,
  computeDashboard,
  computeWrapped,
  DEFAULT_SETTINGS,
  editTags,
  nextOrder,
  normalizeTags,
  pickForTonight,
  playingRow,
  wrappedYears,
  type Completion,
  type Game,
  type Playthrough,
  type TrackerData,
} from "../src/index.ts";

const S = DEFAULT_SETTINGS;
/** "Progress towards game length" switched on. */
const PROGRESS: typeof S = { ...S, playing: { ...S.playing, showProgress: true } };
const TODAY = "2026-12-12";

const game = (over: Partial<Game> & Pick<Game, "id" | "title">): Game => ({
  releaseYear: null, type: "Game", platform: null, genre: null, steamAppId: null, artStatus: null, artVersion: 0, artKinds: [], tags: [], trackAchievements: null, achievementsSyncedAt: null, igdbId: null, detailsSkip: [], releaseDate: null, detailsCheckedAt: null, steamPlaytimeMin: null, steamLastPlayedOn: null, steamPlaytimeSyncedAt: null, priceTargetMinor: null, protondbTier: null, deckStatus: null, compatCheckedAt: null, ongoing: false, ongoingHint: null, ongoingReviewed: false, earlyAccess: null, releaseNote: null, genres: null, developers: null, series: null, criticScore: null, criticSource: null, paidMinor: null, paidCurrency: null,
  owned: true, playedBefore: false, priority: null, hltbMainMin: null, hltbExtraMin: null, hltb100Min: null, addedOn: null, notes: null,
  backloggdUrl: null, hltbUrl: null, status: "backlog", origin: "backlog", ...over,
});
const pt = (over: Partial<Playthrough> & Pick<Playthrough, "id" | "gameId">): Playthrough => ({
  active: true, target: "Main", startedOn: "2026-11-01", onHold: false, clockStartMin: 0, playedMin: 0, currentArea: null, lastPlayedOn: null, notes: null,
  hltbMainMin: null, hltbExtraMin: null, hltb100Min: null, name: null, result: null, endedOn: null, review: null, ...over,
});
const comp = (over: Partial<Completion> & Pick<Completion, "id" | "gameId" | "completedOn">): Completion => ({
  playthroughId: null, startedOn: null, playedMin: null, score: null, hundredPercent: null, recommend: null, notes: null, hltbMainMin: null, ...over,
});

describe("tags", () => {
  it("cleans, de-duplicates in any case and keeps order", () => {
    expect(normalizeTags(["  co-op ", "Comfort", "CO-OP", "", "two  words"])).toEqual(["co-op", "Comfort", "two words"]);
    expect(editTags(["co-op", "comfort"], ["Short", "COMFORT"], ["Co-op"])).toEqual(["comfort", "Short"]);
    expect(() => normalizeTags(["x".repeat(33)])).toThrow(/32 characters/);
    expect(() => normalizeTags(Array.from({ length: 21 }, (_, i) => `t${i}`))).toThrow(/20 tags/);
  });
});

describe("pick for tonight", () => {
  const data: TrackerData = {
    games: [
      game({ id: 1, title: "Almost Done", status: "playing", hltbMainMin: 600 }),
      game({ id: 2, title: "Long Haul", status: "playing", hltbMainMin: 3000 }),
      game({ id: 3, title: "Short Gem", priority: "High", hltbMainMin: 90, tags: ["Comfort"] }),
      game({ id: 4, title: "Epic", priority: "High", hltbMainMin: 4000 }),
      game({ id: 5, title: "Wishlisted", owned: false, priority: "High", hltbMainMin: 60 }),
    ],
    playthroughs: [
      pt({ id: 1, gameId: 1, playedMin: 540, lastPlayedOn: "2026-12-11" }),
      pt({ id: 2, gameId: 2, playedMin: 100, lastPlayedOn: "2026-11-01" }),
    ],
    completions: [],
    achievements: [],
  };

  it("with progress off, never measures a game in progress against its length", () => {
    const picks = pickForTonight(data, S, TODAY, { minutes: 120, mode: "continue" });
    expect(picks.map((p) => p.fitsTonight)).toEqual([false, false]);
    expect(picks[0]!.reasons).toEqual(["Played yesterday", "9h 00m played", "About 10h 00m to beat"]);
    expect(picks[1]!.reasons).toEqual(["Not played for 41 days", "1h 40m played", "About 50h 00m to beat"]);
    expect(picks.flatMap((p) => p.reasons).join(" ")).not.toMatch(/to go|left|%|finish it tonight|reached your target/);
    // The API still carries the number; only the words and the ranking leave it alone.
    expect(picks[0]!.minutesLeft).toBe(60);
  });

  it("puts a game you can finish tonight first and explains why", () => {
    const picks = pickForTonight(data, PROGRESS, TODAY, { minutes: 120 });
    expect(picks.map((p) => p.title)).toEqual(["Almost Done", "Short Gem", "Long Haul"]);
    expect(picks[0]).toMatchObject({ kind: "continue", fitsTonight: true, minutesLeft: 60 });
    expect(picks[0]!.reasons[0]).toBe("You could finish it tonight (1h 00m left)");
    expect(picks[0]!.reasons).toContain("Played yesterday");
    expect(picks[1]!.reasons).toEqual(["Short enough to finish tonight (1h 30m)", "Top of your Next list", "High priority"]);
    expect(picks[2]!.reasons).toContain("Not played for 41 days");
  });

  it("never suggests wishlist games, and filters by mode and tag", () => {
    const all = pickForTonight(data, S, TODAY, { count: 10 });
    expect(all.map((p) => p.title)).not.toContain("Wishlisted");
    expect(pickForTonight(data, S, TODAY, { mode: "new", count: 10 }).every((p) => p.kind === "new")).toBe(true);
    expect(pickForTonight(data, S, TODAY, { mode: "continue", count: 10 }).map((p) => p.title)).toEqual(["Almost Done", "Long Haul"]);
    expect(pickForTonight(data, S, TODAY, { tag: "comfort", count: 10 }).map((p) => p.title)).toEqual(["Short Gem"]);
  });

  it("ranks new games by the one Next order, with their place in the whole list even when a tag narrows it", () => {
    const places = new Map(nextOrder(data.games.filter((g) => g.status === "backlog" && g.owned), S, TODAY).map((e) => [e.gameId, e.place]));
    const said = (o: Parameters<typeof pickForTonight>[3]) =>
      pickForTonight(data, S, TODAY, { mode: "new", count: 10, ...o }).map((p) => [p.gameId, p.reasons.find((r) => r.includes("Next list"))]);
    const words = (id: number) => (places.get(id) === 1 ? "Top of your Next list" : `Number ${places.get(id)} in your Next list`);
    expect(said({})).toEqual([3, 4].map((id) => [id, words(id)]));
    const tagged = { ...data, games: data.games.map((g) => (g.id === 4 ? { ...g, tags: ["Long"] } : g)) };
    expect(pickForTonight(tagged, S, TODAY, { mode: "new", tag: "long" })[0]!.reasons).toContain("Number 2 in your Next list");
  });

  it("is stable for a seed and reshuffles with another", () => {
    const a = pickForTonight(data, S, TODAY, { seed: 7, count: 4 }).map((p) => p.gameId);
    expect(pickForTonight(data, S, TODAY, { seed: 7, count: 4 }).map((p) => p.gameId)).toEqual(a);
    const orders = new Set(Array.from({ length: 30 }, (_, i) => pickForTonight(data, S, TODAY, { seed: i + 1, count: 4 }).map((p) => p.gameId).join()));
    expect(orders.size).toBeGreaterThan(1);
  });
});

describe("wrapped", () => {
  const data: TrackerData = {
    games: [
      game({ id: 1, title: "Hades", status: "completed", platform: "Linux", genre: "Roguelike", addedOn: "2026-01-02" }),
      game({ id: 2, title: "Celeste", status: "completed", platform: "Linux", genre: "Platformer", origin: "direct" }),
      game({ id: 3, title: "Old One", status: "completed", platform: "PS2" }),
      game({ id: 4, title: "Backlogged", addedOn: "2026-05-05" }),
    ],
    playthroughs: [],
    completions: [
      comp({ id: 1, gameId: 1, completedOn: "2026-03-10", score: 9, playedMin: 1500, hundredPercent: true }),
      comp({ id: 2, gameId: 2, completedOn: "2026-03-20", score: 9, playedMin: 800 }),
      comp({ id: 3, gameId: 3, completedOn: "2025-07-01", score: 10 }),
    ],
    achievements: [
      { id: 1, gameId: 1, name: "Rare", description: null, type: "Base", status: "Unlocked", unlockedOn: "2026-03-09", rarityPct: 1.2, notes: null, steamApiName: null, target: false, targetedAt: null },
      { id: 2, gameId: 1, name: "Common", description: null, type: "Base", status: "Unlocked", unlockedOn: "2026-03-01", rarityPct: 50, notes: null, steamApiName: null, target: false, targetedAt: null },
      { id: 3, gameId: 2, name: "Locked", description: null, type: "Base", status: "Locked", unlockedOn: null, rarityPct: 0.1, notes: null, steamApiName: null, target: false, targetedAt: null },
    ],
  };
  const sessions = [
    { gameId: 1, playedOn: "2026-03-07", minutes: 60 }, // Saturday
    { gameId: 1, playedOn: "2026-03-08", minutes: 120 },
    { gameId: 1, playedOn: "2026-03-09", minutes: 30 },
    { gameId: 2, playedOn: "2026-03-09", minutes: 45 },
    { gameId: 2, playedOn: "2026-04-01", minutes: 200 },
    { gameId: 2, playedOn: "2025-12-31", minutes: 999 }, // other year
  ];

  it("summarises the year", () => {
    const w = computeWrapped(data, sessions, S, 2026);
    expect(w.completedCount).toBe(2);
    expect(w.completions.map((c) => c.title)).toEqual(["Hades", "Celeste"]);
    expect(w.goal).toEqual({ goal: 40, done: 2, reached: false });
    expect(w.avgScore).toBe(9);
    expect(w.favourite?.title).toBe("Hades"); // same score, more hours
    expect(w.hundredPercentCount).toBe(1);
    expect(w.sessions).toMatchObject({
      count: 5,
      minutes: 455,
      daysPlayed: 4,
      firstDay: "2026-03-07",
      lastDay: "2026-04-01",
      longestStreak: { days: 3, from: "2026-03-07", to: "2026-03-09" },
      biggestDay: { date: "2026-04-01", minutes: 200 },
    });
    expect(w.sessions.topGames).toEqual([
      { gameId: 2, title: "Celeste", minutes: 245 },
      { gameId: 1, title: "Hades", minutes: 210 },
    ]);
    expect(w.sessions.byWeekday).toEqual([75, 0, 200, 0, 0, 60, 120]);
    expect(w.byMonth[2]).toEqual({ completions: 2, minutes: 255 });
    expect(w.busiestMonth).toBe(2);
    expect(w.platforms).toEqual([{ name: "Linux", count: 2 }]);
    expect(w.achievements).toEqual({ unlocked: 2, rarest: { name: "Rare", gameId: 1, title: "Hades", rarityPct: 1.2 } });
    expect(w.backlog).toEqual({ added: 2, finishedFromBacklog: 1 });
    expect(w.empty).toBe(false);
  });

  it("counts runs, replays and the busiest week", () => {
    const pt = (o: Partial<Playthrough> & Pick<Playthrough, "id" | "gameId">): Playthrough => ({ active: false, target: "Main", startedOn: null, onHold: false, clockStartMin: 0, playedMin: 0, currentArea: null, lastPlayedOn: null, notes: null, hltbMainMin: null, hltbExtraMin: null, hltb100Min: null, name: null, result: null, endedOn: null, review: null, ...o });
    const d2: TrackerData = {
      ...data,
      playthroughs: [
        pt({ id: 1, gameId: 1, startedOn: "2026-02-01", endedOn: "2026-03-10" }),
        pt({ id: 2, gameId: 2, startedOn: "2026-05-01", endedOn: "2026-05-03", result: "dropped" }),
        pt({ id: 3, gameId: 2, startedOn: "2026-06-01", endedOn: "2026-06-02", result: "shelved" }),
      ],
      completions: [...data.completions, comp({ id: 9, gameId: 1, completedOn: "2026-08-01" })],
    };
    const w = computeWrapped(d2, sessions, S, 2026);
    expect(w.runs).toEqual({ replays: 1, longest: { gameId: 1, title: "Hades", days: 38 }, dropped: 1, shelved: 1 });
    expect(w.busiestWeek).toEqual({ from: "2026-03-30", minutes: 200 });
    expect(computeWrapped(data, sessions, S, 2026).runs).toMatchObject({ replays: 0, dropped: 0 });
  });

  it("knows an empty year and lists years with data", () => {
    expect(computeWrapped(data, sessions, S, 2020).empty).toBe(true);
    expect(wrappedYears(data, sessions)).toEqual([2026, 2025]);
  });
});

describe("start dates and on hold", () => {
  const settings = S;
  it("daysToFinish counts both days and is null without a start", () => {
    const g = game({ id: 1, title: "A" });
    expect(completedRow(comp({ id: 1, gameId: 1, completedOn: "2026-12-10", startedOn: "2026-12-01" }), g, settings, "2026-12-12").daysToFinish).toBe(10);
    expect(completedRow(comp({ id: 1, gameId: 1, completedOn: "2026-12-10", startedOn: "2026-12-10" }), g, settings, "2026-12-12").daysToFinish).toBe(1);
    expect(completedRow(comp({ id: 1, gameId: 1, completedOn: "2026-12-10" }), g, settings, "2026-12-12")).toMatchObject({ daysToFinish: null, startedOn: null });
  });
  it("on-hold rows are never stale and are exposed", () => {
    const g = game({ id: 1, title: "A" });
    const old = pt({ id: 1, gameId: 1, startedOn: "2026-01-01" });
    expect(playingRow(old, g, settings, "2026-12-12")).toMatchObject({ stale: true, onHold: false });
    expect(playingRow({ ...old, onHold: true }, g, settings, "2026-12-12")).toMatchObject({ stale: false, onHold: true });
  });
});

describe("on-hold exclusion from totals", () => {
  it("leaves on-hold rows out of the time-left total", () => {
    const games = [game({ id: 1, title: "A", status: "playing", hltbMainMin: 600 }), game({ id: 2, title: "B", status: "playing", hltbMainMin: 300 })];
    const base = { games, completions: [], achievements: [], lookup: [], sessions: [] } as unknown as TrackerData;
    const mk = (hold: boolean): TrackerData => ({ ...base, playthroughs: [pt({ id: 1, gameId: 1 }), pt({ id: 2, gameId: 2, onHold: hold })] });
    expect(computeDashboard(mk(false), S, TODAY).tiles.nowPlaying).toEqual({ value: 2, hoursLeftMin: 900 });
    expect(computeDashboard(mk(true), S, TODAY).tiles.nowPlaying).toEqual({ value: 2, hoursLeftMin: 600 });
  });
});
