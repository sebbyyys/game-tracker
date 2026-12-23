import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testApp } from "./app-helpers.ts";

type T = Awaited<ReturnType<typeof testApp>>;
let t: T;
beforeEach(async () => {
  t = await testApp();
});
afterEach(async () => {
  await t.close();
});

const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("search extras", () => {
  it("finds achievements and named runs, leaves out deleted games and wildcards", async () => {
    const { result: g } = await body(await t.api("/api/games", { method: "POST", json: { title: "Hades", status: "playing" } }));
    const detail = await body(await t.api(`/api/games/${g.id}`));
    await t.api(`/api/playthroughs/${detail.playthroughs[0].id}`, { method: "PATCH", json: { name: "Heat 32 run" } });
    await t.api("/api/achievements", { method: "POST", json: { gameId: g.id, name: "Escaped the Underworld" } });
    const { result: dead } = await body(await t.api("/api/games", { method: "POST", json: { title: "Gone", status: "playing" } }));
    await t.api("/api/achievements", { method: "POST", json: { gameId: dead.id, name: "Escaped nothing" } });
    await t.api(`/api/games/${dead.id}`, { method: "DELETE" });

    const r = await body(await t.api("/api/search/extras?q=escaped"));
    expect(r.achievements).toEqual([{ id: expect.any(Number), gameId: g.id, gameTitle: "Hades", name: "Escaped the Underworld" }]);
    expect(r.runs).toEqual([]);
    const runs = await body(await t.api("/api/search/extras?q=heat"));
    expect(runs.runs).toEqual([{ playthroughId: detail.playthroughs[0].id, gameId: g.id, gameTitle: "Hades", name: "Heat 32 run" }]);
    expect((await body(await t.api("/api/search/extras?q=%25%25"))).achievements).toEqual([]);
    expect((await t.api("/api/search/extras?q=a")).status).toBe(400);
  });

  it("returns 8 of each by default, more on request, and says how many there are", async () => {
    const { result: g } = await body(await t.api("/api/games", { method: "POST", json: { title: "Hades", status: "playing" } }));
    for (let i = 10; i < 21; i++) await t.api("/api/achievements", { method: "POST", json: { gameId: g.id, name: `A boss down ${i}` } });
    await t.api("/api/achievements", { method: "POST", json: { gameId: g.id, name: "Boss rush", status: "Locked" } });

    const r = await body(await t.api("/api/search/extras?q=boss"));
    expect(r.achievements).toHaveLength(8);
    expect(r.achievementsTotal).toBe(12);
    expect(r.runsTotal).toBe(0);
    // A name that starts with the text comes before those that only contain it.
    expect(r.achievements[0].name).toBe("Boss rush");
    expect(Object.keys(r.achievements[0]).sort()).toEqual(["gameId", "gameTitle", "id", "name"]);

    const all = await body(await t.api("/api/search/extras?q=boss&limit=200"));
    expect(all.achievements).toHaveLength(12);
    expect(all.achievementsTotal).toBe(12);
    expect((await t.api("/api/search/extras?q=boss&limit=201")).status).toBe(400);
    expect((await t.api("/api/search/extras?q=boss&limit=0")).status).toBe(400);
  });
});
