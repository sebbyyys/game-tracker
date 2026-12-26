import { describe, expect, it } from "vitest";
import { checkData, DEFAULT_SETTINGS, settingsSchema, type Achievement, type Completion, type DataCheckId, type DataCheckInput, type Game, type Playthrough } from "../src/index.ts";

const TODAY = "2026-12-21";

/** A game with nothing wrong: owned, in the backlog, with a length, a platform and a year. */
const game = (over: Partial<Game> = {}): Game => ({
  id: 1, title: "Alpha", releaseYear: 2020, type: "Game", platform: "Linux", genre: null, owned: true, playedBefore: false, priority: null,
  hltbMainMin: 600, hltbExtraMin: null, hltb100Min: null, addedOn: "2026-01-01", notes: null, backloggdUrl: null, hltbUrl: null, status: "backlog", origin: "backlog",
  steamAppId: null, artStatus: null, artVersion: 0, artKinds: [], tags: [], trackAchievements: null, achievementsSyncedAt: null, igdbId: null, releaseDate: null,
  detailsCheckedAt: null, steamPlaytimeMin: null, steamLastPlayedOn: null, detailsSkip: [], steamPlaytimeSyncedAt: null, priceTargetMinor: null, protondbTier: null,
  deckStatus: null, compatCheckedAt: null, ongoing: false, ongoingHint: null, ongoingReviewed: false, earlyAccess: null, releaseNote: null, genres: null, developers: null, series: null, criticScore: null, criticSource: null, paidMinor: null, paidCurrency: null, ...over,
});
const pt = (over: Partial<Playthrough> = {}): Playthrough => ({
  id: 1, gameId: 1, active: false, target: "Main", startedOn: "2026-01-01", onHold: false, clockStartMin: 0, playedMin: 0, currentArea: null, lastPlayedOn: null, notes: null,
  hltbMainMin: null, hltbExtraMin: null, hltb100Min: null, name: null, result: null, endedOn: null, review: null, ...over,
});
const comp = (over: Partial<Completion> = {}): Completion => ({
  id: 1, gameId: 1, playthroughId: null, startedOn: null, completedOn: "2026-02-01", playedMin: 600, score: null, hundredPercent: null, recommend: null, notes: null, hltbMainMin: null, ...over,
});
const ach = (over: Partial<Achievement> = {}): Achievement => ({
  id: 1, gameId: 1, name: "A", description: null, type: "Base", status: "Unlocked", unlockedOn: "2026-01-02", rarityPct: null, notes: null, steamApiName: null, target: false, targetedAt: null, ...over,
});

type Extra = { pts?: Playthrough[]; comps?: Completion[]; achs?: Achievement[] } & Partial<Omit<DataCheckInput, "data">>;
const check = (games: Game[], { pts = [], comps = [], achs = [], ...rest }: Extra = {}) =>
  checkData({ data: { games, playthroughs: pts, completions: comps, achievements: achs }, sessions: [], duplicates: [], today: TODAY, ...rest });
const of = (r: ReturnType<typeof check>, id: DataCheckId) => r.findings.filter((f) => f.check === id);
const flagged = (r: ReturnType<typeof check>) => r.findings.map((f) => f.check);

const done = (over: Partial<Game> = {}) => game({ status: "completed", ...over });
const playing = (over: Partial<Game> = {}) => game({ status: "playing", ...over });

describe("check my data", () => {
  it("finds nothing in tidy data and counts the games", () => {
    const r = check([game(), done({ id: 2 })], { comps: [comp({ gameId: 2 })] });
    expect(r).toEqual({ checked: 2, findings: [], hidden: [] });
  });

  describe("no main-story length", () => {
    it("flags an owned backlog game", () => {
      const [f] = of(check([game({ hltbMainMin: null })]), "length");
      expect(f).toMatchObject({ game: { id: 1, title: "Alpha" }, section: "game", issues: [] });
    });
    it.each([
      ["a wishlist game", { owned: false }],
      ["a game being played", { status: "playing" as const }],
      ["a finished game", { status: "completed" as const }],
      ["an ongoing game", { ongoing: true }],
      ["a game Steam suggests is ongoing", { ongoingHint: "Online PvP" }],
      ["a game with a later release day", { releaseDate: "2027-03-01" }],
      ["a game with only a release note", { releaseNote: "Coming soon" }],
      ["a game for a later year", { releaseYear: 2027 }],
    ])("leaves %s alone", (_name, over) => {
      expect(of(check([game({ hltbMainMin: null, ...over })]), "length")).toEqual([]);
    });
    it("flags it again once you have said the game is not ongoing", () => {
      expect(of(check([game({ hltbMainMin: null, ongoingHint: "Online PvP", ongoingReviewed: true })]), "length")).toHaveLength(1);
    });
  });

  describe("no platform and no release year", () => {
    it("flags a missing platform, empty text included", () => {
      expect(of(check([game({ platform: null }), done({ id: 2, platform: " " })]), "platform").map((f) => f.game.id)).toEqual([1, 2]);
    });
    it("leaves a wishlist game without a platform alone", () => {
      expect(of(check([game({ platform: null, owned: false })]), "platform")).toEqual([]);
    });
    it("still wants a platform for a finished game you don't own", () => {
      expect(of(check([done({ platform: null, owned: false })]), "platform")).toHaveLength(1);
    });
    it("flags a missing year, but not for a game that isn't out", () => {
      expect(of(check([game({ releaseYear: null })]), "year")).toHaveLength(1);
      expect(of(check([game({ releaseYear: null, releaseNote: "Q2 2027" })]), "year")).toEqual([]);
      expect(of(check([game({ releaseYear: null, releaseDate: "2027-01-01" })]), "year")).toEqual([]);
    });
  });

  describe("finished before it started", () => {
    it("flags a completion that ends before its own start, and opens the editor for the latest one", () => {
      const [f] = of(check([done()], { comps: [comp({ startedOn: "2026-03-01", completedOn: "2026-02-01" })] }), "order");
      expect(f).toMatchObject({ section: "completion", issues: [{ kind: "order", run: "Run 1", startedOn: "2026-03-01", endedOn: "2026-02-01" }] });
    });
    it("opens the Runs tab for an older completion, and keeps one finding per game", () => {
      const comps = [comp({ id: 1, startedOn: "2025-03-01", completedOn: "2025-02-01" }), comp({ id: 2, startedOn: "2026-01-01", completedOn: "2026-02-01" })];
      const r = of(check([done()], { comps }), "order");
      expect(r).toHaveLength(1);
      expect(r[0]).toMatchObject({ section: "runs", issues: [{ run: "Run 1" }] });
    });
    it("uses the playthrough's start when the completion has none, and checks dropped runs", () => {
      const viaRun = check([done()], { pts: [pt({ startedOn: "2026-05-01" })], comps: [comp({ playthroughId: 1 })] });
      expect(of(viaRun, "order")).toHaveLength(1);
      const dropped = check([game()], { pts: [pt({ startedOn: "2026-05-01", endedOn: "2026-04-01", result: "dropped" })] });
      expect(of(dropped, "order")[0]).toMatchObject({ section: "runs" });
    });
    it("allows the same day, a missing start, a run still going and an ongoing game", () => {
      expect(flagged(check([done()], { comps: [comp({ startedOn: "2026-02-01" })] }))).toEqual([]);
      expect(flagged(check([done()], { comps: [comp()] }))).toEqual([]);
      expect(flagged(check([playing()], { pts: [pt({ active: true, lastPlayedOn: "2025-12-31" })] }))).toEqual([]);
      expect(flagged(check([done({ ongoing: true })], { comps: [comp({ startedOn: "2026-03-01" })] }))).toEqual([]);
    });
    it("does not read a last played date as a finish date", () => {
      expect(flagged(check([game()], { pts: [pt({ startedOn: "2026-05-01", lastPlayedOn: "2026-04-01" })] }))).toEqual([]);
    });
  });

  describe("dates in the future", () => {
    it("finds each kind of date, one finding per game", () => {
      const r = check([playing({ addedOn: "2027-01-01" })], {
        pts: [pt({ active: true, startedOn: "2027-01-02" })],
        sessions: [{ playthroughId: 1, playedOn: "2027-01-03" }],
        achs: [ach({ unlockedOn: "2027-01-04" })],
      });
      const [f] = of(r, "future");
      expect(of(r, "future")).toHaveLength(1);
      expect(f!.section).toBe("game");
      expect(f!.issues.map((i) => i.kind === "future" && i.what)).toEqual(["added", "started", "session", "unlocked"]);
    });
    it("opens where the date is", () => {
      expect(of(check([done()], { comps: [comp({ completedOn: "2027-01-01" })] }), "future")[0]!.section).toBe("completion");
      expect(of(check([playing()], { pts: [pt({ active: true, lastPlayedOn: "2027-01-01" })] }), "future")[0]!.section).toBe("play");
      expect(of(check([game()], { pts: [pt({ endedOn: "2027-01-01", result: "shelved" })] }), "future")[0]!.section).toBe("runs");
      expect(of(check([done()], { achs: [ach({ unlockedOn: "2027-01-01" })] }), "future")[0]!.section).toBe("achievements");
    });
    it("says a future session once, not again as last played", () => {
      const [f] = of(check([playing()], { pts: [pt({ active: true, lastPlayedOn: "2027-01-03" })], sessions: [{ playthroughId: 1, playedOn: "2027-01-03" }] }), "future");
      expect(f!.issues).toEqual([{ kind: "future", what: "session", date: "2027-01-03" }]);
    });
    it("still applies to an ongoing game, and allows today and release dates", () => {
      expect(of(check([game({ ongoing: true, addedOn: "2027-01-01" })]), "future")).toHaveLength(1);
      expect(flagged(check([game({ addedOn: TODAY, owned: false, releaseDate: "2028-05-05", releaseYear: 2028 })]))).toEqual([]);
    });
  });

  describe("far more hours than expected", () => {
    const long = (playedMin: number, over: Partial<Game> = {}, h100 = 600) => of(check([done({ hltb100Min: h100, ...over })], { comps: [comp({ playedMin })] }), "hours");

    it("flags over three times the 100% length, not exactly three", () => {
      expect(long(1801)[0]).toMatchObject({ section: "completion", issues: [{ kind: "hours", runMin: 1801, fullMin: 600 }] });
      expect(long(1800)).toEqual([]);
    });
    it("needs a known 100% length, and prefers the run's own", () => {
      expect(of(check([done()], { comps: [comp({ playedMin: 100_000 })] }), "hours")).toEqual([]);
      const own = check([done({ hltb100Min: 600 })], { pts: [pt({ playedMin: 5000, hltb100Min: 3000 })], comps: [comp({ playthroughId: 1, playedMin: 5000 })] });
      expect(of(own, "hours")).toEqual([]);
    });
    it("leaves ongoing games alone, marked or suggested", () => {
      expect(long(99_000, { ongoing: true })).toEqual([]);
      expect(long(99_000, { ongoingHint: "Free to play" })).toEqual([]);
    });
    it("counts a replay's own hours, not the clock", () => {
      const r = check([playing({ hltb100Min: 600 })], { pts: [pt({ active: true, clockStartMin: 1700, playedMin: 1900 })] });
      expect(of(r, "hours")).toEqual([]);
    });
  });

  describe("finished with no hours", () => {
    it("flags a finished run with no time or zero", () => {
      expect(of(check([done()], { comps: [comp({ playedMin: null })] }), "nohours")[0]).toMatchObject({ section: "completion", issues: [{ kind: "nohours", run: "Run 1", endedOn: "2026-02-01" }] });
      expect(of(check([done()], { comps: [comp({ playedMin: 0 })] }), "nohours")).toHaveLength(1);
    });
    it("is content with hours the run list shows from the playthrough's clock", () => {
      expect(of(check([done()], { pts: [pt({ playedMin: 300 })], comps: [comp({ playthroughId: 1, playedMin: null })] }), "nohours")).toEqual([]);
    });
    it("ignores dropped and unfinished runs, and ongoing games", () => {
      expect(flagged(check([game()], { pts: [pt({ result: "dropped", endedOn: "2026-02-01" })] }))).toEqual([]);
      expect(flagged(check([playing()], { pts: [pt({ active: true })] }))).toEqual([]);
      expect(flagged(check([done({ ongoing: true })], { comps: [comp({ playedMin: null })] }))).toEqual([]);
    });
  });

  it("lists possible duplicates from the finder", () => {
    const games = [game(), game({ id: 2, title: "Alpha!" })];
    const [f] = of(check(games, { duplicates: [{ match: "similar", a: 1, b: 2 }, { match: "same", a: 1, b: 99 }] }), "duplicate");
    expect(f).toMatchObject({ game: { id: 1 }, other: { id: 2 }, match: "similar" });
    expect(of(check(games, { duplicates: [{ match: "same", a: 1, b: 99 }] }), "duplicate")).toEqual([]);
  });

  describe("marked as fine", () => {
    it("moves the finding aside until a value behind it changes", () => {
      const at = (playedMin: number, hidden: string[] = []) => check([done({ hltb100Min: 600 })], { comps: [comp({ playedMin })], hidden });
      const key = at(5000).findings[0]!.key;
      expect(key).toMatch(/^hours:1:[a-z0-9]+$/);
      expect(at(5000, [key])).toMatchObject({ findings: [], hidden: [{ key }] });
      expect(at(6000, [key])).toMatchObject({ findings: [{ check: "hours" }], hidden: [] });
    });
    it("comes back when the pair is renamed", () => {
      const at = (title: string, hidden: string[] = []) => check([game(), game({ id: 2, title })], { duplicates: [{ match: "same", a: 1, b: 2 }], hidden });
      const key = at("alpha").findings[0]!.key;
      expect(at("alpha", [key]).findings).toEqual([]);
      expect(at("ALPHA", [key]).findings).toHaveLength(1);
    });
    it("keeps a run being played hidden until it grows by another whole length", () => {
      const at = (playedMin: number, hidden: string[] = []) => check([playing({ hltb100Min: 600 })], { pts: [pt({ active: true, playedMin })], hidden });
      const key = at(2000).findings[0]!.key;
      expect(at(2300, [key]).findings).toEqual([]);
      expect(at(2500, [key]).findings).toHaveLength(1);
    });
    it("has an empty default in the settings, and a bound", () => {
      const { dataCheck: _omit, ...old } = DEFAULT_SETTINGS;
      expect(settingsSchema.parse(old).dataCheck).toEqual({ hidden: [] });
      expect(settingsSchema.safeParse({ ...DEFAULT_SETTINGS, dataCheck: { hidden: Array.from({ length: 2001 }, (_, i) => `k${i}`) } }).success).toBe(false);
    });
  });

  it("is quick with 1,000 games", () => {
    const games = Array.from({ length: 1000 }, (_, i) => done({ id: i + 1, title: `Game ${i}`, platform: null, hltb100Min: 60 }));
    const pts = games.map((g) => pt({ id: g.id, gameId: g.id, playedMin: 600 }));
    const comps = games.map((g) => comp({ id: g.id, gameId: g.id, playthroughId: g.id }));
    const sessions = pts.flatMap((p) => Array.from({ length: 10 }, () => ({ playthroughId: p.id, playedOn: "2026-01-02" })));
    const t = performance.now();
    expect(check(games, { pts, comps, sessions }).findings).toHaveLength(2000);
    expect(performance.now() - t).toBeLessThan(1000);
  });
});
