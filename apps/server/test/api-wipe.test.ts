import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { writeBackupAs } from "../src/backup/scheduler.ts";
import * as schema from "../src/db/schema.ts";
import { createGame, createLookup } from "../src/services/index.ts";
import { testApp, TEST_TOKEN } from "./app-helpers.ts";

type T = Awaited<ReturnType<typeof testApp>>;
const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any

const open: T[] = [];
const dirs: string[] = [];
async function app() {
  const t = await testApp();
  open.push(t);
  return t;
}
afterEach(async () => {
  while (open.length) await open.pop()!.close();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** An app over the same db whose DATA_DIR is a temp folder (so backups can be written). */
function withDataDir(t: T, extra: { resetBackupWriter?: (dir: string, name: string) => Promise<string> } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "gt-wipe-"));
  dirs.push(dataDir);
  const a = createApp({ db: t.db, env: { ...t.env, DATA_DIR: dataDir }, ping: async () => {}, today: () => "2026-12-12", version: "test", ...extra });
  const call = (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${TEST_TOKEN}`);
    let b = init.body;
    if (init.json !== undefined) {
      headers.set("content-type", "application/json");
      b = JSON.stringify(init.json);
    }
    return a.request(`${t.env.BASE_PATH}${path}`, { ...init, headers, body: b });
  };
  return { call, dir: join(dataDir, "backups") };
}

describe("bulk delete games", () => {
  it("soft-deletes in one activity and undo restores exactly those games", async () => {
    const t = await app();
    const ids: number[] = [];
    for (const title of ["A", "B", "C", "D"]) ids.push((await createGame(t.db, { title }, "ui")).result.id);
    // Make C a game being played (active playthrough).
    expect((await t.api(`/api/games/${ids[2]}/start`, { method: "POST", json: { target: "Main" } })).status).toBe(200);
    const before = await body(await t.api("/api/counts"));
    expect(before).toMatchObject({ backlog: 3, playing: 1 });
    const actBefore = (await body(await t.api("/api/activity"))).items.length;

    const r = await t.api("/api/games/bulk-delete", { method: "POST", json: { ids: [ids[0], ids[2], ids[2], 9999] } });
    expect(r.status).toBe(200);
    const b = await body(r);
    expect(b.result).toEqual({ count: 2, ignored: [9999] });
    const list = (await body(await t.api("/api/games"))).map((g: { id: number }) => g.id);
    expect(list.sort()).toEqual([ids[1], ids[3]].sort());
    expect((await body(await t.api("/api/activity"))).items.length).toBe(actBefore + 1);

    // Already deleted ids are ignored; nothing at all left to delete is a 404.
    const again = await t.api("/api/games/bulk-delete", { method: "POST", json: { ids: [ids[0], ids[1]] } });
    const ab = await body(again);
    expect(ab.result).toEqual({ count: 1, ignored: [ids[0]] });
    await t.api(`/api/activity/${ab.activityId}/undo`, { method: "POST" });
    expect((await t.api("/api/games/bulk-delete", { method: "POST", json: { ids: [ids[0]] } })).status).toBe(404);

    const u = await t.api(`/api/activity/${b.activityId}/undo`, { method: "POST" });
    expect(u.status).toBe(200);
    expect(await body(await t.api("/api/counts"))).toEqual(before);
    const mid = await t.api("/api/counts");
    expect(mid.status).toBe(200);
    const playing = (await body(await t.api("/api/games?status=playing"))).map((g: { id: number }) => g.id);
    expect(playing).toEqual([ids[2]]);
  });

  it("validates the id list", async () => {
    const t = await app();
    expect((await t.api("/api/games/bulk-delete", { method: "POST", json: { ids: [] } })).status).toBe(400);
    expect((await t.api("/api/games/bulk-delete", { method: "POST", json: { ids: Array.from({ length: 1001 }, (_, i) => i + 1) } })).status).toBe(400);
  });
});

describe("bulk delete achievements", () => {
  it("deletes in one activity and undo re-inserts the same rows with the same ids", async () => {
    const t = await app();
    const g = (await createGame(t.db, { title: "Hades" }, "ui")).result;
    const ids: number[] = [];
    for (const name of ["One", "Two", "Three"]) {
      ids.push((await body(await t.api("/api/achievements", { method: "POST", json: { gameId: g.id, name } }))).result.id);
    }
    const r = await t.api("/api/achievements/bulk-delete", { method: "POST", json: { ids: [ids[0], ids[2], 9999] } });
    expect(r.status).toBe(200);
    const b = await body(r);
    expect(b.result).toEqual({ count: 2, ignored: [9999] });
    const left = await body(await t.api(`/api/achievements?gameId=${g.id}`));
    expect(left.map((a: { id: number }) => a.id)).toEqual([ids[1]]);
    expect((await t.api(`/api/activity/${b.activityId}/undo`, { method: "POST" })).status).toBe(200);
    const back = await body(await t.api(`/api/achievements?gameId=${g.id}`));
    expect(back.map((a: { id: number }) => a.id)).toEqual(ids);
  });
});

describe("start fresh", () => {
  async function seed(t: T) {
    const g = (await createGame(t.db, { title: "Hades" }, "ui")).result;
    await t.api(`/api/games/${g.id}/start`, { method: "POST", json: { target: "Main" } });
    await t.api("/api/achievements", { method: "POST", json: { gameId: g.id, name: "Escape" } });
    await createGame(t.db, { title: "Celeste" }, "ui");
    await createLookup(t.db, { name: "Hades II" }, "ui");
    await t.api("/api/settings", { method: "PUT", json: { yearlyGoal: 41 } });
    return g;
  }

  it("needs the exact confirmation word", async () => {
    const t = await app();
    const w = withDataDir(t);
    await seed(t);
    for (const j of [{}, { confirm: "delete" }, { confirm: "DELETE " }, { confirm: true }]) {
      expect((await w.call("/api/data/reset", { method: "POST", json: j })).status).toBe(400);
    }
    expect(existsSync(w.dir)).toBe(false);
    expect((await body(await t.api("/api/games"))).length).toBe(2);
  });

  it("writes a backup first, empties the data, keeps settings, and the backup restores everything", async () => {
    const t = await app();
    const w = withDataDir(t);
    await seed(t);
    const r = await w.call("/api/data/reset", { method: "POST", json: { confirm: "DELETE" } });
    expect(r.status).toBe(200);
    const { result } = await body(r);
    expect(result.backupFile).toMatch(/^game-tracker-before-reset-\d{8}-\d{6}\.json\.gz$/);
    expect(result.deleted).toMatchObject({ games: 2, achievements: 1, lookupItems: 1, playthroughs: 1 });
    expect(readdirSync(w.dir)).toEqual([result.backupFile]);

    for (const tbl of [schema.games, schema.playthroughs, schema.playSessions, schema.completions, schema.achievements, schema.lookupItems, schema.gamePrices, schema.pricePoints, schema.suggestions, schema.notifications]) {
      expect(await t.db.select().from(tbl)).toHaveLength(0);
    }
    const acts = await t.db.select().from(schema.activity);
    expect(acts.map((a) => a.action)).toEqual(["data.reset"]);
    expect(acts[0]!.undo).toBeNull();
    expect((await body(await t.api("/api/settings"))).yearlyGoal).toBe(41);

    // Download via the existing backups route, then restore it.
    const list = await body(await w.call("/api/backups"));
    expect(list.items.map((i: { name: string }) => i.name)).toEqual([result.backupFile]);
    const dl = await w.call(`/api/backups/${result.backupFile}`);
    expect(dl.status).toBe(200);
    const bytes = new Uint8Array(await dl.arrayBuffer());
    expect(JSON.parse(gunzipSync(bytes).toString()).games).toHaveLength(2);
    const form = new FormData();
    form.append("file", new Blob([bytes]), result.backupFile);
    const restored = await w.call("/api/restore", { method: "POST", body: form });
    expect(restored.status).toBe(200);
    expect((await body(restored)).result).toMatchObject({ games: 2, achievements: 1, lookupItems: 1, playthroughs: 1 });
    expect((await body(await t.api("/api/games"))).length).toBe(2);
  });

  it("deletes nothing when the backup can't be written, and rejects bad file names", async () => {
    const t = await app();
    const w = withDataDir(t, { resetBackupWriter: async () => { throw new Error("disk full"); } });
    await seed(t);
    const r = await w.call("/api/data/reset", { method: "POST", json: { confirm: "DELETE" } });
    expect(r.status).toBe(500);
    expect((await body(r)).error.message).toMatch(/nothing was deleted/);
    expect((await body(await t.api("/api/games"))).length).toBe(2);
    expect(await t.db.select().from(schema.lookupItems)).toHaveLength(1);

    // A writer that "succeeds" with an empty file also aborts.
    const w2 = withDataDir(t, { resetBackupWriter: async (dir, name) => { const f = await writeBackupAs(t.db, dir, name); (await import("node:fs")).writeFileSync(f, ""); return f; } });
    expect((await w2.call("/api/data/reset", { method: "POST", json: { confirm: "DELETE" } })).status).toBe(500);
    expect((await body(await t.api("/api/games"))).length).toBe(2);

    expect((await w.call("/api/backups/..%2Fsecret.json.gz")).status).toBe(400);
    expect((await w.call("/api/backups/game-tracker-before-reset-1.json.gz")).status).toBe(400);
  });
});
