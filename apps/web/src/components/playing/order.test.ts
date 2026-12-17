import { describe, expect, it } from "vitest";
import { quietNote } from "./parts.tsx";
import { continuePick, defaultPick, withSteamPlayed } from "./order.ts";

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
