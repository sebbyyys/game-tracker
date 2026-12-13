import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listGames } from "../src/services/index.ts";
import { testApp } from "./app-helpers.ts";

type T = Awaited<ReturnType<typeof testApp>>;
type Err = { error: { code: string; message: string } };
let t: T;

beforeEach(async () => {
  t = await testApp();
});
afterEach(async () => {
  await t.close();
});

const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("lookup API", () => {
  it("adds one item or a batch, filters by status, edits and deletes", async () => {
    const one = await t.api("/api/lookup", { method: "POST", json: { name: "Hollow Knight", notes: "metroidvania" } });
    expect(one.status).toBe(201);
    const o = await body(one);
    expect(o.result).toMatchObject({ name: "Hollow Knight", status: "Pending", notes: "metroidvania", gameId: null });

    const batch = await t.api("/api/lookup", { method: "POST", json: { items: [{ name: "Celeste" }, { name: "Tunic" }] } });
    expect(batch.status).toBe(201);
    const b = await body(batch);
    expect(b.result.map((i: { name: string }) => i.name)).toEqual(["Celeste", "Tunic"]);

    expect(await body(await t.api("/api/lookup"))).toHaveLength(3);
    const patched = await t.api(`/api/lookup/${b.result[0].id}`, { method: "PATCH", json: { status: "Not Found", hltbMainMin: "8h 30m" } });
    expect(patched.status).toBe(200);
    expect((await body(patched)).result).toMatchObject({ status: "Not Found", hltbMainMin: 510 });

    const pending = await body(await t.api("/api/lookup?status=Pending"));
    expect(pending.map((i: { name: string }) => i.name)).toEqual(["Hollow Knight", "Tunic"]);
    expect(await body(await t.api(`/api/lookup?status=${encodeURIComponent("Not Found")}`))).toHaveLength(1);

    expect((await t.api(`/api/lookup/${o.result.id}`, { method: "DELETE" })).status).toBe(200);
    expect(await body(await t.api("/api/lookup"))).toHaveLength(2);
  });

  it("validates with plain messages and 404s", async () => {
    const cases: [unknown, RegExp][] = [
      [{}, /Give a "name"/],
      [{ name: "  " }, /Name can't be empty/],
      [{ items: [] }, /at least one name/],
      [{ items: [{ notes: "x" }] }, /items, row 1, name is missing/],
    ];
    for (const [json, msg] of cases) {
      const r = await t.api("/api/lookup", { method: "POST", json });
      expect(r.status, JSON.stringify(json)).toBe(400);
      expect((await body<Err>(r)).error.message).toMatch(msg);
    }
    expect((await t.api("/api/lookup?status=Done")).status).toBe(400);
    const { result } = await body(await t.api("/api/lookup", { method: "POST", json: { name: "X" } }));
    const badFill = await t.api(`/api/lookup/${result.id}/fill`, { method: "POST", json: { main: "soon" } });
    expect(badFill.status).toBe(400);
    expect((await body<Err>(badFill)).error.code).toBe("validation");

    for (const [method, path, json] of [
      ["PATCH", "/api/lookup/999", { name: "Y" }],
      ["DELETE", "/api/lookup/999", undefined],
      ["POST", "/api/lookup/999/fill", { main: 60 }],
      ["POST", "/api/lookup/999/promote", {}],
    ] as const) {
      const r = await t.api(path, { method, json });
      expect(r.status, `${method} ${path}`).toBe(404);
      expect((await body<Err>(r)).error.message).toMatch(/lookup item doesn't exist/);
    }
  });

  it("fills times, promotes to the backlog, and marks a repeat as Duplicate", async () => {
    const { result: item } = await body(await t.api("/api/lookup", { method: "POST", json: { name: "hollow knight" } }));

    const fill = await t.api(`/api/lookup/${item.id}/fill`, {
      method: "POST",
      json: { main: "27h 30m", extra: 2550, completionist: "63:00", matchedAs: "Hollow Knight", matchPct: 98 },
    });
    expect(fill.status).toBe(200);
    expect((await body(fill)).result).toMatchObject({
      status: "Filled",
      hltbMainMin: 1650,
      hltbExtraMin: 2550,
      hltb100Min: 3780,
      matchedAs: "Hollow Knight",
      matchPct: 98,
    });

    const promote = await t.api(`/api/lookup/${item.id}/promote`, {
      method: "POST",
      json: { releaseYear: 2017, platform: "Linux", owned: true, priority: "High" },
    });
    expect(promote.status).toBe(200);
    const p = await body(promote);
    expect(p.activityId).toEqual(expect.any(Number));
    expect(p.result.duplicate).toBe(false);
    expect(p.result.game).toMatchObject({
      title: "Hollow Knight",
      status: "backlog",
      origin: "backlog",
      releaseYear: 2017,
      platform: "Linux",
      owned: true,
      priority: "High",
      hltbMainMin: 1650,
      addedOn: "2026-12-12",
    });
    expect(p.result.item).toMatchObject({ status: "Added", gameId: p.result.game.id });
    const backlog = await listGames(t.db, { status: "backlog" });
    expect(backlog.map((g) => g.title)).toEqual(["Hollow Knight"]);

    // Promoting the same item again is refused.
    const again = await t.api(`/api/lookup/${item.id}/promote`, { method: "POST", json: {} });
    expect(again.status).toBe(409);
    expect((await body<Err>(again)).error.message).toMatch(/already in the backlog/);

    // A second item with the same title becomes a Duplicate linked to the existing game.
    const { result: dup } = await body(await t.api("/api/lookup", { method: "POST", json: { name: "Hollow Knight" } }));
    const d = await body(await t.api(`/api/lookup/${dup.id}/promote`, { method: "POST" }));
    expect(d.result.duplicate).toBe(true);
    expect(d.result.game.id).toBe(p.result.game.id);
    expect(d.result.item).toMatchObject({ status: "Duplicate", gameId: p.result.game.id });
    expect(await listGames(t.db, { status: "backlog" })).toHaveLength(1);
    // Promoting the same duplicate again is refused instead of logging an empty, "undoable" activity.
    const dupAgain = await t.api(`/api/lookup/${dup.id}/promote`, { method: "POST" });
    expect(dupAgain.status).toBe(409);
    expect((await body(dupAgain)).error.message).toMatch(/already marked as a duplicate of Hollow Knight/);
  });

  it('marks an item "Not Found" without touching its times', async () => {
    const { result: item } = await body(await t.api("/api/lookup", { method: "POST", json: { name: "Obscure Game" } }));
    const r = await t.api(`/api/lookup/${item.id}/fill`, { method: "POST", json: { status: "Not Found", main: 60 } });
    expect(r.status).toBe(200);
    expect((await body(r)).result).toMatchObject({ status: "Not Found", hltbMainMin: null });
  });
});
