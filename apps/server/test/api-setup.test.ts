import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { games, lookupItems, playthroughs } from "../src/db/schema.ts";
import { seedExamplesIfEmpty } from "../src/import/examples.ts";
import { testApp } from "./app-helpers.ts";

type App = Awaited<ReturnType<typeof testApp>>;
interface Setup {
  hidden: boolean;
  steps: { id: string; done: boolean; optional: boolean }[];
  examples: { id: number; title: string; changed: boolean }[];
  exampleLookupIds: number[];
}

const setup = async (t: App): Promise<Setup | null> => ((await (await t.api("/api/setup")).json()) as { setup: Setup | null }).setup;
const patch = (t: App, json: unknown) => t.api("/api/setup", { method: "PATCH", json });
const done = (s: Setup) => Object.fromEntries(s.steps.map((x) => [x.id, x.done]));
const post = async <T,>(t: App, path: string, json?: unknown): Promise<T> => {
  const r = await t.api(path, { method: "POST", ...(json === undefined ? {} : { json }) });
  expect(r.status, path).toBeLessThan(300);
  return (await r.json()) as T;
};
const addGame = async (t: App, title: string) => (await post<{ result: { id: number } }>(t, "/api/games", { title })).result.id;

/** A new install: the first start adds the examples. */
async function fresh(env: Record<string, string> = {}) {
  const t = await testApp(env);
  expect(await seedExamplesIfEmpty(t.db)).toBe(true);
  return t;
}

describe("GET /api/setup", () => {
  it("is null on an install that already existed", async () => {
    const t = await testApp();
    expect(await setup(t)).toBeNull();
    await addGame(t, "Zz e2e own game");
    expect(await seedExamplesIfEmpty(t.db)).toBe(false);
    expect(await setup(t)).toBeNull();
    // Hiding is a harmless no-op there, and does not create the record.
    expect((await patch(t, { hidden: true })).status).toBe(200);
    expect(await setup(t)).toBeNull();
    await t.close();
  });

  it("lists the steps and the examples on a new install, with nothing ticked but the examples untouched", async () => {
    const t = await fresh();
    const s = (await setup(t))!;
    expect(s.hidden).toBe(false);
    expect(s.steps).toEqual([
      { id: "games", done: false, optional: false },
      { id: "steam", done: false, optional: true },
      { id: "goal", done: false, optional: false },
      { id: "examples", done: false, optional: false },
    ]);
    const all = await t.db.select().from(games);
    expect(s.examples.map((e) => e.id)).toEqual(all.map((g) => g.id));
    expect(s.examples.every((e) => e.title && !e.changed)).toBe(true);
    expect(s.exampleLookupIds).toHaveLength((await t.db.select().from(lookupItems)).length);
    await t.close();
  });

  it("needs signing in, like the other routes", async () => {
    const t = await fresh();
    expect((await t.app.request("/api/setup")).status).toBe(401);
    expect((await t.app.request("/api/setup", { method: "PATCH", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(401);
    await t.close();
  });

  it("ticks games, Steam and goal as they happen", async () => {
    const t = await fresh({ STEAM_API_KEY: "test-key", STEAM_ID: "76561198000000000" });
    expect(done((await setup(t))!)).toEqual({ games: false, steam: true, goal: false, examples: false });
    const id = await addGame(t, "Zz e2e own game");
    // Saving the same number counts: you chose it.
    const settings = (await (await t.api("/api/settings")).json()) as { yearlyGoal: number };
    expect((await t.api("/api/settings", { method: "PUT", json: { yearlyGoal: settings.yearlyGoal } })).status).toBe(200);
    expect(done((await setup(t))!)).toEqual({ games: true, steam: true, goal: true, examples: false });
    // Your only game in the trash: the step is open again, and nothing errors.
    await t.api(`/api/games/${id}`, { method: "DELETE" });
    expect(done((await setup(t))!).games).toBe(false);
    await t.close();
  });

  it("does not tick the goal for another setting", async () => {
    const t = await fresh();
    await t.api("/api/settings", { method: "PUT", json: { hoursPerWeek: 12 } });
    expect(done((await setup(t))!).goal).toBe(false);
    await t.close();
  });

  it("notes the examples you have changed or played, but not automatic work", async () => {
    const t = await fresh();
    const before = (await setup(t))!;
    const [a, b] = before.examples;
    expect((await t.api(`/api/games/${a!.id}`, { method: "PATCH", json: { genre: "Zz e2e genre" } })).status).toBe(200);
    // A background lookup writes to the row itself.
    await t.db.update(games).set({ releaseYear: 1999, coverPath: "x.jpg", detailsCheckedAt: new Date() }).where(eq(games.id, b!.id));
    const after = (await setup(t))!;
    expect(after.examples.find((e) => e.id === a!.id)!.changed).toBe(true);
    expect(after.examples.find((e) => e.id === b!.id)!.changed).toBe(false);
    expect(after.examples.filter((e) => e.changed)).toHaveLength(1);
    await t.close();
  });

  it("notes logged time on an example, and forgets it when undone", async () => {
    const t = await fresh();
    const [run] = await t.db.select().from(playthroughs).where(eq(playthroughs.active, true));
    const changed = async () => (await setup(t))!.examples.find((e) => e.id === run!.gameId)!.changed;
    const m = await post<{ activityId: number }>(t, `/api/playthroughs/${run!.id}/sessions`, { duration: 30 });
    expect(await changed()).toBe(true);
    await post(t, `/api/activity/${m.activityId}/undo`);
    expect(await changed()).toBe(false);
    await t.close();
  });

  it("drops the examples step once they are cleared, and brings it back on undo", async () => {
    const t = await fresh();
    const s = (await setup(t))!;
    const m = await post<{ activityId: number }>(t, "/api/games/bulk-delete", { ids: s.examples.map((e) => e.id) });
    for (const id of s.exampleLookupIds) expect((await t.api(`/api/lookup/${id}`, { method: "DELETE" })).status).toBe(200);
    const after = (await setup(t))!;
    expect(after.examples).toEqual([]);
    expect(after.exampleLookupIds).toEqual([]);
    expect(after.steps.map((x) => x.id)).toEqual(["games", "steam", "goal"]);
    await post(t, `/api/activity/${m.activityId}/undo`);
    expect((await setup(t))!.examples).toHaveLength(s.examples.length);
    await t.close();
  });

  it("stops offering examples you keep", async () => {
    const t = await fresh();
    const [keep, ...rest] = (await setup(t))!.examples;
    await post(t, "/api/games/bulk-delete", { ids: rest.map((e) => e.id) });
    expect((await setup(t))!.examples.map((e) => e.id)).toEqual([keep!.id]);
    expect((await patch(t, { keep: [keep!.id] })).status).toBe(200);
    const after = (await setup(t))!;
    expect(after.examples).toEqual([]);
    expect(after.steps.map((x) => x.id)).not.toContain("examples");
    // A kept example still isn't one you added.
    expect(done(after).games).toBe(false);
    await t.close();
  });

  it("stays hidden", async () => {
    const t = await fresh();
    const r = await patch(t, { hidden: true });
    expect(((await r.json()) as { setup: Setup }).setup.hidden).toBe(true);
    await patch(t, {});
    expect((await setup(t))!.hidden).toBe(true);
    expect((await setup(t))!.steps).toEqual([]);
    expect((await patch(t, { hidden: false })).status).toBe(400);
    await t.close();
  });

  it("survives Start fresh and restoring a backup", async () => {
    // Start fresh writes a backup first, so it needs somewhere to write.
    const dir = mkdtempSync(join(tmpdir(), "gt-setup-"));
    const t = await fresh({ DATA_DIR: dir });
    const backup = (await (await t.api("/api/backup")).json()) as { games: { id: number; createdAt: string; title: string }[] };
    // The same install's backup: the examples are still the examples.
    await post(t, "/api/restore", backup);
    expect((await setup(t))!.examples).toHaveLength(backup.games.length);
    // Another tracker's backup reuses the ids for its own games: none of them may be offered for clearing.
    const other = { ...backup, games: backup.games.map((g) => ({ ...g, createdAt: "2020-01-01T00:00:00.000Z", title: `Zz e2e restored ${g.id}` })) };
    await post(t, "/api/restore", other);
    const restored = (await setup(t))!;
    expect(restored.examples).toEqual([]);
    expect(restored.exampleLookupIds.length).toBeLessThanOrEqual(2);
    expect(done(restored).games).toBe(true);
    await post(t, "/api/data/reset", { confirm: "DELETE" });
    const reset = (await setup(t))!;
    expect(reset.examples).toEqual([]);
    expect(reset.exampleLookupIds).toEqual([]);
    expect(done(reset).games).toBe(false);
    await t.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
