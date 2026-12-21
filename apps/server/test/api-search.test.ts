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
});
