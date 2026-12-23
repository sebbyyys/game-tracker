import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { games } from "../src/db/schema.ts";
import { testApp } from "./app-helpers.ts";

type App = Awaited<ReturnType<typeof testApp>>;
const apps: App[] = [];
afterEach(async () => {
  for (const t of apps.splice(0)) await t.close();
});
async function fresh(env?: Parameters<typeof testApp>[0]) {
  const t = await testApp(env);
  apps.push(t);
  return t;
}
const json = async (r: Response) => (await r.json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any

async function add(t: App, title: string, over: Partial<typeof games.$inferInsert> = {}) {
  const made = await json(await t.api("/api/games", { method: "POST", json: { title }, headers: { "x-gt-client": "1" } }));
  if (Object.keys(over).length) await t.db.update(games).set(over).where(eq(games.id, made.result.id));
  return made.result.id as number;
}
const titles = (group: { games: { title: string }[] }) => group.games.map((g) => g.title);

describe("GET /api/games/{id}/related", () => {
  it("lists the series and the developer's other games, with what a row needs", async () => {
    const t = await fresh();
    const me = await add(t, "Zz Quest", { series: ["Zz Saga"], developers: ["Zz Studio Ltd"] });
    await add(t, "Zz Quest II", { releaseYear: 2021, status: "completed" });
    await add(t, "Zz Elsewhere", { series: ["zz saga"], owned: false });
    await add(t, "Zz Other Thing", { developers: ["Zz Studio"], status: "playing" });
    await add(t, "Zz Unrelated", { developers: ["Zz Nobody"] });
    const gone = await add(t, "Zz Quest III", { developers: ["Zz Studio"] });
    await t.db.update(games).set({ deletedAt: new Date() }).where(eq(games.id, gone));

    const r = await t.api(`/api/games/${me}/related`);
    expect(r.status).toBe(200);
    const body = await json(r);
    expect(body.series).toMatchObject({ name: "Zz Saga", total: 2 });
    expect(titles(body.series)).toEqual(["Zz Elsewhere", "Zz Quest II"]);
    expect(body.developer).toMatchObject({ name: "Zz Studio", total: 1 });
    expect(titles(body.developer)).toEqual(["Zz Other Thing"]);
    expect(body.series.games[0]).toEqual({ id: expect.any(Number), title: "Zz Elsewhere", status: "backlog", owned: false, releaseYear: null, steamAppId: null, artVersion: 0, artKinds: [], artPrefs: null });
    expect((await t.api(`/api/games/${gone}/related`)).status).toBe(404);
    expect((await t.api(`/api/games/999999/related`)).status).toBe(404);
  });

  it("returns six of a group and the total, and more with a limit", async () => {
    const t = await fresh();
    const me = await add(t, "Zz Long", { series: ["Zz Saga"] });
    for (let i = 1; i <= 8; i++) await add(t, `Zz Long ${i}`);
    const six = await json(await t.api(`/api/games/${me}/related`));
    expect(six.series.total).toBe(8);
    expect(six.series.games).toHaveLength(6);
    expect(six.developer).toEqual({ name: null, total: 0, games: [] });
    const all = await json(await t.api(`/api/games/${me}/related?limit=8`));
    expect(all.series.games).toHaveLength(8);
    expect((await t.api(`/api/games/${me}/related?limit=0`)).status).toBe(400);
    expect((await t.api(`/api/games/${me}/related?limit=501`)).status).toBe(400);
  });

  it("needs signing in like the other game routes, and is documented", async () => {
    const t = await fresh();
    const me = await add(t, "Zz Alone");
    expect((await t.app.request(`/api/games/${me}/related`)).status).toBe((await t.app.request(`/api/games/${me}`)).status);
    expect((await t.app.request(`/api/games/${me}/related`)).status).toBe(401);
    const doc = await json(await t.app.request("/api/openapi.json"));
    expect(doc.paths["/api/games/{id}/related"].get.tags).toEqual(["Games"]);
    expect(Object.keys(doc.components.schemas)).toEqual(expect.arrayContaining(["RelatedGames", "RelatedGame"]));
  });
});
