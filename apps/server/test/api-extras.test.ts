import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testApp } from "./app-helpers.ts";

let t: Awaited<ReturnType<typeof testApp>>;
beforeEach(async () => {
  t = await testApp();
});
afterEach(async () => {
  await t.close();
});
const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any
const add = async (json: object) => (await body(await t.api("/api/games", { method: "POST", json }))).result;

describe("tags", () => {
  it("sets, bulk-edits, lists, filters, renames (merging) and removes tags, all undoable", async () => {
    const a = await add({ title: "Hades", tags: ["Roguelike", " co-op ", "ROGUELIKE"] });
    expect(a.tags).toEqual(["Roguelike", "co-op"]);
    const b = await add({ title: "Celeste" });
    const c = await add({ title: "Tunic", tags: ["cozy"] });

    const bulk = await t.api("/api/games/bulk", { method: "POST", json: { ids: [a.id, b.id], patch: { addTags: ["Comfort"], removeTags: ["CO-OP"] } } });
    expect(bulk.status).toBe(200);
    const bulkBody = await body(bulk);
    expect(bulkBody.result.map((g: { tags: string[] }) => g.tags)).toEqual([["Roguelike", "Comfort"], ["Comfort"]]);

    expect(await body(await t.api("/api/tags"))).toEqual([
      { name: "Comfort", count: 2 },
      { name: "cozy", count: 1 },
      { name: "Roguelike", count: 1 },
    ]);
    expect((await body(await t.api("/api/games?tag=comfort"))).map((g: { title: string }) => g.title)).toEqual(["Celeste", "Hades"]);

    // Merge "cozy" into "comfort": Tunic gets "comfort" (the spelling you typed), no duplicates anywhere.
    const merged = await t.api("/api/tags/rename", { method: "POST", json: { from: "cozy", to: "Comfort" } });
    expect((await body(merged)).result).toEqual({ games: 1 });
    expect(await body(await t.api("/api/tags"))).toEqual([{ name: "Comfort", count: 3 }, { name: "Roguelike", count: 1 }]);

    const removed = await body(await t.api("/api/tags/remove", { method: "POST", json: { name: "comfort" } }));
    expect(removed.result).toEqual({ games: 3 });
    expect(await body(await t.api("/api/tags"))).toEqual([{ name: "Roguelike", count: 1 }]);
    expect((await t.api(`/api/activity/${removed.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect((await body(await t.api(`/api/games/${c.id}`))).game.tags).toEqual(["Comfort"]);

    expect((await t.api("/api/tags/remove", { method: "POST", json: { name: "nope" } })).status).toBe(404);
    const bad = await t.api(`/api/games/${a.id}`, { method: "PATCH", json: { tags: ["x".repeat(40)] } });
    expect(bad.status).toBe(400);
    expect((await body(bad)).error.message).toMatch(/32 characters/);
    // The rename touched only Tunic and the removal was undone, so the bulk edit can still be undone.
    expect((await t.api(`/api/activity/${bulkBody.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect((await body(await t.api(`/api/games/${a.id}`))).game.tags).toEqual(["Roguelike", "co-op"]);
    expect((await body(await t.api(`/api/games/${b.id}`))).game.tags).toEqual([]);
  });
});

describe("activity log", () => {
  it("filters by text, kind and source, and exports CSV safely", async () => {
    await add({ title: "=HYPERLINK(\"x\")" });
    await add({ title: "Celeste, the game" });
    await t.api("/api/lookup", { method: "POST", json: { name: "Tunic" } });
    const all = await body(await t.api("/api/activity"));
    expect(all.items.length).toBe(3);
    expect((await body(await t.api("/api/activity?area=game"))).items).toHaveLength(2);
    expect((await body(await t.api("/api/activity?area=lookup"))).items).toHaveLength(1);
    expect((await body(await t.api("/api/activity?q=celeste"))).items.map((i: { summary: string }) => i.summary)).toEqual(["Added Celeste, the game to the backlog"]);
    expect((await body(await t.api("/api/activity?source=ui"))).items).toHaveLength(0); // the test client is "api"
    expect((await body(await t.api("/api/activity?from=2000-01-01&to=2000-12-31"))).items).toHaveLength(0);
    expect((await body(await t.api("/api/activity?q=100%25"))).items).toHaveLength(0); // % is literal

    const csv = await t.api("/api/activity/export.csv?area=game");
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("content-disposition")).toContain("game-tracker-activity-2026-12-12.csv");
    const lines = (await csv.text()).trimEnd().split("\r\n");
    expect(lines[0]).toBe("id,time,time_utc,action,summary,source,undone");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('"Added Celeste, the game to the backlog"');
    expect(lines[2]).toContain(`"Added =HYPERLINK(""x"") to the backlog"`);
    expect(lines[2]).not.toMatch(/,=HYPERLINK/);
  });
});

describe("sessions, pick and wrapped", () => {
  it("lists sessions, suggests tonight's game and builds the year", async () => {
    const g = await add({ title: "Hollow Knight", hltbMainMin: "26h", releaseYear: 2017 });
    await add({ title: "Short Gem", hltbMainMin: "1h 30m", priority: "High" });
    await t.api(`/api/games/${g.id}/start`, { method: "POST", json: { target: "Main", startedOn: "2026-12-01" } });
    const ptId = (await body(await t.api(`/api/games/${g.id}`))).playthroughs[0].id;
    for (const [playedOn, duration] of [["2026-12-09", "1h"], ["2026-12-10", "2h 30m"], ["2026-12-11", "45m"]]) {
      expect((await t.api(`/api/playthroughs/${ptId}/sessions`, { method: "POST", json: { duration, playedOn } })).status).toBe(200);
    }

    const sessions = await body(await t.api("/api/sessions"));
    expect(sessions.map((s: { playedOn: string; minutes: number; title: string }) => [s.playedOn, s.minutes, s.title])).toEqual([
      ["2026-12-11", 45, "Hollow Knight"],
      ["2026-12-10", 150, "Hollow Knight"],
      ["2026-12-09", 60, "Hollow Knight"],
    ]);
    expect(await body(await t.api("/api/sessions?from=2026-12-10&to=2026-12-10"))).toHaveLength(1);

    const picks = await body(await t.api("/api/pick?minutes=2h"));
    expect(picks[0]).toMatchObject({ title: "Short Gem", kind: "new", fitsTonight: true });
    expect(picks[1]).toMatchObject({ title: "Hollow Knight", kind: "continue" });
    expect((await t.api("/api/pick?minutes=lots")).status).toBe(400);
    expect(await body(await t.api("/api/pick?minutes=120"))).toEqual(picks); // bare number = minutes

    expect(await body(await t.api("/api/wrapped"))).toEqual({ years: [2026], current: 2026 });
    const w = await body(await t.api("/api/wrapped/2026"));
    expect(w.sessions).toMatchObject({ count: 3, minutes: 255, daysPlayed: 3, longestStreak: { days: 3, from: "2026-12-09", to: "2026-12-11" } });
    expect(w.sessions.topGames).toEqual([{ gameId: g.id, title: "Hollow Knight", minutes: 255 }]);
    expect((await t.api("/api/wrapped/1800")).status).toBe(400);
  });
});
