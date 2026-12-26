import { describe, expect, it } from "vitest";
import {
  buildRuns, completedRow, completionNames, costPerHourMinor, currencyChoices, DEFAULT_SETTINGS, defaultCurrency, formatMinor, formatPaid, isCurrencyCode, cleanCurrency,
  mergeNames, namesOfRun, normalizeNames, parseMoney, people, planMerge, planSplit, regionCurrency, renameName, spending, withText,
  type Completion, type Game, type Playthrough,
} from "../src/index.ts";

const game = (over: Partial<Game> & Pick<Game, "id" | "title">): Game => ({
  releaseYear: null, type: "Game", platform: null, genre: null, steamAppId: null, artStatus: null, artVersion: 0, artKinds: [], tags: [], trackAchievements: null, achievementsSyncedAt: null, igdbId: null, detailsSkip: [], releaseDate: null, detailsCheckedAt: null, steamPlaytimeMin: null, steamLastPlayedOn: null, steamPlaytimeSyncedAt: null, priceTargetMinor: null, protondbTier: null, deckStatus: null, compatCheckedAt: null, ongoing: false, ongoingHint: null, ongoingReviewed: false, earlyAccess: null, releaseNote: null, genres: null, developers: null, series: null, criticScore: null, criticSource: null, paidMinor: null, paidCurrency: null,
  owned: true, playedBefore: false, priority: null, hltbMainMin: null, hltbExtraMin: null, hltb100Min: null, addedOn: null, notes: null,
  backloggdUrl: null, hltbUrl: null, status: "backlog", origin: "backlog", ...over,
});
const pt = (over: Partial<Playthrough> & Pick<Playthrough, "id" | "gameId">): Playthrough => ({
  active: false, target: "Main", startedOn: "2025-01-01", onHold: false, clockStartMin: 0, playedMin: 0, currentArea: null, lastPlayedOn: null, notes: null,
  hltbMainMin: null, hltbExtraMin: null, hltb100Min: null, name: null, result: null, endedOn: null, review: null, ...over,
});
const comp = (over: Partial<Completion> & Pick<Completion, "id" | "gameId">): Completion => ({
  playthroughId: null, startedOn: null, completedOn: "2025-02-01", playedMin: null, score: null, hundredPercent: false, recommend: null, notes: null, hltbMainMin: null, ...over,
});

describe("names", () => {
  it("are cleaned like tags, with their own limits", () => {
    expect(normalizeNames(["  Alex ", "sam", "ALEX", "", "  Robin   Jr  "])).toEqual(["Alex", "sam", "Robin Jr"]);
    expect(() => normalizeNames(["x".repeat(41)])).toThrow("A name can be at most 40 characters");
    expect(normalizeNames(["x".repeat(40)])).toHaveLength(1);
    expect(() => normalizeNames(Array.from({ length: 21 }, (_, i) => `n${i}`))).toThrow("A run can have at most 20 names.");
  });

  it("read as a sentence", () => {
    expect([withText([]), withText(["Alex"]), withText(["Alex", "Sam"]), withText(["Alex", "Sam", "Robin"])]).toEqual(["", "With Alex", "With Alex and Sam", "With Alex, Sam and Robin"]);
  });

  it("come from the playthrough when a run has one, else from the completion", () => {
    const run = pt({ id: 7, gameId: 1, playedWith: ["Alex"] });
    const linked = comp({ id: 1, gameId: 1, playthroughId: 7, playedWith: ["Stale"] });
    const alone = comp({ id: 2, gameId: 1, playedWith: ["Sam"] });
    expect(completionNames(linked, [run])).toEqual(["Alex"]);
    expect(completionNames(alone, [run])).toEqual(["Sam"]);
    expect(namesOfRun(run, linked)).toEqual(["Alex"]);
    expect(namesOfRun(null, alone)).toEqual(["Sam"]);
    const runs = buildRuns({ steamPlaytimeMin: null, status: "completed" }, [run], [linked, alone]);
    expect(runs.map((r) => [r.key, r.playedWith])).toEqual([["p7", ["Alex"]], ["c2", ["Sam"]]]);
    const g = game({ id: 1, title: "Hades" });
    expect(completedRow(linked, g, DEFAULT_SETTINGS, "2026-01-01", [], [run]).playedWith).toEqual(["Alex"]);
    expect(completedRow(alone, g, DEFAULT_SETTINGS, "2026-01-01").playedWith).toEqual(["Sam"]);
  });

  it("are joined and renamed without doubles", () => {
    expect(mergeNames(["Alex", "Sam"], ["sam", "Robin"])).toEqual(["Alex", "Sam", "Robin"]);
    expect(mergeNames(Array.from({ length: 15 }, (_, i) => `a${i}`), Array.from({ length: 15 }, (_, i) => `b${i}`))).toHaveLength(20);
    expect(renameName(["Al", "Sam"], "al", "Alex")).toEqual(["Alex", "Sam"]);
    expect(renameName(["Al", "Sam"], "al", "sam")).toEqual(["sam"]);
    expect(renameName(["Al", "Sam"], "AL", null)).toEqual(["Sam"]);
  });

  it("stay on both halves of a split run, and are joined earlier first by a merge", () => {
    const d = {
      game: { steamPlaytimeMin: null, status: "playing" as const },
      playthroughs: [pt({ id: 4, gameId: 1, active: true, playedMin: 180, lastPlayedOn: "2025-03-05", playedWith: ["Alex"] })],
      completions: [],
      sessions: [
        { id: 1, playthroughId: 4, playedOn: "2025-01-02", minutes: 60, note: null, source: "manual" as const },
        { id: 2, playthroughId: 4, playedOn: "2025-03-01", minutes: 120, note: null, source: "manual" as const },
      ],
      notes: [],
      today: "2026-01-01",
    };
    const split = planSplit(d, 4, { date: "2025-03-01", earlier: { ended: "stopped" } });
    if (!split.ok) throw new Error(split.reason);
    expect([split.earlier.playedWith, split.later.playedWith]).toEqual([["Alex"], ["Alex"]]);

    const two = {
      ...d,
      playthroughs: [pt({ id: 4, gameId: 1, startedOn: "2025-01-01", playedMin: 60, playedWith: ["Sam", "Alex"] }), pt({ id: 5, gameId: 1, active: true, startedOn: "2025-03-01", playedMin: 120, playedWith: ["Robin", "alex"] })],
      sessions: [],
    };
    const merged = planMerge(two, 5);
    if (!merged.ok) throw new Error(merged.reason);
    expect(merged.values.playedWith).toEqual(["Sam", "Alex", "Robin"]);
  });

  it("are counted per person across runs, whatever the case", () => {
    const games = [game({ id: 1, title: "A" }), game({ id: 2, title: "B" })];
    const pts = [
      pt({ id: 1, gameId: 1, playedMin: 300, endedOn: "2025-01-10", playedWith: ["alex", "Sam"] }),
      pt({ id: 2, gameId: 1, startedOn: "2025-03-01", playedMin: 100, lastPlayedOn: "2025-03-09", endedOn: "2025-03-09", playedWith: ["Alex"] }),
    ];
    // A completion with no playthrough (a sheet import) counts like any run; a linked one's own names don't.
    const comps = [comp({ id: 1, gameId: 2, completedOn: "2024-06-01", playedMin: 500, playedWith: ["ALEX"] }), comp({ id: 2, gameId: 1, playthroughId: 1, completedOn: "2025-01-10", playedWith: ["Ghost"] })];
    expect(people(games, pts, comps)).toEqual([
      { name: "Alex", games: 2, runs: 3, minutes: 900, lastPlayedOn: "2025-03-09" },
      { name: "Sam", games: 1, runs: 1, minutes: 300, lastPlayedOn: "2025-01-10" },
    ]);
  });
});

describe("money", () => {
  it("knows currencies and writes hundredths the way wishlist prices do, yen included", () => {
    expect([isCurrencyCode("GBP"), isCurrencyCode("gbp"), isCurrencyCode("XYZ"), isCurrencyCode("POUND")]).toEqual([true, false, false, false]);
    expect([cleanCurrency(" eur "), cleanCurrency("x"), cleanCurrency(null)]).toEqual(["EUR", null, null]);
    expect([formatPaid(3499, "GBP"), formatPaid(0, "GBP"), formatPaid(null, "GBP"), formatPaid(100, null)]).toEqual(["£34.99", "Free", "", ""]);
    const yen = parseMoney("3499");
    expect(yen).toEqual({ ok: true, minor: 349900 });
    expect(formatPaid(349900, "JPY")).toBe(formatMinor(349900, "JPY"));
    expect(formatPaid(349900, "JPY")).toBe("JP¥3,499");
  });

  it("starts a new price with the last priced game's currency, else the price region's, else GBP", () => {
    const g = (id: number, paidCurrency: string | null, updatedAt: string) => ({ id, paidCurrency, updatedAt });
    expect(defaultCurrency([g(1, "USD", "2026-01-01T00:00:00Z"), g(2, "EUR", "2026-02-01T00:00:00Z"), g(3, null, "2026-03-01T00:00:00Z")], "GB")).toBe("EUR");
    expect(defaultCurrency([g(3, null, "2026-03-01T00:00:00Z")], "DE")).toBe("EUR");
    expect(defaultCurrency([], "pl")).toBe("PLN");
    expect(defaultCurrency([], "XX")).toBe("GBP");
    expect(regionCurrency("us")).toBe("USD");
    expect(currencyChoices("PLN", ["ISK"]).slice(0, 5)).toEqual(["PLN", "GBP", "EUR", "USD", "ISK"]);
  });
});

describe("cost per hour and spending", () => {
  it("needs a price above nothing, a currency and an hour of play", () => {
    expect(costPerHourMinor(3499, "GBP", 60 * 60)).toBe(58);
    expect([costPerHourMinor(0, "GBP", 600), costPerHourMinor(null, "GBP", 600), costPerHourMinor(100, null, 600), costPerHourMinor(100, "GBP", 59), costPerHourMinor(100, "GBP", null)]).toEqual([null, null, null, null, null]);
    expect(costPerHourMinor(100, "GBP", 60)).toBe(100);
  });

  it("never adds currencies together", () => {
    const games = [
      game({ id: 1, title: "A", paidMinor: 6000, paidCurrency: "GBP", addedOn: "2025-04-01", steamPlaytimeMin: 600 }),
      game({ id: 2, title: "B", paidMinor: 0, paidCurrency: "GBP", addedOn: "2026-01-02" }),
      game({ id: 3, title: "C", paidMinor: 1000, paidCurrency: "GBP" }),
      game({ id: 4, title: "D", paidMinor: 5000, paidCurrency: "EUR", addedOn: "2025-06-01" }),
      game({ id: 5, title: "Unpriced" }),
      game({ id: 6, title: "Wished for", owned: false }),
      game({ id: 7, title: "Wished for, priced", owned: false, paidMinor: 999, paidCurrency: "GBP" }),
    ];
    // Game 3 has no playthrough: its time is the completion's.
    const s = spending(games, [pt({ id: 1, gameId: 4, playedMin: 120 })], [comp({ id: 1, gameId: 3, playedMin: 300 })]);
    expect(s.unpriced).toBe(1);
    expect(s.currencies.map((c) => [c.currency, c.totalMinor, c.games, c.averageMinor, c.undated])).toEqual([["GBP", 7000, 3, 2333, 1], ["EUR", 5000, 1, 5000, 0]]);
    expect(s.currencies[0]!.years).toEqual([{ year: 2025, totalMinor: 6000, games: 1 }, { year: 2026, totalMinor: 0, games: 1 }]);
    expect(s.currencies[0]!.cheapest.map((c) => [c.title, c.perHourMinor])).toEqual([["C", 200], ["A", 600]]);
    expect(s.currencies[1]!.cheapest.map((c) => [c.title, c.perHourMinor])).toEqual([["D", 2500]]);
  });
});
