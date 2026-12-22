import { describe, expect, it } from "vitest";
import { applyBody, counts, defaultFilters, defaultSelection, filterRows, withKeys, type PlayniteRow } from "./review.ts";

const row = (title: string, o: Partial<PlayniteRow> = {}): PlayniteRow => ({
  key: title.toLowerCase(), title, sources: ["Steam"], steamAppId: null, playtimeMin: 0, status: null, finishedInPlaynite: false, playingInPlaynite: false,
  hidden: false, favorite: false, releaseYear: null, lastActivity: null, platform: "Linux", action: "backlog", playedBefore: false, match: null, fill: [], ...o,
});
const tracked = { gameId: 1, title: "Hades", how: "exact" as const, status: "completed" };
const rows = [
  row("Hades", { match: tracked }),
  row("Celeste"),
  row("Fortnite", { hidden: true, sources: ["Epic"] }),
  row("Stray", { sources: ["Epic"], finishedInPlaynite: true, lastActivity: "2022-07-24", playtimeMin: 330 }),
  row("Hollow Knight", { match: { ...tracked, gameId: 2, title: "Hollow Knight" }, fill: ["platform"], releaseYear: 2017 }),
];

describe("Playnite review helpers", () => {
  it("hides tracked games with nothing to fill by default, sorted by title", () => {
    expect(filterRows(rows, defaultFilters).map((r) => r.title)).toEqual(["Celeste", "Fortnite", "Hollow Knight", "Stray"]);
    expect(filterRows(rows, { ...defaultFilters, tracked: true }).map((r) => r.title)).toContain("Hades");
  });
  it("filters by library, search and hidden", () => {
    expect(filterRows(rows, { ...defaultFilters, library: "Epic" }).map((r) => r.title)).toEqual(["Fortnite", "Stray"]);
    expect(filterRows(rows, { ...defaultFilters, hidden: false }).map((r) => r.title)).not.toContain("Fortnite");
    expect(filterRows(rows, { ...defaultFilters, q: "cele" }).map((r) => r.title)).toEqual(["Celeste"]);
  });
  it("selects new visible games and fills by default, never hidden ones", () => {
    expect([...defaultSelection(rows)].sort()).toEqual(["celeste", "hollow knight", "stray"]);
  });
  it("builds the apply body: completed only when chosen, platform mode, no tracked-only rows", () => {
    const sel = new Set(["celeste", "stray", "hades", "hollow knight"]);
    const body = applyBody(rows, sel, new Map([["stray", "completed"]]), "suggested");
    expect(body.rows.map((r) => [r.title, r.action, r.platform])).toEqual([["Celeste", "backlog", "Linux"], ["Stray", "completed", "Linux"], ["Hollow Knight", "backlog", "Linux"]]);
    expect(body.rows[1]).toMatchObject({ completedOn: "2022-07-24", playtimeMin: 330 });
    expect(applyBody(rows, new Set(["celeste"]), new Map(), "").rows[0]!.platform).toBeNull();
    expect(applyBody(rows, new Set(["celeste"]), new Map(), "Windows").rows[0]!.platform).toBe("Windows");
    expect(counts(rows, sel)).toEqual({ add: 2, fill: 1 });
  });
  it("with a default platform, fills games you already have only from the file, and gives new ones without one the default", () => {
    const mixed = [row("Celeste", { platform: null }), row("Stray", { platform: "Windows" }), row("Hollow Knight", { match: tracked, fill: ["platform"], platform: "Windows" })];
    const all = new Set(["celeste", "stray", "hollow knight"]);
    const sent = (mode: string) => applyBody(mixed, all, new Map(), mode, "Linux").rows.map((r) => r.platform);
    expect(sent("Linux")).toEqual(["Linux", "Linux", "Windows"]);
    expect(sent("suggested")).toEqual(["Linux", "Windows", "Windows"]);
    expect(sent("")).toEqual([null, null, null]);
  });
  it("adds and removes keys", () => {
    expect([...withKeys(new Set(["a"]), ["b", "c"], true)]).toEqual(["a", "b", "c"]);
    expect([...withKeys(new Set(["a", "b"]), ["a"], false)]).toEqual(["b"]);
  });
});
