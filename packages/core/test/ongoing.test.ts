import { describe, expect, it } from "vitest";
import { casePool, computeDashboard, DEFAULT_SETTINGS, pickForTonight, playingRow, rankPicks, pickScore, type Game, type Playthrough, type TrackerData } from "../src/index.ts";

const S = DEFAULT_SETTINGS;
const TODAY = "2026-12-12";
const game = (over: Partial<Game> & Pick<Game, "id" | "title">): Game => ({
  releaseYear: null, type: "Game", platform: null, genre: null, steamAppId: null, artStatus: null, artVersion: 0, artKinds: [], tags: [], trackAchievements: null, achievementsSyncedAt: null, igdbId: null, detailsSkip: [], releaseDate: null, detailsCheckedAt: null, steamPlaytimeMin: null, steamLastPlayedOn: null, steamPlaytimeSyncedAt: null, priceTargetMinor: null, protondbTier: null, deckStatus: null, compatCheckedAt: null, ongoing: false, ongoingHint: null, ongoingReviewed: false, earlyAccess: null, releaseNote: null, genres: null, developers: null, series: null, criticScore: null, criticSource: null, paidMinor: null, paidCurrency: null,
  owned: true, playedBefore: false, priority: null, hltbMainMin: null, hltbExtraMin: null, hltb100Min: null, addedOn: null, notes: null,
  backloggdUrl: null, hltbUrl: null, status: "backlog", origin: "backlog", ...over,
});
const data = (games: Game[], playthroughs: Playthrough[] = []): TrackerData => ({ games, playthroughs, completions: [], achievements: [], lookup: [] }) as unknown as TrackerData;
const pt = (over: Partial<Playthrough> = {}): Playthrough => ({
  id: 1, gameId: 2, active: true, target: "Main", startedOn: "2026-11-01", onHold: false, clockStartMin: 0, playedMin: 600, currentArea: null, lastPlayedOn: "2026-12-10", notes: null, hltbMainMin: null, hltbExtraMin: null, hltb100Min: null, name: null, result: null, endedOn: null, review: null, ...over,
});

const normal = game({ id: 1, title: "Normal", priority: "High", hltbMainMin: 5 * 60, hltb100Min: 10 * 60 });
const live = game({ id: 3, title: "Live", priority: "High", hltbMainMin: 3 * 60, hltb100Min: 6 * 60, ongoing: true });

describe("ongoing games", () => {
  it("get no pick score and no rank, and are left out of the case", () => {
    expect(pickScore(live, S)).toBeNull();
    expect(rankPicks([normal, live], S).map((r) => r.gameId)).toEqual([1]);
    expect(casePool(data([normal, live]), S, TODAY, { includeWishlist: true }).map((e) => e.title)).toEqual(["Normal"]);
    expect(pickForTonight(data([normal, live]), S, TODAY, { mode: "new" }).map((s) => s.title)).toEqual(["Normal"]);
  });

  it("stay counted as backlog games but add no hours, time to clear, quick wins or breakdown rows", () => {
    const t = computeDashboard(data([normal, live]), S, TODAY).tiles;
    expect(t.backlog.value).toBe(2);
    expect(t.backlogMainMin).toEqual({ value: 300, hltb100Min: 600 });
    expect(t.avgBacklogMainMin.value).toBe(300);
    expect(t.ownedBacklog).toMatchObject({ value: 1, mainMin: 300, hltb100Min: 600 });
    expect(t.quickWins.value).toBe(1);
    const same = computeDashboard(data([normal]), S, TODAY).tiles;
    expect(t.timeToClearYears.value).toBe(same.timeToClearYears.value);
    expect(t.ownedBacklog.timeToClearYears).toBe(same.ownedBacklog.timeToClearYears);
    const b = computeDashboard(data([normal, live]), S, TODAY).backlogBreakdowns;
    expect(b).toEqual(computeDashboard(data([normal]), S, TODAY).backlogBreakdowns);
  });

  it("have no time left and no estimated finish in Now Playing", () => {
    const g = game({ id: 2, title: "Game", status: "playing", hltbMainMin: 20 * 60 });
    const normalRow = playingRow(pt(), g, S, TODAY);
    expect(normalRow.hoursLeftMin).toBe(10 * 60);
    expect(normalRow.estFinish).not.toBeNull();
    const row = playingRow(pt(), { ...g, ongoing: true }, S, TODAY);
    expect(row).toMatchObject({ hoursLeftMin: null, estFinish: null });
    expect(computeDashboard(data([{ ...g, ongoing: true }], [pt()]), S, TODAY).tiles.nowPlaying.hoursLeftMin).toBe(0);
  });
});
