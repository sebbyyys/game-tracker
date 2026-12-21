import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { sql } from "drizzle-orm";
import type { DbHandle } from "../src/db/client.ts";
import { exportBackup, sectionCounts } from "../src/backup/json.ts";
import { writeBackupAs } from "../src/backup/scheduler.ts";
import { KEEP_CHECKS, listBackupChecks, runBackupCheck, verifyBackupFile } from "../src/backup/verify.ts";
import { addSession, createAchievement, createGame, startPlaying } from "../src/services/index.ts";
import type { Notifier } from "../src/notify/notifier.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";

const handles: DbHandle[] = [];
const dirs: string[] = [];
const tmp = async () => {
  const d = await mkdtemp(join(tmpdir(), "gt-verify-"));
  dirs.push(d);
  return d;
};
async function seeded() {
  const h = await testDb();
  handles.push(h);
  const { db } = h;
  const { result: a } = await createGame(db, { title: "Enshrouded" }, "ui");
  await createGame(db, { title: "Celeste" }, "ui");
  const { result: s } = await startPlaying(db, a.id, { target: "Main", clockStartMin: 0, today: "2026-12-12" }, "ui");
  await addSession(db, s.playthrough!.id, { minutes: 60, playedOn: "2026-12-11", today: "2026-12-12" }, "ui");
  await createAchievement(db, a.id, { name: "Survivor" }, "ui");
  return db;
}
afterEach(async () => {
  for (const h of handles.splice(0)) await h.close();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

const snapshot = async (db: DbHandle["db"]) => {
  const b = await exportBackup(db);
  const act = await db.execute(sql`select count(*)::int as n, max(id)::int as m from activity`);
  const seq = await db.execute(sql`select last_value::int as v from games_id_seq`);
  return JSON.stringify({ ...b, exportedAt: "" }) + JSON.stringify([(act as { rows: unknown }).rows, (seq as { rows: unknown }).rows]);
};

describe("backup restore test", () => {
  it("passes a good backup and leaves everything exactly as it was", async () => {
    const db = await seeded();
    const dir = await tmp();
    let counts;
    const file = await writeBackupAs(db, dir, "game-tracker-2026-12-12.json.gz", (b) => (counts = sectionCounts(b)));
    // Change the live data after the backup: the dry run must not bring the old state back (or lose this).
    await createGame(db, { title: "Added later" }, "ui");
    const before = await snapshot(db);
    const r = await verifyBackupFile(db, file, { expected: counts });
    expect(r.status).toBe("passed");
    expect(await snapshot(db)).toBe(before);
    const { result: g } = await createGame(db, { title: "Next id is unchanged" }, "ui");
    expect(g.id).toBe(4);
  });

  it("never commits: the restore runs in a transaction that rolls back", async () => {
    const db = await seeded();
    const file = join(await tmp(), "game-tracker-2026-12-12.json.gz");
    await writeFile(file, gzipSync(JSON.stringify(await exportBackup(db))));
    let commits = 0;
    const real = db.transaction.bind(db);
    // A transaction that finishes normally (no throw) would commit; the test's wrapper counts those.
    (db as { transaction: unknown }).transaction = (async (fn: Parameters<typeof real>[0], cfg?: Parameters<typeof real>[1]) => {
      const out = await real(fn, cfg);
      commits++;
      return out;
    }) as typeof real;
    expect((await verifyBackupFile(db, file)).status).toBe("passed");
    expect(commits).toBe(0);
  });

  it("fails a truncated, non-JSON, schema-invalid or miscounted file", async () => {
    const db = await seeded();
    const dir = await tmp();
    const good = gzipSync(JSON.stringify(await exportBackup(db)));
    const put = async (name: string, data: Buffer | string) => {
      const p = join(dir, name);
      await writeFile(p, data);
      return p;
    };
    const cut = await verifyBackupFile(db, await put("cut.json.gz", good.subarray(0, good.length - 20)));
    expect(cut.status).toBe("failed");
    expect((await verifyBackupFile(db, await put("junk.json.gz", "not json at all"))).status).toBe("failed");
    expect((await verifyBackupFile(db, join(dir, "missing.json.gz"))).detail).toMatch(/missing/);

    const obj = JSON.parse(gunzipSync(good).toString());
    delete obj.games[0].title;
    const bad = await verifyBackupFile(db, await put("bad.json.gz", gzipSync(JSON.stringify(obj))));
    expect(bad.status).toBe("failed");
    expect(bad.detail).toMatch(/damaged/);

    const ok = await put("ok.json.gz", good);
    const miscount = await verifyBackupFile(db, ok, { expected: { ...sectionCounts(await exportBackup(db)), games: 99 } });
    expect(miscount.status).toBe("failed");
    expect(miscount.detail).toMatch(/games: expected 99, found 2/);
  });

  it("skips when the database stays busy", async () => {
    const db = await seeded();
    const file = join(await tmp(), "game-tracker-2026-12-12.json.gz");
    await writeFile(file, gzipSync(JSON.stringify(await exportBackup(db))));
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    let held!: () => void;
    const holding = new Promise<void>((r) => (held = r));
    const blocker = db.transaction(async () => {
      held();
      await hold;
    });
    await holding;
    const r = await verifyBackupFile(db, file, { busyMs: 100 });
    expect(r).toEqual({ status: "skipped", detail: "Skipped: the database was busy." });
    release();
    await blocker;
    // The abandoned attempt must not have restored anything once it got its turn.
    expect((await exportBackup(db)).games).toHaveLength(2);
  });

  it("records results (newest 30) and notifies only on failure", async () => {
    const db = await seeded();
    const dir = await tmp();
    const file = await writeBackupAs(db, dir, "game-tracker-2026-12-12.json.gz");
    const sent: unknown[] = [];
    const notifier = { notify: async (n: unknown) => void sent.push(n) } as unknown as Notifier;
    for (let i = 0; i < KEEP_CHECKS + 2; i++) await runBackupCheck(db, file, { notifier });
    expect(sent).toHaveLength(0);
    const bad = join(dir, "game-tracker-2026-12-13.json.gz");
    await writeFile(bad, "x");
    const c = await runBackupCheck(db, bad, { notifier });
    expect(c).toMatchObject({ ok: false, status: "failed", file: "game-tracker-2026-12-13.json.gz" });
    expect(sent).toHaveLength(1);
    const list = await listBackupChecks(db);
    expect(list).toHaveLength(KEEP_CHECKS);
    expect(list[0]!.id).toBe(c.id);
  });

  it("POST /api/backup/test tests the newest backup file", async () => {
    const dataDir = await tmp();
    const t = await testApp({ DATA_DIR: dataDir });
    try {
      const none = await t.api("/api/backup/test", { method: "POST", headers: { "x-gt-client": "1" } });
      expect(none.status).toBe(409);
      await createGame(t.db, { title: "Hades" }, "ui");
      await mkdir(join(dataDir, "backups"), { recursive: true });
      await writeBackupAs(t.db, join(dataDir, "backups"), "game-tracker-2026-12-12.json.gz");
      const ok = await t.api("/api/backup/test", { method: "POST", headers: { "x-gt-client": "1" } });
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({ status: "passed", ok: true, file: "game-tracker-2026-12-12.json.gz" });
      await writeFile(join(dataDir, "backups", "game-tracker-2026-12-13.json.gz"), "broken");
      const bad = await (await t.api("/api/backup/test", { method: "POST", headers: { "x-gt-client": "1" } })).json();
      expect(bad).toMatchObject({ status: "failed", ok: false });
      const list = (await (await t.api("/api/backup/checks")).json()) as { items: { status: string }[] };
      expect(list.items.map((i) => i.status)).toEqual(["failed", "passed"]);
      expect((await readFile(join(dataDir, "backups", "game-tracker-2026-12-12.json.gz"))).length).toBeGreaterThan(10);
    } finally {
      await t.close();
    }
  });
});
