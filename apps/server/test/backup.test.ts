import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { DbHandle } from "../src/db/client.ts";
import { listActivity, undo } from "../src/activity.ts";
import { exportBackup, restoreBackup, type BackupFile } from "../src/backup/json.ts";
import { localClock, startBackupScheduler } from "../src/backup/scheduler.ts";
import {
  ConflictError,
  ValidationError,
  addSession,
  createAchievement,
  createGame,
  createLookup,
  deleteGame,
  fillLookup,
  markComplete,
  promoteLookup,
  saveSettings,
  startPlaying,
} from "../src/services/index.ts";
import { eq } from "drizzle-orm";
import * as schema from "../src/db/schema.ts";
import { testDb } from "./helpers.ts";

const today = "2026-12-12";
const handles: DbHandle[] = [];
const dirs: string[] = [];
async function fresh() {
  const h = await testDb();
  handles.push(h);
  return h.db;
}
afterEach(async () => {
  for (const h of handles.splice(0)) await h.close();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

const withoutStamp = ({ exportedAt: _e, ...rest }: BackupFile) => rest;

describe("JSON backup", () => {
  it("round-trips through restore into a fresh database", async () => {
    const db = await fresh();
    const { result: a } = await createGame(db, { title: "Enshrouded", priority: "High", hltbMainMin: 2400 }, "ui");
    const { result: b } = await createGame(db, { title: "Gone" }, "ui");
    const { result: c } = await createGame(db, { title: "Celeste", releaseYear: 2018 }, "ui");
    const { result: s } = await startPlaying(db, a.id, { target: "Main", clockStartMin: 15, today }, "ui");
    await addSession(db, s.playthrough!.id, { minutes: 95, playedOn: "2026-12-11", note: "Base built", today }, "ui");
    await createAchievement(db, a.id, { name: "Survivor", rarityPct: 33.3, status: "Unlocked", unlockedOn: today }, "ui");
    await markComplete(db, c.id, { score: 9, recommend: "Yes", hundredPercent: true, today }, "ui");
    await createAchievement(db, b.id, { name: "Never seen" }, "ui");
    await deleteGame(db, b.id, "ui");
    const { result: item } = await createLookup(db, { name: "Tunic" }, "ui");
    await fillLookup(db, item.id, { hltbMainMin: 700, hltbExtraMin: 900, hltb100Min: 1200, matchPct: 100 }, "ui");
    await promoteLookup(db, item.id, { today }, "ui");
    await createLookup(db, { name: "Pending one" }, "ui");
    await saveSettings(db, { yearlyGoal: 30, platforms: ["Linux", "Deck"] }, "ui");

    const first = await exportBackup(db);
    expect(first.format).toBe("game-tracker-backup");
    expect(first.games.map((g) => g.title)).toEqual(["Enshrouded", "Celeste", "Tunic"]);
    expect(first.achievements).toHaveLength(1);

    const target = await fresh();
    await createGame(target, { title: "Will be replaced" }, "ui");
    const restored = await restoreBackup(target, JSON.parse(JSON.stringify(first)), "ui");
    expect(restored.result).toMatchObject({ games: 3, playthroughs: 1, playSessions: 1, completions: 1, achievements: 1, lookupItems: 2 });

    const second = await exportBackup(target);
    expect(withoutStamp(second)).toEqual(withoutStamp(first));

    const log = await listActivity(target);
    expect(log).toHaveLength(1);
    expect(log[0]!.summary).toBe(`Restored backup from ${first.exportedAt}`);
    expect(log[0]!.undoable).toBe(false);

    // Sequences continue after the restored ids.
    const { result: next } = await createGame(target, { title: "New" }, "ui");
    expect(next.id).toBeGreaterThan(Math.max(...first.games.map((g) => Number(g.id))));
  });

  it("keeps game source and Steam wishlist items, and restores older backups without them", async () => {
    const db = await fresh();
    const { result: g } = await createGame(db, { title: "From Steam" }, "ui");
    await db.update(schema.games).set({ source: "steam_wishlist" }).where(eq(schema.games.id, g.id));
    await db.insert(schema.steamWishlistItems).values([
      { appId: 111, title: "Added one", type: "Game", addedOn: "2026-11-01", state: "added", resolvedAt: new Date("2026-12-01T10:00:00Z") },
      { appId: 222, title: "Maybe DLC", type: "DLC", state: "pending" },
      { appId: 333, title: "No thanks", state: "ignored" },
    ]);
    const first = await exportBackup(db);
    expect(first.games[0]!.source).toBe("steam_wishlist");
    expect(first.steamWishlistItems.map((i) => i.appId)).toEqual([111, 222, 333]);

    const target = await fresh();
    await target.insert(schema.steamWishlistItems).values({ appId: 999, title: "Old", state: "pending" });
    await restoreBackup(target, JSON.parse(JSON.stringify(first)), "ui");
    expect(withoutStamp(await exportBackup(target))).toEqual(withoutStamp(first));

    // An older backup has neither: source restores as null and the table ends up empty.
    const old = JSON.parse(JSON.stringify(first)) as Record<string, unknown>;
    delete old.steamWishlistItems;
    for (const row of old.games as Record<string, unknown>[]) delete row.source;
    await restoreBackup(target, old, "ui");
    const after = await exportBackup(target);
    expect(after.steamWishlistItems).toEqual([]);
    expect(after.games[0]!.source).toBeNull();

    const bad = JSON.parse(JSON.stringify(first)) as BackupFile;
    bad.steamWishlistItems[0]!.state = "maybe";
    await expect(restoreBackup(target, bad, "ui")).rejects.toThrow(/Steam wishlist items/);
  });

  it("starts a fresh activity log on restore", async () => {
    const db = await fresh();
    const { activityId } = await createGame(db, { title: "X" }, "ui");
    const backup = await exportBackup(db);
    await restoreBackup(db, backup, "ui");
    // The old activity log is gone with the restore.
    await expect(undo(db, activityId, "ui")).rejects.toThrow();
    const { result: g, activityId: later } = await createGame(db, { title: "Y" }, "ui");
    expect(g.title).toBe("Y");
    await undo(db, later, "ui");
    await expect(undo(db, later, "ui")).rejects.toThrow(ConflictError);
  });

  it("rejects garbage with a clear message and leaves data untouched", async () => {
    const db = await fresh();
    await createGame(db, { title: "Keep me" }, "ui");
    await expect(restoreBackup(db, "hello", "ui")).rejects.toThrow("This file isn't a Game Tracker backup.");
    await expect(restoreBackup(db, { format: "game-tracker-backup", version: 9 }, "ui")).rejects.toThrow(/newer version/);
    const good = await exportBackup(db);
    const broken = JSON.parse(JSON.stringify(good)) as BackupFile;
    broken.games[0]!.status = "abandoned";
    await expect(restoreBackup(db, broken, "ui")).rejects.toThrow(ValidationError);
    await expect(restoreBackup(db, broken, "ui")).rejects.toThrow(/The backup file is damaged: Games, row 1, status/);
    const orphan = JSON.parse(JSON.stringify(good)) as BackupFile;
    orphan.achievements.push({ id: 1, gameId: 999, name: "Lost", description: null, type: "Base", status: "Locked", unlockedOn: null, rarityPct: null, notes: null });
    await expect(restoreBackup(db, orphan, "ui")).rejects.toThrow("achievement 1 refers to game 999");
    expect((await exportBackup(db)).games.map((g) => g.title)).toEqual(["Keep me"]);
  });
});

describe("backup scheduler", () => {
  it("writes once per local day after the set time and prunes old files", async () => {
    const db = await fresh();
    await createGame(db, { title: "Backed up" }, "ui");
    const dir = await mkdtemp(join(tmpdir(), "gt-backup-"));
    dirs.push(dir);
    // Old files beyond `keep`, plus an unrelated file that must survive.
    for (const d of ["2026-11-01", "2026-11-02", "2026-11-03"]) await writeFile(join(dir, `game-tracker-${d}.json.gz`), "");
    await writeFile(join(dir, "notes.txt"), "keep");

    // 02:00 UTC = 03:00 in Warsaw (before 03:30).
    let now = new Date("2026-12-12T02:00:00Z");
    const logs: string[] = [];
    const s = startBackupScheduler({
      db,
      dir,
      keep: 3,
      timeZone: "Europe/Warsaw",
      now: () => now,
      log: { info: (m) => logs.push(m), error: (m) => logs.push(`ERROR ${m}`) },
    });
    s.stop(); // drive it manually; stop() clears the timers but runNow keeps working

    expect(await s.runNow()).toBeNull();
    now = new Date("2026-12-12T02:45:00Z"); // 03:45 local
    const file = await s.runNow();
    expect(file).toBe(join(dir, "game-tracker-2026-12-12.json.gz"));
    expect(await s.runNow()).toBeNull(); // already done today

    const parsed = JSON.parse(gunzipSync(await readFile(file!)).toString("utf8")) as BackupFile;
    expect(parsed.games.map((g) => g.title)).toEqual(["Backed up"]);

    now = new Date("2026-12-13T23:30:00Z"); // 00:30 on the 14th locally: before 03:30
    expect(await s.runNow()).toBeNull();
    now = new Date("2026-12-14T05:00:00Z");
    expect(await s.runNow()).toBe(join(dir, "game-tracker-2026-12-14.json.gz"));

    const files = (await readdir(dir)).sort();
    expect(files).toEqual([
      "game-tracker-2026-11-03.json.gz",
      "game-tracker-2026-12-12.json.gz",
      "game-tracker-2026-12-14.json.gz",
      "notes.txt",
    ]);
    expect(logs.some((l) => l.startsWith("ERROR"))).toBe(false);
  });

  it("logs errors instead of throwing from the timer", async () => {
    const db = await fresh();
    const dir = await mkdtemp(join(tmpdir(), "gt-backup-"));
    dirs.push(dir);
    const blocker = join(dir, "not-a-dir");
    await writeFile(blocker, "x");
    const errors: string[] = [];
    const s = startBackupScheduler({
      db,
      dir: blocker,
      timeZone: "UTC",
      at: "00:00",
      log: { info: () => {}, error: (m) => errors.push(m) },
    });
    await new Promise((r) => setTimeout(r, 200));
    s.stop();
    expect(errors).toEqual(["Daily backup failed."]);
  });

  it("computes local dates in the configured zone", () => {
    expect(localClock(new Date("2026-12-31T23:30:00Z"), "Europe/Warsaw")).toEqual({ date: "2027-01-01", minutes: 30 });
    expect(localClock(new Date("2026-06-01T03:05:00Z"), "UTC")).toEqual({ date: "2026-06-01", minutes: 185 });
  });
});
