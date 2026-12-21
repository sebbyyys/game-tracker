import { afterEach, describe, expect, it } from "vitest";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import { connectPglite, migrationsFolder, type DbHandle } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";
import { addSession, createGame, startPlaying } from "../src/services/index.ts";
import { testDb } from "./helpers.ts";

const handles: DbHandle[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const h of handles.splice(0)) await h.close();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});
const rows = async (db: DbHandle["db"], q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: Record<string, unknown>[] }).rows;

describe("migration 0015 (Steam days)", () => {
  it("marks Steam rows, merges same-day Steam rows into the lowest id and keeps every total", async () => {
    const tmp = await mkdtemp(join(tmpdir(), "gt-mig15-"));
    dirs.push(tmp);
    await cp(migrationsFolder(), join(tmp, "drizzle"), { recursive: true });
    const journalPath = join(tmp, "drizzle/meta/_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8"));
    journal.entries = journal.entries.filter((e: { tag: string }) => !/^(001[5-9]|002)/.test(e.tag));
    await writeFile(journalPath, JSON.stringify(journal));
    const dataDir = join(tmp, "pg");
    process.env.MIGRATIONS_DIR = join(tmp, "drizzle");
    let old: DbHandle;
    try {
      old = await connectPglite(dataDir);
    } finally {
      delete process.env.MIGRATIONS_DIR;
    }
    await old.db.execute(sql`insert into games (title, title_key) values ('A', 'a'), ('B', 'b')`);
    await old.db.execute(sql`insert into playthroughs (game_id, active, played_min) values (1, true, 0), (2, true, 0)`);
    await old.db.execute(sql`insert into play_sessions (playthrough_id, played_on, minutes, note) values
      (1, '2026-12-10', 30, 'From Steam'), (1, '2026-12-10', 45, 'From Steam'), (1, '2026-12-10', 20, 'by hand'),
      (1, '2026-12-11', 60, 'From Steam'), (2, '2026-12-10', 15, 'From Steam'), (2, '2026-12-10', 5, null), (1, '2026-12-10', 10, 'From Steam')`);
    const total = async (db: DbHandle["db"]) => (await rows(db, sql`select sum(minutes)::int as t from play_sessions`))[0]!.t;
    expect(await total(old.db)).toBe(185);
    await old.close();

    const upgraded = await connectPglite(dataDir);
    handles.push(upgraded);
    expect(await total(upgraded.db)).toBe(185);
    const all = await rows(upgraded.db, sql`select id, playthrough_id, played_on, minutes, source from play_sessions order by id`);
    expect(all).toEqual([
      { id: 1, playthrough_id: 1, played_on: "2026-12-10", minutes: 85, source: "steam" },
      { id: 3, playthrough_id: 1, played_on: "2026-12-10", minutes: 20, source: "manual" },
      { id: 4, playthrough_id: 1, played_on: "2026-12-11", minutes: 60, source: "steam" },
      { id: 5, playthrough_id: 2, played_on: "2026-12-10", minutes: 15, source: "steam" },
      { id: 6, playthrough_id: 2, played_on: "2026-12-10", minutes: 5, source: "manual" },
    ]);
    // the unique index now guards it
    await expect(upgraded.db.execute(sql`insert into play_sessions (playthrough_id, played_on, minutes, source) values (1, '2026-12-10', 1, 'steam')`)).rejects.toThrow();
    // manual rows can still repeat
    await upgraded.db.execute(sql`insert into play_sessions (playthrough_id, played_on, minutes) values (1, '2026-12-10', 5), (1, '2026-12-10', 5)`);
    const g = await rows(upgraded.db, sql`select steam_last_played_at from games limit 1`);
    expect(g[0]).toEqual({ steam_last_played_at: null });
  });
});

describe("backups with Steam days", () => {
  it("exports source and round-trips", async () => {
    const h = await testDb();
    handles.push(h);
    const { result: g } = await createGame(h.db, { title: "Hades II" }, "ui");
    const { result } = await startPlaying(h.db, g.id, { target: "Main", today: "2026-12-12" }, "ui");
    await addSession(h.db, result.playthrough!.id, { minutes: 30, today: "2026-12-12" }, "ui");
    await h.db.insert(schema.playSessions).values({ playthroughId: result.playthrough!.id, playedOn: "2026-12-11", minutes: 90, source: "steam", note: "From Steam" });
    const first = await exportBackup(h.db);
    expect(first.playSessions.map((s) => s.source).sort()).toEqual(["manual", "steam"]);
    const t = await testDb();
    handles.push(t);
    await restoreBackup(t.db, JSON.parse(JSON.stringify(first)), "ui");
    const second = await exportBackup(t.db);
    expect(second.playSessions).toEqual(first.playSessions);
  });

  it("restores an older backup: source comes from the note and same-day Steam rows merge", async () => {
    const h = await testDb();
    handles.push(h);
    const { result: g } = await createGame(h.db, { title: "Hades II" }, "ui");
    const { result } = await startPlaying(h.db, g.id, { target: "Main", today: "2026-12-12" }, "ui");
    const pt = result.playthrough!.id;
    const backup = JSON.parse(JSON.stringify(await exportBackup(h.db)));
    const s = (id: number, playedOn: string, minutes: number, note: string | null) => ({ id, playthroughId: pt, playedOn, minutes, note, createdAt: "2026-12-12T10:00:00.000Z" });
    backup.playSessions = [s(1, "2026-12-10", 30, "From Steam"), s(2, "2026-12-10", 45, "From Steam"), s(3, "2026-12-10", 20, "by hand"), s(4, "2026-12-11", 60, "From Steam")];
    backup.playthroughs[0].playedMin = 155;
    const t = await testDb();
    handles.push(t);
    await restoreBackup(t.db, backup, "ui");
    const out = await rows(t.db, sql`select id, played_on, minutes, source from play_sessions order by id`);
    expect(out).toEqual([
      { id: 1, played_on: "2026-12-10", minutes: 75, source: "steam" },
      { id: 3, played_on: "2026-12-10", minutes: 20, source: "manual" },
      { id: 4, played_on: "2026-12-11", minutes: 60, source: "steam" },
    ]);
    expect(out.reduce((a, r) => a + (r.minutes as number), 0)).toBe(155);
  });
});
