import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, pickForTonight, playingSummary, playingTotals, settingsSchema, targetFromTimeLeft, TARGET_OVERRIDE_FIELD, type Game, type Playthrough, type TrackerData } from "../src/index.ts";

const row = (hoursLeftMin: number | null, onHold = false) => ({ hoursLeftMin, onHold });

describe("time left becomes an own target time", () => {
  it("target = played + time left", () => {
    expect(targetFromTimeLeft(180, 685)).toBe(865);
    expect(targetFromTimeLeft(0, 90)).toBe(90);
    expect(targetFromTimeLeft(120, 0)).toBe(120);
  });
  it("refuses a zero-length target", () => {
    expect(targetFromTimeLeft(0, 0)).toBeNull();
  });
  it("names the override field per target", () => {
    expect(TARGET_OVERRIDE_FIELD).toEqual({ Main: "hltbMain", "Main+Extra": "hltbExtra", "100%": "hltb100" });
  });
});

describe("header totals", () => {
  it("leave games on hold out of the time left and say how many are held", () => {
    const rows = [row(600), row(300), row(5000, true)];
    expect(playingTotals(rows)).toEqual({ active: 2, onHold: 1, leftMin: 900 });
    expect(playingSummary(rows, true)).toBe("2 games, 15h 00m left between them, 1 on hold");
  });
  it("only mentions the time left with progress on, and handles no games or only held ones", () => {
    expect(playingSummary([row(600), row(null)])).toBe("2 games");
    expect(playingSummary([row(600)])).toBe("1 game");
    expect(playingSummary([row(600)], true)).toBe("1 game, 10h 00m left between them");
    expect(playingSummary([])).toBe("Nothing on the go.");
    expect(playingSummary([row(60, true)])).toBe("0 games, 1 on hold");
  });
});

describe("settings: playing.showProgress", () => {
  it("defaults to off, and a saved showTimeLeft from before does not switch it on", () => {
    expect(DEFAULT_SETTINGS.playing).toEqual({ showProgress: false, pinnedGameId: null });
    const { playing: _p, ...old } = DEFAULT_SETTINGS;
    expect(settingsSchema.parse(old).playing.showProgress).toBe(false);
    expect(settingsSchema.parse({ ...old, playing: {} }).playing.showProgress).toBe(false);
    expect(settingsSchema.parse({ ...old, playing: { showTimeLeft: true, pinnedGameId: 4 } }).playing).toEqual({ showProgress: false, pinnedGameId: 4 });
    expect(settingsSchema.parse({ ...old, playing: { showProgress: true } }).playing.showProgress).toBe(true);
  });
});

describe("pick for tonight", () => {
  it("does not suggest a game on hold as one to continue", () => {
    const g = (id: number, title: string): Game =>
      ({ id, title, status: "playing", owned: true, tags: [], platform: null, hltbMainMin: 600, hltbExtraMin: null, hltb100Min: null, priority: null, releaseYear: null }) as unknown as Game;
    const p = (id: number, gameId: number, onHold: boolean): Playthrough =>
      ({ id, gameId, active: true, target: "Main", startedOn: "2026-12-01", onHold, clockStartMin: 0, playedMin: 60, currentArea: null, lastPlayedOn: "2026-12-10", notes: null, hltbMainMin: null, hltbExtraMin: null, hltb100Min: null }) as Playthrough;
    const data = { games: [g(1, "Active"), g(2, "Held")], playthroughs: [p(1, 1, false), p(2, 2, true)], completions: [], achievements: [], lookup: [], sessions: [] } as unknown as TrackerData;
    const picks = pickForTonight(data, DEFAULT_SETTINGS, "2026-12-15", { mode: "continue" });
    const titles = picks.map((x) => x.title);
    expect(titles).toContain("Active");
    expect(titles).not.toContain("Held");
  });
});
