import { describe, expect, it } from "vitest";
import type { Achievement } from "../../lib/types.ts";
import type { PlayingItem } from "../playing/parts.tsx";
import { lastSession, nextAchievement, steamSynced } from "./leftOff.ts";
import { switchChoices } from "./useGameSwitch.ts";

const ach = (id: number, o: Partial<Achievement> = {}): Achievement => ({ id, name: `A${id}`, status: "Locked", hidden: false, target: false, targetedAt: null, unlockedOn: null, rarityPct: null, description: null, ...o }) as Achievement;

describe("lastSession", () => {
  const s = [{ playedOn: "2026-12-20", minutes: 30 }, { playedOn: "2026-12-20", minutes: 45 }, { playedOn: "2026-12-01", minutes: 600 }];
  it("adds up the last logged day", () => expect(lastSession(s, "2026-12-20")).toEqual({ on: "2026-12-20", minutes: 75 }));
  it("takes a newer Steam date without a length", () => expect(lastSession(s, "2026-12-21")).toEqual({ on: "2026-12-21", minutes: null }));
  it("is empty when never played", () => expect(lastSession([], null)).toBeNull());
});

describe("nextAchievement", () => {
  it("takes the first locked target, even a hidden one", () => {
    const list = [ach(1, { rarityPct: 90 }), ach(2, { target: true, targetedAt: "2026-02-01" }), ach(3, { target: true, targetedAt: "2026-01-01", hidden: true })];
    expect(nextAchievement(list)).toMatchObject({ kind: "next", going: true, a: { id: 3 } });
  });
  it("else the most common locked one that is not hidden", () => {
    const list = [ach(1, { rarityPct: 90, hidden: true }), ach(2, { rarityPct: 20 }), ach(3, { rarityPct: 60 }), ach(4, { rarityPct: 99, status: "Unlocked" })];
    expect(nextAchievement(list)).toMatchObject({ kind: "next", going: false, a: { id: 3 } });
  });
  it("says when there is nothing to suggest", () => {
    expect(nextAchievement([])).toEqual({ kind: "none" });
    expect(nextAchievement([ach(1, { status: "Unlocked" })])).toEqual({ kind: "done" });
    expect(nextAchievement([ach(1, { hidden: true }), ach(2, { status: "Unlocked" })])).toEqual({ kind: "hidden", left: 1 });
  });
});

describe("steamSynced", () => {
  const base = { source: "logged" as const, game: { steamAppId: 10, steamPlaytimeSyncedAt: "2026-12-22T10:00:00Z" }, mode: "ask" as const, configured: true };
  it("is true for a linked game Steam has read", () => expect(steamSynced(base)).toBe(true));
  it("is false without Steam set up, with sync off, or for a game Steam doesn't report", () => {
    expect(steamSynced({ ...base, configured: false })).toBe(false);
    expect(steamSynced({ ...base, mode: "off" })).toBe(false);
    expect(steamSynced({ ...base, game: { steamAppId: null, steamPlaytimeSyncedAt: null } })).toBe(false);
    expect(steamSynced({ ...base, game: { steamAppId: 10, steamPlaytimeSyncedAt: null } })).toBe(false);
  });
});

describe("switchChoices", () => {
  const item = (gameId: number, lastPlayedOn: string | null, onHold = false) =>
    ({ game: { steamLastPlayedOn: null }, row: { gameId, lastPlayedOn, onHold, title: `G${gameId}`, hoursLeftMin: null } }) as unknown as PlayingItem;
  const rows = [item(1, "2026-12-01"), item(2, "2026-12-20"), item(3, "2026-12-21", true), item(4, null), item(5, "2026-12-10"), item(6, "2026-12-15"), item(7, "2026-11-01")];
  const ids = (hero?: PlayingItem) => switchChoices(rows, hero, "2026-12-22", false).map((i) => i.row.gameId);
  it("lists five, last played first, on hold last", () => expect(ids()).toEqual([2, 6, 5, 1, 7]));
  it("keeps the order when the shown game is one of them", () => expect(ids(rows[0])).toEqual([2, 6, 5, 1, 7]));
  it("always includes the shown game", () => expect(ids(rows[3])).toEqual([2, 6, 5, 1, 4]));
});
