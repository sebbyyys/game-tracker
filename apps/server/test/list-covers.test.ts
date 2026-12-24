import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listActivity, undo } from "../src/activity.ts";
import { exportBackup, parseBackup, restoreBackup, type BackupFile } from "../src/backup/json.ts";
import { connectPglite, type Db, type DbHandle } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";
import {
  addListGames,
  createGame,
  createList,
  deleteGame,
  deleteList,
  getList,
  listLists,
  mergeGames,
  removeListGames,
  setListCover,
  setListView,
  updateList,
} from "../src/services/index.ts";
import { TEST_TOKEN, testApp } from "./app-helpers.ts";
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

describe("a game's art as the cover", () => {
  async function seed() {
    const [a, b, off] = [await game("Zz A"), await game("Zz B"), await game("Zz Off")];
    const id = (await createList(db, { name: "Zz L", gameIds: [a.id, b.id] }, "ui")).result.id;
    const cover = async () => (await getList(db, id)).coverGame?.title ?? null;
    return { a, b, off, id, cover };
  }

  it("takes a game on the list, and each change can be undone", async () => {
    const { a, b, off, id, cover } = await seed();
    await expect(setListCover(db, id, { gameId: off.id }, "ui")).rejects.toThrow("isn't on this list");
    const first = await setListCover(db, id, { gameId: a.id }, "ui");
    expect(first.result).toMatchObject({ coverGame: { title: "Zz A" }, coverPicture: null });
    const second = await setListCover(db, id, { gameId: b.id }, "ui");
    expect((await listLists(db))[0]!.coverGame?.title).toBe("Zz B");
    expect((await listActivity(db, { limit: 1 }))[0]).toMatchObject({ action: "list.cover", summary: "Changed the cover of the list Zz L", undoable: true });

    await undo(db, second.activityId, "ui");
    expect(await cover()).toBe("Zz A");
    await undo(db, first.activityId, "ui");
    expect(await cover()).toBeNull();
  });

  it("falls back to the automatic cover while the game is off the list or deleted", async () => {
    const { b, id, cover } = await seed();
    await setListCover(db, id, { gameId: b.id }, "ui");
    const taken = await removeListGames(db, id, [b.id], "ui");
    expect(await cover()).toBeNull();
    await undo(db, taken.activityId, "ui");
    expect(await cover()).toBe("Zz B");

    const gone = await deleteGame(db, b.id, "ui");
    expect(await cover()).toBeNull();
    expect((await copy()).lists[0]).toMatchObject({ coverGameId: null });
    await undo(db, gone.activityId, "ui");
    expect(await cover()).toBe("Zz B");
  });

  it("follows the game that is kept when two are merged", async () => {
    const { a, b, off, id, cover } = await seed();
    await addListGames(db, id, [off.id], "ui");
    await setListCover(db, id, { gameId: off.id }, "ui");
    const merged = await mergeGames(db, a.id, off.id, "ui");
    expect(await cover()).toBe("Zz A");
    await undo(db, merged.activityId, "ui");
    expect(await cover()).toBe("Zz Off");
    expect((await getList(db, id)).gameIds).toEqual([a.id, b.id, off.id]);
  });

  it("is left alone by other changes to the list, and travels with a backup", async () => {
    const { a, id, cover } = await seed();
    await setListCover(db, id, { gameId: a.id }, "ui");
    await updateList(db, id, { name: "Zz New name" }, "ui");
    await setListView(db, id, "covers");
    const file = await copy();
    expect(file.lists[0]).toMatchObject({ coverGameId: a.id, coverPath: null, view: "covers" });
    await setListCover(db, id, null, "ui");
    await restoreBackup(db, file, "ui");
    expect(await cover()).toBe("Zz A");

    // A backup made before the columns existed.
    for (const row of file.lists) {
      delete row.view;
      delete row.coverGameId;
      delete row.coverPath;
    }
    const restored = await restoreBackup(db, file, "ui");
    expect(restored.result).toMatchObject({ lists: 1, listItems: 2 });
    expect(await getList(db, id)).toMatchObject({ view: null, coverGame: null, coverPicture: null });
  });

  it("refuses a backup with a picture name that isn't one of ours", async () => {
    await seed();
    const file = await copy();
    for (const coverPath of ["../../secret.png", "cover.png"]) {
      expect(() => parseBackup({ ...file, lists: [{ ...file.lists[0]!, coverPath }] })).toThrow();
    }
  });
});

describe("your own picture as the cover", () => {
  const png = (tail: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, tail]);

  async function seed() {
    const dir = await mkdtemp(join(tmpdir(), "gt-list-cover-"));
    closers.push(() => rm(dir, { recursive: true, force: true }));
    const t = await testApp({ DATA_DIR: dir });
    closers.push(() => t.close());
    const read = async (r: Response | Promise<Response>) => (await (await r).json()) as { activityId: number; result: { id: number; coverPicture: string | null; coverGame: { id: number } | null }; error: { message: string } };
    const a = (await read(t.api("/api/games", { method: "POST", json: { title: "Zz A" } }))).result.id;
    const id = (await read(t.api("/api/lists", { method: "POST", json: { name: "Zz L", gameIds: [a] } }))).result.id;
    const send = (bytes: Uint8Array, list = id) => {
      const form = new FormData();
      form.set("file", new File([bytes as Uint8Array<ArrayBuffer>], "me.png", { type: "image/png" }));
      return t.api(`/api/lists/${list}/cover`, { method: "POST", body: form });
    };
    const shown = async () => new Uint8Array(await (await t.api(`/api/lists/${id}/cover`)).arrayBuffer());
    return { t, dir, id, a, read, send, shown };
  }

  it("keeps the picture before, so undo brings it back", async () => {
    const { t, dir, id, a, read, send, shown } = await seed();
    const one = await read(send(png(1)));
    expect(one.result.coverPicture).toMatch(/^cover-[0-9a-f-]{36}\.png$/);
    const res = await t.api(`/api/lists/${id}/cover?v=${one.result.coverPicture}`);
    expect([res.status, res.headers.get("content-type"), res.headers.get("x-content-type-options")]).toEqual([200, "image/png", "nosniff"]);
    expect(res.headers.get("cache-control")).toContain("immutable");

    const two = await read(send(png(2)));
    expect(two.result.coverPicture).not.toBe(one.result.coverPicture);
    expect(await shown()).toEqual(png(2));
    expect(await readdir(join(dir, "art", "lists", String(id)))).toHaveLength(2);
    expect((await t.api(`/api/activity/${two.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect(await shown()).toEqual(png(1));

    // A game's art replaces the picture, and the automatic cover clears both.
    const art = await read(t.api(`/api/lists/${id}/cover`, { method: "PUT", json: { gameId: a } }));
    expect(art.result).toMatchObject({ coverPicture: null, coverGame: { id: a } });
    expect((await t.api(`/api/lists/${id}/cover`)).status).toBe(404);
    const auto = await read(t.api(`/api/lists/${id}/cover`, { method: "PUT", json: { gameId: null } }));
    expect(auto.result).toMatchObject({ coverPicture: null, coverGame: null });
  });

  it("checks what is sent, the same way as game art", async () => {
    const { t, dir, id, read, send } = await seed();
    const refused = async (r: Promise<Response> | Response, message: string) => {
      const res = await r;
      expect(res.status).toBe(400);
      expect((await read(res)).error.message).toContain(message);
    };
    await refused(send(new TextEncoder().encode("<svg onload=alert(1)>")), "isn't a JPEG");
    await refused(send(new Uint8Array()), "empty");
    await refused(send(new Uint8Array(8 * 1024 * 1024 + 1)), "larger than 8 MB");
    await refused(t.api(`/api/lists/${id}/cover`, { method: "POST", json: { url: "http://127.0.0.1/x.png" } }), "own network");
    await refused(t.api(`/api/lists/${id}/cover`, { method: "POST", body: "hello", headers: { "content-type": "text/plain" } }), "image");
    await expect(readdir(join(dir, "art", "lists"))).rejects.toThrow();

    expect((await send(png(1), 999)).status).toBe(404);
    await expect(readdir(join(dir, "art", "lists"))).rejects.toThrow();
    expect((await t.app.request(`/api/lists/${id}/cover`)).status).toBe(401);
    expect((await t.app.request(`/api/lists/${id}/cover`, { method: "POST", headers: { authorization: `Bearer ${TEST_TOKEN}x`, "content-type": "image/png" }, body: png(1) })).status).toBe(401);
    expect((await t.api(`/api/lists/${id}/cover`)).status).toBe(404);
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
