import { describe, expect, it } from "vitest";
import {
  computeDashboard,
  DEFAULT_SETTINGS,
  type Achievement,
  type Completion,
  type Game,
  type Playthrough,
  type Settings,
  type TrackerData,
} from "../src/index.ts";

const S: Settings = DEFAULT_SETTINGS;
const TODAY = "2026-12-12"; // day 346 of 365

function game(over: Partial<Game> & Pick<Game, "id" | "title">): Game {
  return {
    releaseYear: null,
    type: "Game",
    platform: null,
    genre: null,
    steamAppId: null,
    artStatus: null,
    artVersion: 0,
    artKinds: [],
    tags: [],
    trackAchievements: null,
    igdbId: null,
    detailsSkip: [],
    releaseDate: null,
    detailsCheckedAt: null,
    steamPlaytimeMin: null,
    steamLastPlayedOn: null,
    steamPlaytimeSyncedAt: null,
    priceTargetMinor: null,
    protondbTier: null,
    deckStatus: null,
    compatCheckedAt: null,
    ongoing: false,
    ongoingHint: null,
    ongoingReviewed: false,
    earlyAccess: null,
    releaseNote: null,
    genres: null, developers: null, series: null, criticScore: null, criticSource: null, paidMinor: null, paidCurrency: null,
    achievementsSyncedAt: null,
    owned: true,
    playedBefore: false,
    priority: null,
    hltbMainMin: null,
    hltbExtraMin: null,
    hltb100Min: null,
    addedOn: null,
    notes: null,
    backloggdUrl: null,
    hltbUrl: null,
    status: "backlog",
    origin: "backlog",
    ...over,
  };
}

function pt(over: Partial<Playthrough> & Pick<Playthrough, "id" | "gameId">): Playthrough {
  return {
    active: true,
    target: "Main",
    startedOn: null,
    onHold: false,
    clockStartMin: 0,
    playedMin: 0,
    currentArea: null,
    lastPlayedOn: null,
    notes: null,
    hltbMainMin: null,
    hltbExtraMin: null,
    hltb100Min: null,
    name: null,
    result: null,
    endedOn: null,
    review: null,
    ...over,
  };
}

function comp(over: Partial<Completion> & Pick<Completion, "id" | "gameId" | "completedOn">): Completion {
  return {
    playthroughId: null,
    startedOn: null,
    playedMin: null,
    score: null,
    hundredPercent: null,
    recommend: null,
    notes: null,
    hltbMainMin: null,
    ...over,
  };
}

function ach(over: Partial<Achievement> & Pick<Achievement, "id" | "gameId">): Achievement {
  return {
    name: "A",
    description: null,
    type: "Base",
    status: "Locked",
    unlockedOn: null,
    rarityPct: null,
    notes: null,
    steamApiName: null,
    target: false,
    targetedAt: null,
    ...over,
  };
}

/** Recursively collect paths of numbers that are NaN or ±Infinity. */
function badNumbers(value: unknown, path = "$"): string[] {
  if (typeof value === "number") return Number.isFinite(value) ? [] : [path];
  if (Array.isArray(value)) return value.flatMap((v, i) => badNumbers(v, `${path}[${i}]`));
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => badNumbers(v, `${path}.${k}`));
  }
  return [];
}

const data: TrackerData = {
  games: [
    game({ id: 1, title: "Alpha", priority: "High", hltbMainMin: 300, hltb100Min: 600, releaseYear: 1985, playedBefore: true }),
    game({ id: 2, title: "Beta" }),
    game({ id: 3, title: "Gamma", owned: false, priority: "Medium", hltbMainMin: 3600, hltb100Min: 7200, releaseYear: 1975 }),
    game({ id: 4, title: "Delta", priority: "Low", hltbMainMin: 1200, releaseYear: 2015 }),
    game({ id: 5, title: "Play1", status: "playing", hltbMainMin: 600 }),
    game({ id: 6, title: "Play2", status: "playing" }),
    game({ id: 7, title: "Done1", status: "completed", platform: "Linux", hltbMainMin: 600 }),
    game({ id: 8, title: "Done2", status: "completed", origin: "direct" }),
    game({ id: 9, title: "Done3", status: "completed", origin: "direct", platform: "PS2" }),
  ],
  playthroughs: [
    pt({ id: 1, gameId: 5, startedOn: "2026-12-01", playedMin: 120, lastPlayedOn: "2026-12-10" }),
    pt({ id: 2, gameId: 6, startedOn: "2026-11-01", playedMin: 60 }),
    pt({ id: 3, gameId: 5, active: false, playedMin: 5000 }), // closed history: ignored
    pt({ id: 4, gameId: 1, playedMin: 5000 }), // active but game is in the backlog: ignored
    pt({ id: 5, gameId: 99, playedMin: 5000 }), // unknown game: ignored
  ],
  completions: [
    comp({ id: 1, gameId: 7, completedOn: "2026-12-05", playedMin: 600, score: 10, hundredPercent: true }),
    comp({ id: 2, gameId: 8, completedOn: "2026-03-10", score: 7 }),
    comp({ id: 3, gameId: 9, completedOn: "2025-06-01", playedMin: 300 }),
    comp({ id: 4, gameId: 7, completedOn: "2026-12-05", playedMin: 120, score: 9 }),
    comp({ id: 5, gameId: 99, completedOn: "2026-12-11", playedMin: 1000, score: 1 }), // unknown game
  ],
  achievements: [
    ach({ id: 1, gameId: 7, status: "Unlocked" }),
    ach({ id: 2, gameId: 7 }),
    ach({ id: 3, gameId: 99, status: "Unlocked" }),
  ],
};

describe("computeDashboard (handcrafted)", () => {
  const d = computeDashboard(data, S, TODAY);

  it("has no NaN or Infinity anywhere", () => {
    expect(badNumbers(d)).toEqual([]);
    expect(JSON.stringify(d)).not.toMatch(/NaN|Infinity/);
  });

  it("stats year follows today unless set", () => {
    expect(d.statsYear).toBe(2026);
  });

  it("tiles", () => {
    const t = d.tiles;
    expect(t.backlog).toEqual({ value: 4, owned: 3, wishlist: 1 });
    expect(t.nowPlaying).toEqual({ value: 2, hoursLeftMin: 480 });
    expect(t.completedAllTime).toEqual({ value: 3, hundredPercent: 1, fromBacklog: 1, completions: 4, uniqueGames: 3 });
    expect(t.doneInStatsYear).toEqual({ value: 3, goal: 40, pct: 0.075 });
    expect(t.avgScore.value).toBeCloseTo(26 / 3);
    expect(t.avgScore).toMatchObject({ rated: 3, nineOrMore: 2 });
    expect(t.hoursLogged).toEqual({ value: 1020 + 180, avgPerFinishedMin: 340 });
    expect(t.backlogMainMin).toEqual({ value: 5100, hltb100Min: 7800 });
    expect(t.timeToClearYears.value).toBeCloseTo(85 / 10 / 52);
    expect(t.timeToClearYears.hoursPerWeek).toBe(10);
    expect(t.avgBacklogMainMin.value).toBe(1700);
    // Owned only: the wishlist game (Gamma, 3600 main, 7200 for 100%) drops out of the length and time to clear.
    expect(t.ownedBacklog).toMatchObject({ value: 3, mainMin: 1500, hltb100Min: 600 });
    expect(t.ownedBacklog.timeToClearYears).toBeCloseTo(25 / 10 / 52);
    expect(t.quickWins).toEqual({ value: 1, underHours: 10 });
    expect(t.daysSinceLastFinish).toEqual({ value: 7, gameId: 7, title: "Done1" });
    expect(t.onPaceFor.value).toBeCloseTo((3 / 346) * 365);
    expect(t.onPaceFor.gamesPerMonth).toBeCloseTo(3 / ((346 / 365) * 12));
    // round(40 × 346 / 365) = 38 expected by today, so 35 behind
    expect(d.goal).toEqual({ done: 3, goal: 40, pct: 0.075, expectedByToday: 38, behind: 35 });
  });

  it("now playing: active playthroughs of playing games, last played first", () => {
    expect(d.nowPlaying.map((r) => r.playthroughId)).toEqual([1, 2]);
    expect(d.nowPlaying[0]).toMatchObject({ hoursLeftMin: 480, progress: 0.2, daysActive: 11 });
  });

  it("up next", () => {
    expect(d.upNext).toEqual([
      expect.objectContaining({ gameId: 1, score: 40, rank: 1, bucket: "Short (under 10h)", weeksToFinish: 0.5 }),
      expect.objectContaining({ gameId: 4, score: 16, rank: 2, bucket: "Medium (10 to 25h)", weeksToFinish: 2 }),
      expect.objectContaining({ gameId: 2, score: 15, rank: 3, bucket: null, weeksToFinish: null }),
    ]);
  });

  it("up next is the one Next order with its reason, and keeps the pick score and rank", () => {
    const two: TrackerData = {
      games: [
        game({ id: 1, title: "Aaa", priority: "High", hltbMainMin: 300, addedOn: TODAY }),
        game({ id: 2, title: "Bbb", priority: "High", hltbMainMin: 300, addedOn: "2024-01-01" }),
        game({ id: 3, title: "Ccc", priority: "High", hltbMainMin: 300, ongoing: true }),
      ],
      playthroughs: [],
      completions: [],
      achievements: [],
    };
    // Pick ties and goes by title; Next puts the one that has waited first. Ongoing games are in neither.
    expect(computeDashboard(two, S, TODAY).upNext.map((u) => [u.title, u.place, u.rank, u.priority, u.reason])).toEqual([
      ["Bbb", 1, 1, "High", "High priority, short, waiting 2 years"],
      ["Aaa", 2, 1, "High", "High priority, short"],
    ]);
  });

  it("recent completions: date desc, ties → higher id first, unknown games dropped", () => {
    expect(d.recentCompletions.map((c) => c.completionId)).toEqual([4, 1, 2, 3]);
    expect(d.recentCompletions[0]).toEqual({
      completionId: 4,
      gameId: 7,
      title: "Done1",
      platform: "Linux",
      completedOn: "2026-12-05",
      score: 9,
      stars: 5,
      playedMin: 120,
    });
  });

  it("caps up next at 8 and recent completions at 10", () => {
    const many: TrackerData = {
      games: Array.from({ length: 12 }, (_, i) => game({ id: i + 1, title: `G${i}`, status: i < 6 ? "backlog" : "completed" })),
      playthroughs: [],
      completions: Array.from({ length: 12 }, (_, i) => comp({ id: i + 1, gameId: 7, completedOn: "2026-01-01" })),
      achievements: [],
    };
    const r = computeDashboard(many, S, TODAY);
    expect(r.upNext).toHaveLength(6);
    expect(r.recentCompletions).toHaveLength(10);
    const more = { ...many, games: many.games.map((g) => ({ ...g, status: "backlog" as const })) };
    expect(computeDashboard(more, S, TODAY).upNext).toHaveLength(8);
  });

  it("quick facts", () => {
    expect(d.quickFacts).toEqual({
      longestUnplayed: { gameId: 3, title: "Gamma", minutes: 3600 },
      shortestUnplayed: { gameId: 1, title: "Alpha", minutes: 300 },
      oldestUnplayed: { gameId: 3, title: "Gamma", releaseYear: 1975 },
      newestUnplayed: { gameId: 4, title: "Delta", releaseYear: 2015 },
      mostRecentPerfect: { completionId: 1, gameId: 7, title: "Done1", completedOn: "2026-12-05" },
      replaysWaiting: 1,
      wishlistCount: 1,
      avgPaceVsHltb: 0.6,
      achievements: { unlocked: 1, total: 2, pct: 0.5 },
      completionsThisMonth: 2,
    });
  });

  it("quick-fact ties break by title", () => {
    const tie: TrackerData = {
      games: [
        game({ id: 1, title: "Zed", hltbMainMin: 100, releaseYear: 2000 }),
        game({ id: 2, title: "Abe", hltbMainMin: 100, releaseYear: 2000 }),
      ],
      playthroughs: [],
      completions: [],
      achievements: [],
    };
    const q = computeDashboard(tie, S, TODAY).quickFacts;
    expect(q.longestUnplayed?.title).toBe("Abe");
    expect(q.shortestUnplayed?.title).toBe("Abe");
    expect(q.oldestUnplayed?.title).toBe("Abe");
    expect(q.newestUnplayed?.title).toBe("Abe");
  });

  it("completions by month (stats year only)", () => {
    const { months, total, year } = d.completionsByMonth;
    expect(year).toBe(2026);
    expect(months).toHaveLength(12);
    expect(months[2]).toEqual({ month: 3, games: 1, minutes: 0, avgScore: 7 });
    expect(months[11]).toEqual({ month: 12, games: 2, minutes: 720, avgScore: 9.5 });
    expect(months[0]).toEqual({ month: 1, games: 0, minutes: 0, avgScore: null });
    expect(total.games).toBe(3);
    expect(total.minutes).toBe(720);
    expect(total.avgScore).toBeCloseTo(26 / 3);
  });

  it("backlog breakdowns", () => {
    const { byLength, byPriority, byEra } = d.backlogBreakdowns;
    expect(byLength).toEqual([
      { label: "Short (under 10h)", games: 1, minutes: 300, share: 0.25 },
      { label: "Medium (10 to 25h)", games: 1, minutes: 1200, share: 0.25 },
      { label: "Long (25 to 50h)", games: 0, minutes: 0, share: 0 },
      { label: "Epic (50h+)", games: 1, minutes: 3600, share: 0.25 },
      { label: "Unknown length", games: 1, minutes: 0, share: 0.25 },
    ]);
    expect(byPriority.map((r) => [r.label, r.games, r.minutes])).toEqual([
      ["High", 1, 300],
      ["Medium", 1, 3600],
      ["Low", 1, 1200],
      ["Unset", 1, 0],
    ]);
    expect(byEra.map((r) => [r.label, r.games])).toEqual([
      ["Earlier", 1],
      ["1980s", 1],
      ["1990s", 0],
      ["2000s", 0],
      ["2010s", 1],
      ["2020s", 0],
      ["Unknown", 1],
    ]);
  });

  it("omits Unknown length / Earlier / Unknown era rows when empty", () => {
    const clean: TrackerData = {
      games: [game({ id: 1, title: "X", hltbMainMin: 60, releaseYear: 2031 })],
      playthroughs: [],
      completions: [],
      achievements: [],
    };
    const b = computeDashboard(clean, S, TODAY).backlogBreakdowns;
    expect(b.byLength.map((r) => r.label)).not.toContain("Unknown length");
    expect(b.byEra.map((r) => r.label)).toEqual(["1980s", "1990s", "2000s", "2010s", "2020s"]);
    expect(b.byEra.at(-1)).toMatchObject({ games: 1, share: 1 }); // last era is open-ended
  });

  it("score distribution 10 → 1", () => {
    expect(d.scoreDistribution.map((r) => r.score)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(d.scoreDistribution[0]).toEqual({ score: 10, count: 1, share: 1 / 3 });
    expect(d.scoreDistribution[3]).toEqual({ score: 7, count: 1, share: 1 / 3 });
    expect(d.scoreDistribution[9]).toEqual({ score: 1, count: 0, share: 0 });
  });

  it("completed by platform", () => {
    expect(d.completedByPlatform).toEqual({
      rows: [
        { platform: "Linux", games: 2, minutes: 720, avgScore: 9.5 },
        { platform: "PS2", games: 1, minutes: 300, avgScore: null },
      ],
      noPlatformCount: 1,
    });
  });

  it("past stats year: on pace = actual count", () => {
    const p = computeDashboard(data, { ...S, statsYear: 2025 }, TODAY);
    expect(p.tiles.doneInStatsYear.value).toBe(1);
    expect(p.tiles.onPaceFor).toEqual({ value: 1, gamesPerMonth: 1 / 12 });
    expect(p.goal).toMatchObject({ expectedByToday: 40, behind: 39 });
    expect(p.completionsByMonth.months[5]).toEqual({ month: 6, games: 1, minutes: 300, avgScore: null });
    // this month's count ignores the stats year
    expect(p.quickFacts.completionsThisMonth).toBe(2);
  });

  it("future stats year: on pace = 0", () => {
    const f = computeDashboard(data, { ...S, statsYear: 2027 }, TODAY);
    expect(f.tiles.doneInStatsYear.value).toBe(0);
    expect(f.tiles.onPaceFor).toEqual({ value: 0, gamesPerMonth: 0 });
    expect(f.goal).toMatchObject({ expectedByToday: null, behind: 0 });
  });

  it("on 1 January in a leap year", () => {
    const j = computeDashboard(
      { ...data, completions: [comp({ id: 1, gameId: 7, completedOn: "2028-01-01" })] },
      S,
      "2028-01-01",
    );
    expect(j.tiles.onPaceFor.value).toBe(366);
    expect(j.tiles.onPaceFor.gamesPerMonth).toBeCloseTo(1 / ((1 / 366) * 12));
  });

  it("empty data: nulls and zeros, never NaN", () => {
    const e = computeDashboard({ games: [], playthroughs: [], completions: [], achievements: [] }, S, TODAY);
    expect(badNumbers(e)).toEqual([]);
    expect(e.tiles.avgScore.value).toBeNull();
    expect(e.tiles.hoursLogged).toEqual({ value: 0, avgPerFinishedMin: null });
    expect(e.tiles.avgBacklogMainMin.value).toBeNull();
    expect(e.tiles.daysSinceLastFinish.value).toBeNull();
    expect(e.tiles.timeToClearYears.value).toBe(0);
    expect(e.quickFacts.longestUnplayed).toBeNull();
    expect(e.quickFacts.avgPaceVsHltb).toBeNull();
    expect(e.quickFacts.achievements.pct).toBeNull();
    expect(e.backlogBreakdowns.byLength.every((r) => r.share === null)).toBe(true);
    expect(e.scoreDistribution.every((r) => r.share === null)).toBe(true);
    expect(e.completionsByMonth.total).toEqual({ games: 0, minutes: 0, avgScore: null });
  });

  it("games with no HLTB data never produce NaN", () => {
    const blank: TrackerData = {
      games: [
        game({ id: 1, title: "B" }),
        game({ id: 2, title: "P", status: "playing" }),
        game({ id: 3, title: "C", status: "completed" }),
      ],
      playthroughs: [pt({ id: 1, gameId: 2, startedOn: TODAY })],
      completions: [comp({ id: 1, gameId: 3, completedOn: TODAY, playedMin: 0 })],
      achievements: [],
    };
    const r = computeDashboard(blank, { ...S, yearlyGoal: 0, hoursPerWeek: 0 }, TODAY);
    expect(badNumbers(r)).toEqual([]);
    expect(r.goal.pct).toBeNull();
    expect(r.tiles.timeToClearYears.value).toBeNull();
  });
});
