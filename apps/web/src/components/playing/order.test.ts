import { describe, expect, it } from "vitest";
import { quietNote } from "./parts.tsx";
import { continuePick, defaultPick, pickTop, sortOptions, sortPlaying, usableSort, withSteamPlayed } from "./order.ts";

describe("continuePick", () => {
  it("takes the most recently played, else the first", () => {
    const a = { row: { lastPlayedOn: "2026-12-01" } }, b = { row: { lastPlayedOn: "2026-12-10" } }, c = { row: { lastPlayedOn: null } };
    expect(continuePick([a, b, c])).toBe(b);
    expect(continuePick([c, { row: { lastPlayedOn: null } }])).toBe(c);
    expect(continuePick([])).toBeUndefined();
  });
});

describe("defaultPick", () => {
  const mk = (gameId: number, lastPlayedOn: string | null) => ({ row: { gameId, lastPlayedOn } });
  const a = mk(1, "2026-12-01"), b = mk(2, "2026-12-10"), c = mk(3, null);
  it("takes the pinned game when it is on the list", () => {
    expect(defaultPick([a, b, c], 3)).toBe(c);
    expect(defaultPick([a, b, c], 1)).toBe(a);
  });
  it("falls back to the most recently played when nothing is pinned or the pin is gone", () => {
    expect(defaultPick([a, b, c], null)).toBe(b);
    expect(defaultPick([a, b, c], 99)).toBe(b);
    expect(defaultPick([], 1)).toBeUndefined();
  });
});

describe("pickTop", () => {
  const mk = (gameId: number, lastPlayedOn: string | null, onHold = false) => ({ row: { gameId, lastPlayedOn, onHold } });
  const a = mk(1, "2026-12-01"), b = mk(2, "2026-12-10"), held = mk(3, "2026-12-20", true);
  it("takes the one brought up, then the pinned one, then the most recently played that isn't on hold", () => {
    expect(pickTop([a, b, held], 1, 2)).toBe(a);
    expect(pickTop([a, b, held], null, 1)).toBe(a);
    expect(pickTop([a, b, held], null, null)).toBe(b);
  });
  it("shows a pinned or chosen game even when it is on hold", () => {
    expect(pickTop([a, b, held], null, 3)).toBe(held);
    expect(pickTop([a, b, held], 3, 1)).toBe(held);
  });
  it("falls back when the chosen or pinned game has left the list", () => {
    expect(pickTop([a, b], 9, 3)).toBe(b);
    expect(pickTop([held], null, null)).toBe(held);
    expect(pickTop([], 1, 2)).toBeUndefined();
  });
});

describe("withSteamPlayed and quietNote", () => {
  const base = { playthroughId: 1, onHold: false, lastPlayedOn: null as string | null, daysSincePlayed: null as number | null, daysActive: 61 as number | null };
  const mk = (steam: string | null, row = {}) => ({ game: { steamLastPlayedOn: steam }, row: { ...base, ...row } });
  it("uses Steam's date when it is newer than the last session or there is none", () => {
    expect(withSteamPlayed(mk("2026-12-14"), "2026-12-16").row).toMatchObject({ lastPlayedOn: "2026-12-14", daysSincePlayed: 2 });
    expect(withSteamPlayed(mk("2026-12-14", { lastPlayedOn: "2026-12-01", daysSincePlayed: 15 }), "2026-12-16").row.daysSincePlayed).toBe(2);
  });
  it("keeps the logged date when it is newer, and does nothing without Steam", () => {
    const a = mk("2026-12-01", { lastPlayedOn: "2026-12-10", daysSincePlayed: 6 });
    expect(withSteamPlayed(a, "2026-12-16")).toBe(a);
    const b = mk(null);
    expect(withSteamPlayed(b, "2026-12-16")).toBe(b);
  });
  it("warns from the most recent of played and started, and not at all when nothing is known", () => {
    expect(quietNote(mk(null).row as never)).toBe("Not played in 61 days");
    expect(quietNote(withSteamPlayed(mk("2026-12-14"), "2026-12-16").row as never)).toBeNull();
    expect(quietNote(mk(null, { daysActive: 5 }).row as never)).toBeNull();
    expect(quietNote(mk(null, { daysActive: null }).row as never)).toBeNull();
    expect(quietNote(mk(null, { onHold: true }).row as never)).toBeNull();
  });
});

describe("sorting with progress towards game length on and off", () => {
  const mk = (title: string, hoursLeftMin: number, progress: number) => ({ row: { title, lastPlayedOn: "2026-12-10", hoursLeftMin, progress } }) as never;
  const rows = [mk("Alpha", 600, 0.1), mk("Beta", 30, 0.9)];
  const titles = (on: boolean) => sortPlaying(rows, "recent", on).map((i) => i.row.title);
  it("breaks a tie on the day by what is closest to done only with progress on", () => {
    expect(titles(true)).toEqual(["Beta", "Alpha"]);
    expect(titles(false)).toEqual(["Alpha", "Beta"]);
  });
  it("offers no order by time left with progress off, and reads a saved one as recently played", () => {
    expect(sortOptions(false).map((s) => s.value)).toEqual(["recent", "title"]);
    expect(sortOptions(true).map((s) => s.value)).toEqual(["recent", "left", "progress", "title"]);
    expect(usableSort("left", false)).toBe("recent");
    expect(usableSort("progress", false)).toBe("recent");
    expect(usableSort("left", true)).toBe("left");
    expect(usableSort("title", false)).toBe("title");
  });
});
