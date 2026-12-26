import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { writeBackupFile } from "../src/backup/scheduler.ts";
import { countGames } from "../src/import/write.ts";
import { createGame, createLookup } from "../src/services/index.ts";
import { testApp, TEST_TOKEN } from "./app-helpers.ts";

type T = Awaited<ReturnType<typeof testApp>>;
type Err = { error: { code: string; message: string } };

const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any
const seedPath = fileURLToPath(new URL("../../../fixtures/seed-data.json", import.meta.url));
const seedJson = () => JSON.parse(readFileSync(seedPath, "utf8")) as unknown;
const csvDir = fileURLToPath(new URL("./fixtures/sheet-csv/", import.meta.url));

const open: T[] = [];
const dirs: string[] = [];
async function app(overrides: Parameters<typeof testApp>[0] = {}) {
  const t = await testApp(overrides);
  open.push(t);
  return t;
}
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), "gt-data-"));
  dirs.push(d);
  return d;
}
afterEach(async () => {
  while (open.length) await open.pop()!.close();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("backup and restore", () => {
  it("downloads a backup and restores it into another instance (JSON body and gzipped upload)", async () => {
    const a = await app();
    const g = (await createGame(a.db, { title: "Hades", hltbMainMin: 1320 }, "ui")).result;
    await a.api("/api/achievements", { method: "POST", json: { gameId: g.id, name: "Is There No Escape?" } });
    await createLookup(a.db, { name: "Hades II" }, "ui");
    await a.api("/api/settings", { method: "PUT", json: { yearlyGoal: 33 } });

    const r = await a.api("/api/backup");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="game-tracker-backup-2026-12-12.json"');
    const backup = await body(r);
    expect(backup).toMatchObject({ format: "game-tracker-backup", version: 1 });

    const b = await app();
    const restored = await b.api("/api/restore", { method: "POST", json: backup });
    expect(restored.status).toBe(200);
    const counts = (await body(restored)).result;
    expect(counts).toEqual({
      games: backup.games.length,
      playthroughs: backup.playthroughs.length,
      playSessions: backup.playSessions.length,
      completions: backup.completions.length,
      achievements: backup.achievements.length,
      lookupItems: backup.lookupItems.length,
      gamePrices: backup.gamePrices.length,
      pricePoints: backup.pricePoints.length,
      runNotes: backup.runNotes.length,
      lists: backup.lists.length,
      listItems: backup.listItems.length,
      pictures: { restored: 0, skipped: 0 },
    });
    expect(counts).toMatchObject({ games: 1, achievements: 1, lookupItems: 1 });
    expect((await body(await b.api("/api/settings"))).yearlyGoal).toBe(33);
    expect(await countGames(b.db)).toBe(1);

    // Multipart upload of a gzipped file into a third instance.
    const c = await app();
    const form = new FormData();
    form.append("file", new Blob([gzipSync(JSON.stringify(backup))]), "game-tracker-2026-12-12.json.gz");
    const up = await c.api("/api/restore", { method: "POST", body: form });
    expect(up.status).toBe(200);
    expect((await body(up)).result).toEqual(counts);
  });

  it("rejects bad restore input with plain messages", async () => {
    const t = await app();
    const notJson = await t.api("/api/restore", { method: "POST", headers: { "content-type": "application/json" }, body: "{nope" });
    expect(notJson.status).toBe(400);
    expect((await body<Err>(notJson)).error.message).toBe("The request body isn't valid JSON.");

    const wrong = await t.api("/api/restore", { method: "POST", json: { hello: "world" } });
    expect(wrong.status).toBe(400);
    expect((await body<Err>(wrong)).error.code).toBe("validation");

    const form = new FormData();
    form.append("file", new Blob(["not json"]), "backup.json");
    const badFile = await t.api("/api/restore", { method: "POST", body: form });
    expect(badFile.status).toBe(400);
    expect((await body<Err>(badFile)).error.message).toBe('"backup.json" isn\'t a valid JSON file.');

    const empty = await t.api("/api/restore", { method: "POST", body: new FormData() });
    expect(empty.status).toBe(400);
    expect((await body<Err>(empty)).error.message).toMatch(/form field named "file"/);
  });
});

describe("seed import", () => {
  it("dry-runs the fixture without writing anything", async () => {
    const t = await app();
    const r = await t.api("/api/import/seed?dryRun=true", { method: "POST", json: seedJson() });
    expect(r.status).toBe(200);
    const b = await body(r);
    expect(b.dryRun).toBe(true);
    expect(b.counts).toMatchObject({ backlog: 111, playing: 4, completed: 32 });
    expect(b).toHaveProperty("warnings");
    expect(b).toHaveProperty("nearDuplicates");
    expect(await countGames(t.db)).toBe(0);
    expect((await body(await t.api("/api/activity"))).items).toEqual([]);
  });

  it("imports the fixture (merge, then a re-run is a no-op) and accepts a multipart file", async () => {
    const t = await app();
    const r = await t.api("/api/import/seed", { method: "POST", json: seedJson() });
    expect(r.status).toBe(200);
    const b = await body(r);
    expect(b).toMatchObject({ dryRun: false, mode: "merge", counts: { backlog: 111, playing: 4, completed: 32 }, settingsWritten: false });
    const backlog = await body(await t.api("/api/games?status=backlog"));
    expect(backlog).toHaveLength(111);

    const form = new FormData();
    form.append("file", new Blob([readFileSync(seedPath)], { type: "application/json" }), "seed-data.json");
    const again = await body(await t.api("/api/import/seed?settings=true", { method: "POST", body: form }));
    expect(again.created.games).toBe(0);
    expect(again.counts).toEqual(b.counts);
  });

  it("rejects an invalid seed file and bad query values", async () => {
    const t = await app();
    const r = await t.api("/api/import/seed", { method: "POST", json: { backlog: "nope" } });
    expect(r.status).toBe(400);
    expect((await body<Err>(r)).error.code).toBe("validation");
    expect((await t.api("/api/import/seed?mode=overwrite", { method: "POST", json: seedJson() })).status).toBe(400);
  });
});

describe("sheet import", () => {
  const csvForm = () => {
    const form = new FormData();
    for (const name of readdirSync(csvDir).filter((f) => f.endsWith(".csv"))) {
      form.append("files", new Blob([readFileSync(join(csvDir, name))], { type: "text/csv" }), name);
    }
    return form;
  };

  it("dry-runs and imports the CSV export", async () => {
    const t = await app();
    const dry = await t.api("/api/import/sheet?dryRun=true", { method: "POST", body: csvForm() });
    expect(dry.status).toBe(200);
    const d = await body(dry);
    expect(d).toMatchObject({ dryRun: true, counts: { backlog: 3, playing: 2, completed: 3, achievements: 4, lookup: 0 } });
    expect(d.tabs).toEqual(["Backlog", "Now Playing", "Completed", "Achievements"]);
    expect(Object.keys(d.ignoredColumns)).toContain("Backlog");
    expect(d.rowWarnings.length).toBeGreaterThan(0);
    expect(await countGames(t.db)).toBe(0);

    const real = await t.api("/api/import/sheet?mode=replace", { method: "POST", body: csvForm() });
    expect(real.status).toBe(200);
    const r = await body(real);
    expect(r).toMatchObject({ dryRun: false, mode: "replace", counts: { backlog: 3, playing: 2, completed: 3 } });
    expect(r.ignoredColumns).toEqual(d.ignoredColumns);
    expect(await countGames(t.db)).toBe(8);
  });

  it("explains unusable uploads", async () => {
    const t = await app();
    const noFiles = await t.api("/api/import/sheet", { method: "POST", body: new FormData() });
    expect(noFiles.status).toBe(400);
    expect((await body<Err>(noFiles)).error.message).toMatch(/form field named "files"/);

    const form = new FormData();
    form.append("files", new Blob(["a,b\n1,2\n"]), "notes.csv");
    const unknown = await t.api("/api/import/sheet", { method: "POST", body: form });
    expect(unknown.status).toBe(400);
    expect((await body<Err>(unknown)).error.message).toMatch(/None of the files contain/);

    const xlsx = new FormData();
    xlsx.append("files", new Blob(["garbage"]), "export.xlsx");
    const bad = await t.api("/api/import/sheet", { method: "POST", body: xlsx });
    expect(bad.status).toBe(400);
    expect((await body<Err>(bad)).error.message).toMatch(/Couldn't read "export.xlsx"/);

    expect((await t.api("/api/import/sheet", { method: "POST", json: {} })).status).toBe(400);
  });
});

describe("backup files", () => {
  it("lists nothing when the folder doesn't exist", async () => {
    const t = await app({ DATA_DIR: join(tempDir(), "missing") });
    expect(await body(await t.api("/api/backups"))).toEqual({ items: [] });
  });

  it("lists, downloads and validates names", async () => {
    const dataDir = tempDir();
    const t = await app({ DATA_DIR: dataDir });
    const dir = join(dataDir, "backups");
    await createGame(t.db, { title: "Balatro" }, "ui");
    await writeBackupFile(t.db, dir, "2026-12-11");
    await writeBackupFile(t.db, dir, "2026-12-12");
    writeFileSync(join(dir, "notes.txt"), "ignore me");
    mkdirSync(join(dir, "game-tracker-2026-01-01.json.gz")); // a directory with a matching name is skipped

    const list = await body(await t.api("/api/backups"));
    expect(list.items.map((i: { name: string }) => i.name)).toEqual(["game-tracker-2026-12-12.json.gz", "game-tracker-2026-12-11.json.gz"]);
    expect(list.items[0]).toMatchObject({ date: "2026-12-12", size: expect.any(Number) });

    const dl = await t.api("/api/backups/game-tracker-2026-12-12.json.gz");
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-disposition")).toBe('attachment; filename="game-tracker-2026-12-12.json.gz"');
    const json = JSON.parse(gunzipSync(Buffer.from(await dl.arrayBuffer())).toString("utf8"));
    expect(json.games).toHaveLength(1);

    expect((await t.api("/api/backups/game-tracker-2026-12-13.json.gz")).status).toBe(404);
    for (const name of ["notes.txt", "..%2Fsecret.json.gz", "game-tracker-2026-12-12.json.gz.tmp", "%2E%2E"]) {
      const r = await t.api(`/api/backups/${name}`);
      expect([400, 404], name).toContain(r.status);
      if (r.status === 400) expect((await body<Err>(r)).error.message).toMatch(/isn't a backup file name/);
    }
    expect((await t.api("/api/backups/notes.txt")).status).toBe(400);
  });

  it("runs a backup now when configured, 409 otherwise", async () => {
    const t = await app();
    const r = await t.api("/api/backups/run", { method: "POST" });
    expect(r.status).toBe(409);
    expect((await body<Err>(r)).error.message).toMatch(/aren't set up/);

    const dataDir = tempDir();
    const dir = join(dataDir, "backups");
    const configured = createApp({
      db: t.db,
      env: { ...t.env, DATA_DIR: dataDir },
      ping: async () => {},
      today: () => "2026-12-12",
      version: "test",
      backupNow: () => writeBackupFile(t.db, dir, "2026-12-12"),
    });
    const ok = await configured.request("/api/backups/run", { method: "POST", headers: { authorization: `Bearer ${TEST_TOKEN}` } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ file: "game-tracker-2026-12-12.json.gz" });
    expect(readdirSync(dir)).toEqual(["game-tracker-2026-12-12.json.gz"]);
  });
});
