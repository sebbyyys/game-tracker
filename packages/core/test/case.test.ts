import { describe, expect, it } from "vitest";
import { casePool, DEFAULT_SETTINGS, pickScore, type Game, type TrackerData } from "../src/index.ts";

const S = DEFAULT_SETTINGS;
const game = (over: Partial<Game> & Pick<Game, "id" | "title">): Game => ({
  releaseYear: null, type: "Game", platform: null, genre: null, steamAppId: null, artStatus: null, artVersion: 0, artKinds: [], tags: [], trackAchievements: null, achievementsSyncedAt: null, igdbId: null, detailsSkip: [], releaseDate: null, detailsCheckedAt: null, steamPlaytimeMin: null, steamLastPlayedOn: null, steamPlaytimeSyncedAt: null, priceTargetMinor: null, protondbTier: null, deckStatus: null, compatCheckedAt: null, ongoing: false, ongoingHint: null, ongoingReviewed: false, earlyAccess: null, releaseNote: null, genres: null, developers: null, series: null, criticScore: null, criticSource: null, paidMinor: null, paidCurrency: null,
  owned: true, playedBefore: false, priority: null, hltbMainMin: null, hltbExtraMin: null, hltb100Min: null, addedOn: null, notes: null,
  backloggdUrl: null, hltbUrl: null, status: "backlog", origin: "backlog", ...over,
});
const data = (games: Game[]): TrackerData => ({ games, playthroughs: [], completions: [], achievements: [], lookup: [] }) as unknown as TrackerData;
const TODAY = "2026-12-14";

const games = [
  game({ id: 1, title: "Short High", priority: "High", hltbMainMin: 5 * 60, tags: ["Comfort"] }), // 30 + 10
  game({ id: 2, title: "Epic Low", priority: "Low", hltbMainMin: 80 * 60 }), // 10 + 0
  game({ id: 3, title: "Unknown", hltbMainMin: null }), // 15
  game({ id: 4, title: "Wished", owned: false, priority: "Medium", hltbMainMin: 20 * 60, tags: ["comfort"] }), // 20 + 6
  game({ id: 5, title: "Playing", status: "playing" }),
  game({ id: 6, title: "Done", status: "completed" }),
  game({ id: 7, title: "Zero", priority: "Low", hltbMainMin: 80 * 60 }),
];

describe("casePool", () => {
  it("holds owned backlog games weighted by pick score, highest first", () => {
    const p = casePool(data(games), S, TODAY);
    expect(p.map((e) => [e.title, e.weight])).toEqual([["Short High", 40], ["Unknown", 15], ["Epic Low", 10], ["Zero", 10]]);
    expect(p[0]).toMatchObject({ gameId: 1, bucket: "Short (under 10h)", owned: true, hltbMainMin: 300 });
    expect(p[1]!.bucket).toBeNull();
  });
  it("matches pickScore for owned games and never gives a weight below 1", () => {
    const zero = { ...S, priorityPoints: { High: 0, Medium: 0, Low: 0, Unset: 0 }, lengthBuckets: S.lengthBuckets.map((b) => ({ ...b, pickBonus: 0 })) };
    expect(casePool(data(games), zero, TODAY).every((e) => e.weight === 1)).toBe(true);
    for (const e of casePool(data(games), S, TODAY)) expect(e.weight).toBe(pickScore(games.find((g) => g.id === e.gameId)!, S));
  });
  it("adds the wishlist with the same formula when asked", () => {
    const p = casePool(data(games), S, TODAY, { includeWishlist: true });
    expect(p.find((e) => e.title === "Wished")).toMatchObject({ weight: 26, owned: false, bucket: "Medium (10 to 25h)" });
    expect(p).toHaveLength(5);
  });
  it("keeps games whose main story fits the time; unknown lengths drop out", () => {
    expect(casePool(data(games), S, TODAY, { minutes: 6 * 60 }).map((e) => e.title)).toEqual(["Short High"]);
    expect(casePool(data(games), S, TODAY, { minutes: 20 * 60, includeWishlist: true }).map((e) => e.title)).toEqual(["Short High", "Wished"]);
  });
  it("filters by tag in any case and can be empty", () => {
    expect(casePool(data(games), S, TODAY, { tag: "COMFORT" }).map((e) => e.title)).toEqual(["Short High"]);
    expect(casePool(data(games), S, TODAY, { tag: "comfort", includeWishlist: true }).map((e) => e.title)).toEqual(["Short High", "Wished"]);
    expect(casePool(data(games), S, TODAY, { tag: "nope" })).toEqual([]);
    expect(casePool(data([]), S, TODAY)).toEqual([]);
  });
});
