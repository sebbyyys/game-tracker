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

describe("run events", () => {
  it("lists shelve and resume from the change log, and skips undone ones", async () => {
    const { result: g } = await body(await t.api("/api/games", { method: "POST", json: { title: "Hollow Knight", status: "backlog" } }));
    const post = (path: string, json: unknown) => t.api(`/api/games/${g.id}/${path}`, { method: "POST", json });
    const events = async () => (await body(await t.api(`/api/games/${g.id}/run-events`))).events as { playthroughId: number; kind: string; date: string; label: string }[];
    expect(await events()).toEqual([]);

    const started = await body(await post("start", { target: "Main", startedOn: "2026-01-01" }));
    const pt = started.result.playthrough.id as number;
    await body(await post("end-run", { result: "shelved", endedOn: "2026-01-05" }));
    expect(await events()).toEqual([{ playthroughId: pt, kind: "shelve", date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), label: "Shelved" }]);

    await post("start", { target: "Main", mode: "continue" });
    expect((await events()).map((e) => `${e.kind}:${e.playthroughId}:${e.label}`)).toEqual([`shelve:${pt}:Shelved`, `resume:${pt}:Resumed`]);

    // A brand new run is not a resume; moving back to the backlog closes the run and is listed.
    await post("backlog", {});
    expect((await events()).at(-1)).toMatchObject({ kind: "shelve", label: "Back to backlog" });
    await post("start", { target: "Main", mode: "new" });
    expect(await events()).toHaveLength(3);

    // An undone shelve is no longer an event.
    const { result: h } = await body(await t.api("/api/games", { method: "POST", json: { title: "Celeste", status: "playing" } }));
    const done = await body(await t.api(`/api/games/${h.id}/end-run`, { method: "POST", json: { result: "shelved" } }));
    expect((await body(await t.api(`/api/games/${h.id}/run-events`))).events).toHaveLength(1);
    expect((await t.api(`/api/activity/${done.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect((await body(await t.api(`/api/games/${h.id}/run-events`))).events).toEqual([]);
    expect((await t.api("/api/games/9999/run-events")).status).toBe(404);
  });
});
