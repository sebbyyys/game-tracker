import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { planSeedImport } from "@gt/core/server";
import { applyImportPlan } from "../src/import/write.ts";
import { testApp } from "./app-helpers.ts";

const seed = JSON.parse(readFileSync(fileURLToPath(new URL("../../../fixtures/seed-data.json", import.meta.url)), "utf8"));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any;

describe("stats API on the seed data", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  beforeAll(async () => {
    t = await testApp();
    await applyImportPlan(t.db, planSeedImport(seed), { mode: "replace", includeSettings: true });
  });
  afterAll(async () => t.close());

  it("computes the dashboard tiles", async () => {
    const r = await t.api("/api/stats");
    expect(r.status).toBe(200);
    const d: J = await r.json();
    expect(d.today).toBe("2026-12-12");
    expect(d.tiles.backlog).toEqual({ value: 111, owned: 97, wishlist: 14 });
    expect(d.tiles.backlogMainMin.value).toBe(127133);
    expect(d.tiles.quickWins.value).toBe(28);
    expect(d.tiles.hoursLogged.value).toBe(9018);
    expect(d.tiles.doneInStatsYear.value).toBe(32);
    expect(d.goal.done).toBe(32);
    expect(d.completionsByMonth.months).toHaveLength(12);
    expect(d.scoreDistribution).toHaveLength(10);
    expect(d.upNext.length).toBeGreaterThan(0);
  });

  it("overrides the stats year and today for one request", async () => {
    const y: J = await (await t.api("/api/stats?year=2025")).json();
    expect(y.statsYear).toBe(2025);
    expect(y.tiles.doneInStatsYear.value).toBe(0);
    // The saved setting is untouched.
    const again: J = await (await t.api("/api/stats")).json();
    expect(again.tiles.doneInStatsYear.value).toBe(32);

    const td: J = await (await t.api("/api/stats?today=2027-01-05")).json();
    expect(td.today).toBe("2027-01-05");

    const bad = await t.api("/api/stats?year=abc");
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as J).error.code).toBe("validation");
    expect((await t.api("/api/stats?today=2026-13-45")).status).toBe(400);
  });

  it("serves the playing and completed views", async () => {
    const playing: J = await (await t.api("/api/views/playing")).json();
    const stats: J = await (await t.api("/api/stats")).json();
    expect(playing.rows.map((r: J) => r.row.playthroughId)).toEqual(stats.nowPlaying.map((r: J) => r.playthroughId));

    const completed: J = await (await t.api("/api/views/completed")).json();
    const dated = completed.rows.filter((r: J) => r.completion !== null).map((r: J) => r.completion.completedOn);
    expect([...dated].sort().reverse()).toEqual(dated);
    expect(completed.rows.every((r: J) => (r.completion === null) === (r.row === null))).toBe(true);
  });
});

describe("sidebar counts, game index and slim views", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  beforeAll(async () => {
    t = await testApp();
    await applyImportPlan(t.db, planSeedImport(seed), { mode: "replace", includeSettings: true });
  });
  afterAll(async () => t.close());

  it("GET /api/counts matches the dashboard tiles", async () => {
    const stats: J = await (await t.api("/api/stats")).json();
    const r = await t.api("/api/counts");
    expect(r.status).toBe(200);
    const c: J = await r.json();
    expect(c).toEqual({
      backlog: stats.tiles.backlog.value,
      playing: stats.tiles.nowPlaying.value,
      completed: stats.tiles.completedAllTime.value,
      lookupPending: (await (await t.api("/api/lookup?status=Pending")).json() as J[]).length,
      wishlist: (await (await t.api("/api/wishlist")).json() as J).items.length,
    });
    expect(c.backlog).toBe(111);
  });

  it("counts follow a lookup item and a deleted game", async () => {
    const before: J = await (await t.api("/api/counts")).json();
    await t.api("/api/lookup", { method: "POST", json: { name: "Counts probe" } });
    const after: J = await (await t.api("/api/counts")).json();
    expect(after.lookupPending).toBe(before.lookupPending + 1);
    const created: J = await (await t.api("/api/games", { method: "POST", json: { title: "Counts game" } })).json();
    expect(((await (await t.api("/api/counts")).json()) as J).backlog).toBe(before.backlog + 1);
    await t.api(`/api/games/${created.result.id}`, { method: "DELETE" });
    expect(((await (await t.api("/api/counts")).json()) as J).backlog).toBe(before.backlog);
  });

  it("GET /api/games/index lists every game with a few fields", async () => {
    const all = (await (await t.api("/api/games")).json()) as J[];
    const r = await t.api("/api/games/index");
    expect(r.status).toBe(200);
    const idx = (await r.json()) as J[];
    expect(idx).toHaveLength(all.length);
    expect(Object.keys(idx[0]!).sort()).toEqual(["artKinds", "artPrefs", "artStatus", "artVersion", "hltbMainMin", "id", "status", "steamAppId", "title"]);
    expect(idx.map((g) => g.id)).toEqual(all.map((g) => g.id));
    expect(JSON.stringify(idx).length).toBeLessThan(JSON.stringify(all).length / 2);
    // "index" is not an id.
    expect((await t.api("/api/games/index")).status).toBe(200);
  });

  it("views carry slim games and no duplicated row fields", async () => {
    const v: J = await (await t.api("/api/views/backlog")).json();
    const { game, row } = v.rows[0];
    for (const k of ["genre", "notes", "backloggdUrl", "hltbUrl", "hltbExtraMin", "origin", "addedOn"]) expect(game).not.toHaveProperty(k);
    for (const k of ["title", "priority", "hltbMainMin", "hltbExtraMin", "hltb100Min"]) expect(row).not.toHaveProperty(k);
    expect(game).toMatchObject({ id: row.gameId, status: "backlog" });
    expect(row).toHaveProperty("pickRank");
    const c: J = await (await t.api("/api/views/completed")).json();
    expect(c.rows[0].game).not.toHaveProperty("notes");
    // The full list and the detail keep every field.
    const full: J = await (await t.api(`/api/games/${game.id}`)).json();
    expect(full.game).toHaveProperty("notes");
    expect(((await (await t.api("/api/games")).json()) as J[])[0]).toHaveProperty("genre");
  });
});
