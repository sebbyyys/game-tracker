import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

describe("activity API", () => {
  it("lists newest first and pages with before/nextBefore", async () => {
    for (const name of ["A", "B", "C"]) await t.api("/api/lookup", { method: "POST", json: { name } });
    const first = await body(await t.api("/api/activity?limit=2"));
    expect(first.items.map((i: { summary: string }) => i.summary)).toEqual(["Added C to the lookup list", "Added B to the lookup list"]);
    expect(first.items[0]).toMatchObject({ action: "lookup.create", source: "api", undoneAt: null, undoable: true });
    expect(first.nextBefore).toBe(first.items[1].id);
    const second = await body(await t.api(`/api/activity?limit=2&before=${first.nextBefore}`));
    expect(second.items.map((i: { summary: string }) => i.summary)).toEqual(["Added A to the lookup list"]);
    expect(second.nextBefore).toBeNull();

    for (const q of ["limit=0", "limit=201", "before=abc"]) expect((await t.api(`/api/activity?${q}`)).status, q).toBe(400);
  });

  it("undoes a lookup delete, refuses a second undo, and 404s unknown ids", async () => {
    const { result: item } = await body(await t.api("/api/lookup", { method: "POST", json: { name: "Outer Wilds", notes: "no spoilers" } }));
    const del = await body(await t.api(`/api/lookup/${item.id}`, { method: "DELETE" }));
    expect(await body(await t.api("/api/lookup"))).toEqual([]);

    const u = await t.api(`/api/activity/${del.activityId}/undo`, { method: "POST" });
    expect(u.status).toBe(200);
    const ub = await body(u);
    expect(ub.result).toMatchObject({ undoneActivityId: del.activityId, action: "lookup.delete" });
    expect(ub.activityId).toEqual(expect.any(Number));
    expect(await body(await t.api("/api/lookup"))).toEqual([item]);

    const twice = await t.api(`/api/activity/${del.activityId}/undo`, { method: "POST" });
    expect(twice.status).toBe(409);
    const e = await body<Err>(twice);
    expect(e.error.code).toBe("conflict");
    expect(e.error.message).toBe("This change was already undone.");

    const list = await body(await t.api("/api/activity"));
    expect(list.items.find((i: { id: number }) => i.id === del.activityId)).toMatchObject({ undoable: false, undoneAt: expect.any(String) });

    expect((await t.api("/api/activity/9999/undo", { method: "POST" })).status).toBe(404);
  });

  it("refuses to undo a change that later changes depend on", async () => {
    const { result: item, activityId } = await body(await t.api("/api/lookup", { method: "POST", json: { name: "Tunic" } }));
    await t.api(`/api/lookup/${item.id}`, { method: "PATCH", json: { notes: "fox" } });
    const r = await t.api(`/api/activity/${activityId}/undo`, { method: "POST" });
    expect(r.status).toBe(409);
    expect((await body<Err>(r)).error.message).toMatch(/Undo that one first/);
  });
});
