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
const playing = async (title: string) => (await body(await t.api("/api/games", { method: "POST", json: { title, status: "playing" } }))).result.id as number;
const status = async (id: number) => (await body(await t.api(`/api/games/${id}`))).game.status as string;

describe("bulk run actions", () => {
  it("shelves several games in one change that one undo reverses", async () => {
    const [a, b] = [await playing("Alpha"), await playing("Bravo")];
    const r = await t.api("/api/games/bulk-run", { method: "POST", json: { ids: [a, b], action: "shelve" } });
    expect(r.status).toBe(200);
    const m = await body(r);
    expect(m.result).toEqual({ count: 2 });
    expect([await status(a), await status(b)]).toEqual(["backlog", "backlog"]);
    const detail = await body(await t.api(`/api/games/${a}`));
    expect(detail.playthroughs[0]).toMatchObject({ active: false, result: "shelved" });
    const act = (await body(await t.api("/api/activity?limit=1"))).items[0];
    expect(act).toMatchObject({ action: "game.bulkShelve", summary: "Shelved 2 games" });
    // Each game's timeline gets its own recorded shelve.
    for (const id of [a, b]) expect((await body(await t.api(`/api/games/${id}/run-events`))).events).toEqual([{ playthroughId: expect.any(Number), kind: "shelve", date: expect.any(String), label: "Shelved" }]);
    expect((await t.api(`/api/activity/${m.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect([await status(a), await status(b)]).toEqual(["playing", "playing"]);
  });

  it("drops, and completes with one date for all", async () => {
    const [a, b, c] = [await playing("Alpha"), await playing("Bravo"), await playing("Charlie")];
    await t.api("/api/games/bulk-run", { method: "POST", json: { ids: [a], action: "drop" } });
    expect((await body(await t.api(`/api/games/${a}`))).playthroughs[0]).toMatchObject({ result: "dropped" });
    const done = await t.api("/api/games/bulk-run", { method: "POST", json: { ids: [b, c], action: "complete", date: "2026-03-04" } });
    expect(done.status).toBe(200);
    for (const id of [b, c]) {
      const d = await body(await t.api(`/api/games/${id}`));
      expect(d.game.status).toBe("completed");
      expect(d.completions[0].completedOn).toBe("2026-03-04");
    }
  });

  it("changes nothing when one game can't be", async () => {
    const a = await playing("Alpha");
    const { result: g } = await body(await t.api("/api/games", { method: "POST", json: { title: "Idle", status: "backlog" } }));
    const r = await t.api("/api/games/bulk-run", { method: "POST", json: { ids: [a, g.id], action: "shelve" } });
    expect(r.status).toBe(409);
    // It says which of the picked games it is about.
    expect((await body(r)).error.message).toMatch(/^Idle: \S/);
    expect(await status(a)).toBe("playing");
    expect((await t.api("/api/games/bulk-run", { method: "POST", json: { ids: [a], action: "nope" } })).status).toBe(400);
    expect((await t.api("/api/games/bulk-run", { method: "POST", json: { ids: [a], action: "shelve", date: "not a date" } })).status).toBe(400);
  });
});

describe("bulk scores", () => {
  it("scores and clears several completions in one change", async () => {
    const ids: number[] = [];
    for (const title of ["Alpha", "Bravo"]) {
      const id = await playing(title);
      const done = await body(await t.api(`/api/games/${id}/complete`, { method: "POST", json: { score: 5 } }));
      ids.push(done.result.completion.id);
    }
    const r = await t.api("/api/completions/bulk", { method: "POST", json: { ids, patch: { score: 9 } } });
    expect(r.status).toBe(200);
    const m = await body(r);
    expect(m.result).toEqual({ count: 2 });
    const view = await body(await t.api("/api/views/completed"));
    expect(view.rows.map((x: { completion: { score: number } }) => x.completion.score)).toEqual([9, 9]);
    await t.api(`/api/activity/${m.activityId}/undo`, { method: "POST" });
    expect((await body(await t.api("/api/views/completed"))).rows.map((x: { completion: { score: number } }) => x.completion.score)).toEqual([5, 5]);
    const cleared = await t.api("/api/completions/bulk", { method: "POST", json: { ids, patch: { score: null } } });
    expect(cleared.status).toBe(200);
    expect((await t.api("/api/completions/bulk", { method: "POST", json: { ids, patch: { score: 11 } } })).status).toBe(400);
    expect((await t.api("/api/completions/bulk", { method: "POST", json: { ids: [99999], patch: { score: 3 } } })).status).toBe(404);
  });
});
