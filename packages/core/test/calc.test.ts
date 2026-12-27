import { describe, expect, it } from "vitest";
import {
  achievementsLabel,
  achievementSummary,
  achievementTotals,
  backlogRow,
  completedRow,
  completionistRatio,
  DEFAULT_SETTINGS,
  isRare,
  lengthBucket,
  paceFlag,
  paceVsHltb,
  pickScore,
  playingRow,
  rankPicks,
  ratingLabel,
  releaseAge,
  stars,
  targetMinutes,
  type Achievement,
  type Completion,
  type Game,
  type Playthrough,
  type Settings,
} from "../src/index.ts";

const S: Settings = DEFAULT_SETTINGS;
const TODAY = "2026-12-12";

function game(over: Partial<Game> = {}): Game {
  return {
    id: 1,
    title: "Game",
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

function pt(over: Partial<Playthrough> = {}): Playthrough {
  return {
    id: 1,
    gameId: 1,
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

function completion(over: Partial<Completion> = {}): Completion {
  return {
    id: 1,
    gameId: 1,
    playthroughId: null,
    startedOn: null,
    completedOn: "2026-12-01",
    playedMin: null,
    score: null,
    hundredPercent: null,
    recommend: null,
    notes: null,
    hltbMainMin: null,
    ...over,
  };
}

function ach(over: Partial<Achievement> = {}): Achievement {
  return {
    id: 1,
    gameId: 1,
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

// ---------------------------------------------------------------------------------------------
describe("backlog", () => {
  it("lengthBucket picks the greatest fromHours ≤ main hours, boundaries inclusive", () => {
    expect(lengthBucket(null, S)).toBeNull();
    expect(lengthBucket(0, S)?.label).toBe("Short (under 10h)");
    expect(lengthBucket(599, S)?.label).toBe("Short (under 10h)");
    expect(lengthBucket(600, S)?.label).toBe("Medium (10 to 25h)");
    expect(lengthBucket(25 * 60, S)?.label).toBe("Long (25 to 50h)");
    expect(lengthBucket(50 * 60, S)?.label).toBe("Epic (50h+)");
    expect(lengthBucket(999_999, S)?.label).toBe("Epic (50h+)");
  });

  it("lengthBucket returns null below the first bucket", () => {
    const s = { ...S, lengthBuckets: [{ label: "5h+", fromHours: 5, pickBonus: 1 }] };
    expect(lengthBucket(60, s)).toBeNull();
    expect(lengthBucket(300, s)?.label).toBe("5h+");
  });

  it("pickScore = priority points + bucket bonus, owned backlog only", () => {
    expect(pickScore(game({ priority: "High", hltbMainMin: 300 }), S)).toBe(30 + 10);
    expect(pickScore(game({ priority: "Low", hltbMainMin: 3000 }), S)).toBe(10 + 0);
    expect(pickScore(game({ priority: null, hltbMainMin: 900 }), S)).toBe(15 + 6);
    expect(pickScore(game({ priority: "Medium", hltbMainMin: null }), S)).toBe(20);
    expect(pickScore(game({ owned: false }), S)).toBeNull();
    expect(pickScore(game({ status: "playing" }), S)).toBeNull();
    expect(pickScore(game({ status: "completed" }), S)).toBeNull();
  });

  it("rankPicks sorts by score, then main asc (nulls last), then title; ties share a rank", () => {
    const games = [
      game({ id: 1, title: "B", priority: "High", hltbMainMin: 300 }), // 40
      game({ id: 2, title: "A", priority: "High", hltbMainMin: 300 }), // 40, title tie-break
      game({ id: 3, title: "C", priority: "High", hltbMainMin: 120 }), // 40, shorter
      game({ id: 4, title: "D", priority: "Medium", hltbMainMin: null }), // 20
      game({ id: 5, title: "E", priority: "Low", hltbMainMin: 120 }), // 20, main beats null
      game({ id: 6, title: "W", priority: "High", owned: false }), // wishlist: excluded
      game({ id: 7, title: "P", priority: "High", status: "playing" }), // excluded
    ];
    expect(rankPicks(games, S)).toEqual([
      { gameId: 3, score: 40, rank: 1 },
      { gameId: 2, score: 40, rank: 1 },
      { gameId: 1, score: 40, rank: 1 },
      { gameId: 5, score: 20, rank: 4 },
      { gameId: 4, score: 20, rank: 4 },
    ]);
    expect(rankPicks([], S)).toEqual([]);
  });

  it("rankPicks treats a main length of 0 as unknown and falls back to id for identical games", () => {
    const games = [
      game({ id: 9, title: "Same", priority: "High", hltbMainMin: 300 }),
      game({ id: 8, title: "Same", priority: "High", hltbMainMin: 300 }),
      game({ id: 7, title: "Aardvark", priority: "High", hltbMainMin: 0 }), // 0 = unknown: after the known lengths
    ];
    expect(rankPicks(games, S).map((r) => r.gameId)).toEqual([8, 9, 7]);
  });

  it("completionistRatio handles missing and zero main", () => {
    expect(completionistRatio(game({ hltbMainMin: 600, hltb100Min: 1500 }))).toBe(2.5);
    expect(completionistRatio(game({ hltbMainMin: null, hltb100Min: 1500 }))).toBeNull();
    expect(completionistRatio(game({ hltbMainMin: 600, hltb100Min: null }))).toBeNull();
    expect(completionistRatio(game({ hltbMainMin: 0, hltb100Min: 10 }))).toBeNull();
  });

  it("releaseAge", () => {
    expect(releaseAge(game({ releaseYear: 1998 }), TODAY)).toBe(28);
    expect(releaseAge(game({ releaseYear: null }), TODAY)).toBeNull();
  });

  it("backlogRow bundles everything and accepts ranks as array or map", () => {
    const games = [game({ id: 1, priority: "High", hltbMainMin: 300, hltb100Min: 600, releaseYear: 2020 })];
    const ranks = rankPicks(games, S);
    const row = backlogRow(games[0]!, S, TODAY, ranks);
    expect(row).toMatchObject({
      gameId: 1,
      wishlist: false,
      priority: "High",
      lengthBucket: "Short (under 10h)",
      pickScore: 40,
      pickRank: 1,
      completionistRatio: 2,
      releaseAge: 6,
    });
    expect(backlogRow(games[0]!, S, TODAY, new Map(ranks.map((r) => [r.gameId, r]))).pickRank).toBe(1);

    const wish = backlogRow(game({ id: 2, owned: false }), S, TODAY, ranks);
    expect(wish).toMatchObject({
      wishlist: true,
      priority: "Unset",
      lengthBucket: null,
      pickScore: null,
      pickRank: null,
      completionistRatio: null,
      releaseAge: null,
    });
  });
});

// ---------------------------------------------------------------------------------------------
describe("playing", () => {
  const g = game({ status: "playing", hltbMainMin: 600, hltbExtraMin: 900, hltb100Min: 1200 });

  it("targetMinutes prefers the playthrough's value, falls back to the game's", () => {
    expect(targetMinutes(pt({ target: "Main" }), g)).toBe(600);
    expect(targetMinutes(pt({ target: "Main+Extra" }), g)).toBe(900);
    expect(targetMinutes(pt({ target: "100%" }), g)).toBe(1200);
    expect(targetMinutes(pt({ target: "Main", hltbMainMin: 500 }), g)).toBe(500);
    expect(targetMinutes(pt({ target: "100%", hltbMainMin: 500 }), g)).toBe(1200);
    expect(targetMinutes(pt({ target: "Main" }), game())).toBeNull();
  });

  it("computes progress, hours left, pace and estimated finish", () => {
    const row = playingRow(
      pt({ startedOn: "2026-12-05", lastPlayedOn: "2026-12-10", clockStartMin: 60, playedMin: 300 }),
      g,
      S,
      TODAY,
    );
    expect(row.targetMin).toBe(600);
    // This run's time is what came after the 60 minutes already on the clock.
    expect(row).toMatchObject({ playedMin: 240, totalMin: 300 });
    expect(row.progress).toBe(0.4);
    expect(row.hoursLeftMin).toBe(360);
    expect(row.daysActive).toBe(7);
    expect(row.daysSincePlayed).toBe(2);
    expect(row.stale).toBe(false);
    expect(row.paceMinPerWeek).toBe(240); // 240 tracked minutes in 7 days
    expect(row.estFinish).toBe("2026-12-23"); // ceil(360 / 240 × 7) = 11 days
  });

  it("uses Steam's total as game time when it is higher than the logged time", () => {
    const steam = playingRow(pt({ playedMin: 60 }), { ...g, steamPlaytimeMin: 300 }, S, TODAY);
    expect(steam).toMatchObject({ playedMin: 300, playedSource: "steam", loggedMin: 60, progress: 0.5, hoursLeftMin: 300 });
    const logged = playingRow(pt({ playedMin: 400 }), { ...g, steamPlaytimeMin: 300 }, S, TODAY);
    expect(logged).toMatchObject({ playedMin: 400, playedSource: "logged", loggedMin: 400, hoursLeftMin: 200 });
    const none = playingRow(pt({ playedMin: 0 }), { ...g, steamPlaytimeMin: null }, S, TODAY);
    expect(none).toMatchObject({ playedMin: 0, playedSource: "logged" });
  });

  it("caps progress at 1 and finishes today when nothing is left", () => {
    const row = playingRow(pt({ playedMin: 700 }), g, S, TODAY);
    expect(row.progress).toBe(1);
    expect(row.hoursLeftMin).toBe(0);
    expect(row.estFinish).toBe(TODAY);
  });

  it("returns null (never NaN) without a target", () => {
    const row = playingRow(pt({ startedOn: "2026-12-01", playedMin: 100 }), game({ status: "playing" }), S, TODAY);
    expect(row.targetMin).toBeNull();
    expect(row.progress).toBeNull();
    expect(row.hoursLeftMin).toBeNull();
    expect(row.estFinish).toBeNull();
    expect(row.paceMinPerWeek).toBeCloseTo((100 / 11) * 7);
  });

  it("a zero target gives null progress", () => {
    const row = playingRow(pt({ playedMin: 0 }), game({ hltbMainMin: 0 }), S, TODAY);
    expect(row.progress).toBeNull();
    expect(row.hoursLeftMin).toBe(0);
  });

  it("pace is null when unknown", () => {
    // no start date
    expect(playingRow(pt({ playedMin: 100 }), g, S, TODAY).paceMinPerWeek).toBeNull();
    // started today with nothing played
    expect(playingRow(pt({ startedOn: TODAY, playedMin: 0 }), g, S, TODAY).paceMinPerWeek).toBeNull();
    // started in the future
    expect(playingRow(pt({ startedOn: "2026-12-20", playedMin: 100 }), g, S, TODAY).paceMinPerWeek).toBeNull();
    // nothing played since tracking started (real data: clockStart 53, played 0)
    const sm2 = playingRow(pt({ startedOn: "2026-12-01", clockStartMin: 53, playedMin: 0 }), g, S, TODAY);
    expect(sm2.paceMinPerWeek).toBeNull();
    expect(sm2.estFinish).toBeNull();
    expect(playingRow(pt({ startedOn: "2026-12-01", clockStartMin: 53, playedMin: 53 }), g, S, TODAY).paceMinPerWeek).toBeNull();
  });

  it("takes pace over at least seven days, and over every day after that", () => {
    const at = (startedOn: string) => playingRow(pt({ startedOn, playedMin: 400 }), g, S, TODAY).paceMinPerWeek;
    expect(at(TODAY)).toBe(400);
    expect(at("2026-12-11")).toBe(400);
    expect(at("2026-12-05")).toBe(400);
    expect(at("2026-11-14")).toBe(100); // 28 days
  });

  it("leaves Steam's old, undated time out of the pace (22h, started yesterday, once read 154h a week)", () => {
    const long = { ...g, hltbMainMin: 3000, steamPlaytimeMin: 1320 };
    const untouched = playingRow(pt({ startedOn: "2026-12-11" }), long, S, TODAY);
    expect(untouched).toMatchObject({ playedMin: 1320, progress: 0.44, hoursLeftMin: 1680, paceMinPerWeek: null, estFinish: null });
    // A replay whose clock Steam has since passed: still nothing to place after the start.
    expect(playingRow(pt({ startedOn: "2026-12-11", clockStartMin: 600, playedMin: 600 }), long, S, TODAY, false).paceMinPerWeek).toBeNull();
    // Dated time from the start day on counts; a day from before the start does not.
    const sessions = [{ playedOn: "2026-12-10", minutes: 240 }, { playedOn: "2026-12-11", minutes: 90 }, { playedOn: TODAY, minutes: 100 }];
    const since = playingRow(pt({ startedOn: "2026-12-11", playedMin: 430 }), long, S, TODAY, true, sessions);
    expect(since).toMatchObject({ playedMin: 1320, hoursLeftMin: 1680, paceMinPerWeek: 190 });
    expect(since.estFinish).toBe("2027-02-12"); // ceil(1680 / 190 × 7) = 62 days
  });

  it("gives no pace when all the time is from before the start", () => {
    // Dated days, all earlier
    const dated = playingRow(pt({ startedOn: "2026-12-05", playedMin: 300 }), g, S, TODAY, true, [{ playedOn: "2026-12-01", minutes: 300 }]);
    expect(dated).toMatchObject({ playedMin: 300, paceMinPerWeek: null, estFinish: null });
    // No dated time, but last played before it was started
    expect(playingRow(pt({ startedOn: "2026-12-05", lastPlayedOn: "2026-12-04", playedMin: 300 }), g, S, TODAY).paceMinPerWeek).toBeNull();
    expect(playingRow(pt({ startedOn: "2026-12-05", lastPlayedOn: "2026-12-05", playedMin: 300 }), g, S, TODAY).paceMinPerWeek).toBe(300);
  });

  it("never counts more since the start than the run holds", () => {
    const row = playingRow(pt({ startedOn: "2026-12-05", playedMin: 200 }), g, S, TODAY, true, [{ playedOn: "2026-12-06", minutes: 500 }]);
    expect(row.paceMinPerWeek).toBe(200);
  });

  it("stale at exactly staleAfterDays, not one day before", () => {
    const at = (last: string) => playingRow(pt({ lastPlayedOn: last }), g, S, TODAY);
    expect(at("2026-11-28").daysSincePlayed).toBe(14);
    expect(at("2026-11-28").stale).toBe(true);
    expect(at("2026-11-29").stale).toBe(false);
    expect(playingRow(pt(), g, S, TODAY).stale).toBe(false);
  });

  it("never played: stale once started staleAfterDays ago (real data: Enshrouded, started 16 Oct)", () => {
    const started = (d: string) => playingRow(pt({ startedOn: d }), g, S, TODAY);
    expect(started("2026-10-16").stale).toBe(true);
    expect(started("2026-11-28").stale).toBe(true);
    expect(started("2026-11-29").stale).toBe(false);
    expect(started(TODAY).stale).toBe(false);
    // played recently counts, however long ago it was started
    expect(playingRow(pt({ startedOn: "2026-10-16", lastPlayedOn: "2026-12-10" }), g, S, TODAY).stale).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
describe("completed", () => {
  it("paceVsHltb and paceFlag thresholds", () => {
    expect(paceVsHltb(600, 600)).toBe(1);
    expect(paceVsHltb(null, 600)).toBeNull();
    expect(paceVsHltb(600, null)).toBeNull();
    expect(paceVsHltb(600, 0)).toBeNull();
    expect(paceFlag(1.25)).toBeNull();
    expect(paceFlag(1.2501)).toBe("slow");
    expect(paceFlag(0.9)).toBeNull();
    expect(paceFlag(0.8999)).toBe("fast");
    expect(paceFlag(null)).toBeNull();
  });

  it("ratingLabel uses the greatest band ≤ score", () => {
    expect(ratingLabel(null, S)).toBeNull();
    expect(ratingLabel(1, S)).toBe("Skip it");
    expect(ratingLabel(3, S)).toBe("Skip it");
    expect(ratingLabel(4, S)).toBe("Meh");
    expect(ratingLabel(5, S)).toBe("Meh");
    expect(ratingLabel(6, S)).toBe("Good");
    expect(ratingLabel(8, S)).toBe("Great");
    expect(ratingLabel(9, S)).toBe("Great");
    expect(ratingLabel(10, S)).toBe("Masterpiece");
    expect(ratingLabel(0, S)).toBeNull();
  });

  it("stars = round(score / 2)", () => {
    expect(stars(10)).toBe(5);
    expect(stars(9)).toBe(5);
    expect(stars(8)).toBe(4);
    expect(stars(7)).toBe(4);
    expect(stars(2)).toBe(1);
    expect(stars(1)).toBe(1);
    expect(stars(null)).toBeNull();
  });

  it("completedRow uses the completion's HLTB override, else the game's", () => {
    const g = game({ id: 7, title: "Done", status: "completed", hltbMainMin: 600, platform: "Linux" });
    const achievements = [
      ach({ gameId: 7, status: "Unlocked" }),
      ach({ gameId: 7, status: "Unlocked" }),
      ach({ gameId: 7 }),
      ach({ gameId: 7 }),
      ach({ gameId: 8, status: "Unlocked" }),
    ];
    const row = completedRow(
      completion({ id: 3, gameId: 7, completedOn: "2026-11-02", playedMin: 900, score: 9 }),
      g,
      S,
      TODAY,
      achievements,
    );
    expect(row).toMatchObject({
      completionId: 3,
      year: 2026,
      hltbMainUsed: 600,
      paceVsHltb: 1.5,
      paceFlag: "slow",
      ratingLabel: "Great",
      stars: 5,
      daysAgo: 40,
      platform: "Linux",
      achievementsLabel: "2 / 4",
    });

    const over = completedRow(completion({ gameId: 7, playedMin: 450, hltbMainMin: 500 }), g, S, TODAY);
    expect(over.hltbMainUsed).toBe(500);
    expect(over.paceVsHltb).toBe(0.9);
    expect(over.paceFlag).toBeNull();
    expect(over.achievementsLabel).toBe("-");
    expect(over.score).toBeNull();
    expect(over.stars).toBeNull();
    expect(over.ratingLabel).toBeNull();

    const none = completedRow(completion({ gameId: 7 }), game({ id: 7 }), S, TODAY);
    expect(none.hltbMainUsed).toBeNull();
    expect(none.paceVsHltb).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe("achievements", () => {
  it("achievementSummary per game", () => {
    const list = [
      ach({ id: 1, gameId: 2, status: "Unlocked" }),
      ach({ id: 2, gameId: 2, status: "Unlocked" }),
      ach({ id: 3, gameId: 1, status: "Unlocked" }),
      ach({ id: 4, gameId: 1 }),
    ];
    expect(achievementSummary(list)).toEqual([
      { gameId: 1, total: 2, unlocked: 1, pct: 0.5, complete: false },
      { gameId: 2, total: 2, unlocked: 2, pct: 1, complete: true },
    ]);
    expect(achievementSummary([])).toEqual([]);
  });

  it("achievementTotals and label", () => {
    expect(achievementTotals([ach({ status: "Unlocked" }), ach()])).toEqual({ unlocked: 1, total: 2, pct: 0.5 });
    expect(achievementTotals([])).toEqual({ unlocked: 0, total: 0, pct: null });
    expect(achievementsLabel({ unlocked: 2, total: 4 })).toBe("2 / 4");
    expect(achievementsLabel({ unlocked: 0, total: 0 })).toBe("-");
    expect(achievementsLabel(undefined)).toBe("-");
  });

  it("isRare is strictly under 5%", () => {
    expect(isRare(ach({ rarityPct: 4.9 }))).toBe(true);
    expect(isRare(ach({ rarityPct: 5 }))).toBe(false);
    expect(isRare(ach({ rarityPct: null }))).toBe(false);
  });
});
