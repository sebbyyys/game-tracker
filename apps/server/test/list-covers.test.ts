import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listActivity, undo } from "../src/activity.ts";
import { exportBackup, restoreBackup, type BackupFile } from "../src/backup/json.ts";
import { connectPglite, type Db, type DbHandle } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";
import { createGame, createList, deleteList, getList, listLists, setListView } from "../src/services/index.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";

let h: DbHandle;
let db: Db;
const closers: (() => unknown)[] = [];

beforeEach(async () => {
  h = await testDb();
  db = h.db;
});
afterEach(async () => {
  await h.close();
  for (const close of closers.splice(0).reverse()) await close();
});

const game = async (title: string) => (await createGame(db, { title }, "ui")).result;
const copy = async () => JSON.parse(JSON.stringify(await exportBackup(db))) as BackupFile;

describe("the view a list opens in", () => {
  it("is saved with the list, without an activity or a new change time", async () => {
    const list = (await createList(db, { name: "Zz L" }, "ui")).result;
    expect(list.view).toBeNull();
    const logged = (await listActivity(db, { limit: 50 })).length;

    const saved = await setListView(db, list.id, "covers");
    expect(saved).toMatchObject({ view: "covers", updatedAt: list.updatedAt });
    expect((await listLists(db))[0]!.view).toBe("covers");
    expect(await listActivity(db, { limit: 50 })).toHaveLength(logged);

    await setListView(db, list.id, "list");
    expect((await db.select().from(schema.lists))[0]!.view).toBeNull();
    await expect(setListView(db, 999, "covers")).rejects.toThrow("doesn't exist");
  });

  it("comes back with a deleted list and travels with a backup", async () => {
    const id = (await createList(db, { name: "Zz L" }, "ui")).result.id;
    await setListView(db, id, "details");
    const gone = await deleteList(db, id, "ui");
    await undo(db, gone.activityId, "ui");
    expect((await getList(db, id)).view).toBe("details");

    const file = await copy();
    await setListView(db, id, "covers");
    await restoreBackup(db, file, "ui");
    expect((await getList(db, id)).view).toBe("details");

    // A backup made before the column existed.
    for (const row of file.lists) delete row.view;
    await restoreBackup(db, file, "ui");
    expect((await getList(db, id)).view).toBeNull();
  });

  it("is set over HTTP, and only to a view there is", async () => {
    const t = await testApp();
    closers.push(() => t.close());
    const made = (await (await t.api("/api/lists", { method: "POST", json: { name: "Zz L" } })).json()) as { result: { id: number } };
    const id = made.result.id;
    const res = await t.api(`/api/lists/${id}/view`, { method: "PUT", json: { view: "covers" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id, view: "covers" });
    expect((await t.api(`/api/lists/${id}/view`, { method: "PUT", json: { view: "wall" } })).status).toBe(400);
    expect((await t.api("/api/lists/999/view", { method: "PUT", json: { view: "covers" } })).status).toBe(404);
    expect((await t.app.request(`/api/lists/${id}/view`, { method: "PUT" })).status).toBe(401);
  });
});

describe("migration 0032", () => {
  it("adds three empty columns to lists and changes no row", async () => {
    const tmp = await mkdtemp(join(tmpdir(), "gt-lists-"));
    closers.push(() => rm(tmp, { recursive: true, force: true }));
    await cp(fileURLToPath(new URL("../drizzle", import.meta.url)), join(tmp, "drizzle"), { recursive: true });
    const journalPath = join(tmp, "drizzle/meta/_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8"));
    journal.entries = journal.entries.filter((e: { idx: number }) => e.idx < 32);
    await writeFile(journalPath, JSON.stringify(journal));
    process.env.MIGRATIONS_DIR = join(tmp, "drizzle");
    let old: DbHandle;
    try {
      old = await connectPglite(join(tmp, "pg"));
    } finally {
      delete process.env.MIGRATIONS_DIR;
    }
    const rows = async (at: DbHandle, q: ReturnType<typeof sql>) => ((await at.db.execute(q)) as unknown as { rows: Record<string, unknown>[] }).rows;
    await old.db.execute(sql`insert into games (title, title_key) values ('A', 'a')`);
    await old.db.execute(sql`insert into lists (name, note, numbered, position) values ('Zz One', 'why', true, 1), ('Zz Two', null, false, 2)`);
    await old.db.execute(sql`insert into list_items (list_id, game_id, position, note) values (1, 1, 1, 'first')`);
    const before = [await rows(old, sql`select * from lists order by id`), await rows(old, sql`select * from list_items`)];
    await old.close();

    const upgraded = await connectPglite(join(tmp, "pg"));
    closers.push(() => upgraded.close());
    const after = await rows(upgraded, sql`select * from lists order by id`);
    expect(after).toEqual(before[0]!.map((r) => ({ ...r, view: null, cover_game_id: null, cover_path: null })));
    expect(await rows(upgraded, sql`select * from list_items`)).toEqual(before[1]);
  });
});
