import { describe, expect, it } from "vitest";
import { describeAchievementRun, describeAllSync, describeFinishSync, describeGameSync, finishHours, finishMinutes, type GameSteamSync } from "./steam-sync.ts";

function result(over: Partial<GameSteamSync> = {}, play: Partial<GameSteamSync["playtime"]> = {}): GameSteamSync {
  return {
    gameId: 1,
    title: "Hades",
    playtime: { state: "unchanged", addedMin: 0, steamMin: 760, message: null, ...play },
    achievements: { added: 0, unlocked: 0, total: 40, unlockedTotal: 31 },
    achievementsMessage: null,
    details: { state: "unchanged", filled: [], message: null },
    playedMin: 760,
    clockStartMin: 0,
    runMin: 760,
    startedOn: "2026-12-01",
    activityIds: [],
    ...over,
  };
}

describe("what a game's sync says", () => {
  it("sums up what changed", () => {
    const r = result({ achievements: { added: 0, unlocked: 3, total: 40, unlockedTotal: 31 } }, { state: "added", addedMin: 80 });
    expect(describeGameSync(r)).toEqual({ message: "Synced Hades: 1h 20m added, 3 achievements unlocked." });
    expect(describeGameSync(result({ achievements: { added: 40, unlocked: 1, total: 40, unlockedTotal: 1 }, details: { state: "filled", filled: ["genre"], message: null } })).message).toBe(
      "Synced Hades: 40 achievements added, 1 unlocked, details filled in.",
    );
  });

  it("says when there is nothing new, and why no time was added", () => {
    expect(describeGameSync(result()).message).toBe("Hades is already up to date.");
    expect(describeGameSync(result({}, { state: "off" })).message).toBe("Hades is already up to date. Play time from Steam is off in Settings.");
    expect(describeGameSync(result({}, { state: "other-source" })).message).toBe("Hades is already up to date. Its play time comes from another launcher.");
    expect(describeGameSync(result({}, { state: "not-in-library", steamMin: null })).message).toContain("isn't in your Steam library");
  });

  it("says what failed, once for one reason", () => {
    const why = "Steam answered 500. Try again later.";
    const both = result({ achievements: null, achievementsMessage: why }, { state: "failed", message: why });
    expect(describeGameSync(both)).toEqual({ message: `Couldn't get play time and achievements for Hades. ${why}`, tone: "error" });
    const one = result({ achievements: null, achievementsMessage: "Couldn't sync achievements from Steam." }, { state: "added", addedMin: 60 });
    expect(describeGameSync(one)).toEqual({ message: "Synced Hades: 1h 00m added. Couldn't get achievements." });
  });
});

describe("what syncing everything says", () => {
  const play = { configured: true, playtime: { lastRunAt: null, lastError: null, addedMin: 130 }, wishlist: { lastRunAt: null, lastError: null, added: 1 } };
  const ach = { at: "2026-12-12T12:00:00Z", games: 4, added: 0, unlocked: 3, stoppedBecause: null };
  const none = { ...play, playtime: { ...play.playtime, addedMin: 0 }, wishlist: { ...play.wishlist, added: 0 } };

  it("doesn't say up to date while games are still being read", () => {
    const run = { at: "", games: 0, added: 0, unlocked: 0, stoppedBecause: null };
    expect(describeAchievementRun(run)).toEqual({ message: "Everything is up to date." });
    expect(describeAchievementRun({ ...run, queued: 12 })).toEqual({ message: "Reading 12 more games. Their full lists show up here in a few minutes." });
    expect(describeAchievementRun({ ...run, games: 2, unlocked: 3, queued: 1 }).message).toBe("Synced 2 games: 3 unlocked. Reading 1 more game. Its full list shows up here in a few minutes.");
    expect(describeAchievementRun({ ...run, stoppedBecause: "A sync is already running." })).toEqual({ message: "A sync is already running.", tone: "error" });
    expect(describeAllSync("Steam is busy.", { ...run, queued: 3 }).message).toContain("Reading 3 more games. Their full lists show up on Achievements in a few minutes.");
  });

  it("sums up, or says all is up to date", () => {
    expect(describeAllSync(play, ach).message).toBe("Synced with Steam: 2h 10m of play time added, 3 achievements unlocked, 1 game added to your wishlist.");
    expect(describeAllSync(none, { ...ach, unlocked: 0 })).toEqual({ message: "Everything is up to date with Steam." });
  });

  it("says which part didn't work", () => {
    expect(describeAllSync("No network.", "No network.")).toEqual({ message: "Couldn't get play time and achievements. No network.", tone: "error" });
    expect(describeAllSync(play, { ...ach, unlocked: 0, stoppedBecause: "A sync is already running." }).message).toContain("Couldn't get achievements. A sync is already running.");
  });
});

describe("the finish window's hours", () => {
  it("uses the rule the window prefills with", () => {
    const later = result({ playedMin: 900, clockStartMin: 600, runMin: 320 });
    expect(finishMinutes(later, true)).toBe(320);
    expect(finishMinutes(later, false)).toBe(300);
    expect(finishMinutes(result({ playedMin: null, runMin: null }), false)).toBeNull();
  });

  it("fills an untouched field with the fresh number", () => {
    expect(finishHours({ touched: false, current: 700, fresh: 760, steamMin: 760 })).toEqual({ fill: 760, offer: null });
    expect(finishHours({ touched: false, current: 760, fresh: 760, steamMin: 760 })).toEqual({ fill: null, offer: null });
  });

  it("keeps what you typed and offers Steam's beside it", () => {
    expect(finishHours({ touched: true, current: 600, fresh: 760, steamMin: 760 })).toEqual({ fill: null, offer: 760 });
    expect(finishHours({ touched: true, current: 760, fresh: 760, steamMin: 760 })).toEqual({ fill: null, offer: null });
  });

  it("only offers Steam's total when there is no run, and nothing without an answer", () => {
    expect(finishHours({ touched: false, current: null, fresh: null, steamMin: 760 })).toEqual({ fill: null, offer: 760 });
    expect(finishHours({ touched: false, current: 700, fresh: null, steamMin: null })).toEqual({ fill: null, offer: null });
  });

  it("sums up the sync in one line", () => {
    expect(describeFinishSync(result(), 760)).toEqual({ message: "Up to date with Steam: 12h 40m played, 31 of 40 achievements.", bad: false });
    const failed = describeFinishSync(result({}, { state: "failed", message: "Steam is busy." }), null);
    expect(failed).toEqual({ message: "Couldn't get your play time from Steam. Steam is busy. Up to date: 31 of 40 achievements.", bad: true });
    expect(describeFinishSync(result({ achievements: null }, { state: "off", steamMin: null }), null).message).toBe("Up to date with Steam. Play time from Steam is off in Settings.");
  });
});
