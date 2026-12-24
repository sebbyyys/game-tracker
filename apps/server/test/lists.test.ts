import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listActivity, undo } from "../src/activity.ts";
import { exportBackup, parseBackup, restoreBackup, sectionCounts, type BackupFile } from "../src/backup/json.ts";
import { verifyBackupFile } from "../src/backup/verify.ts";
import type { Db, DbHandle } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  addListGames,
  bestOf,
  createGame,
  createList,
  deleteGame,
  deleteList,
  getList,
  listLists,
  mergeGames,
  removeListGame,
  removeListGames,
  reorderListGames,
  reorderLists,
  resetAllData,
  resetCounts,
  updateList,
  updateListEntry,
} from "../src/services/index.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";

let h: DbHandle;
let db: Db;

beforeEach(async () => {
  h = await testDb();
  db = h.db;
});
afterEach(async () => {
  await h.close();
});

/** `genres` is what the details lookup stores, so it goes straight into the table. */
async function game(title: string, extra: { genre?: string; genres?: string[] } = {}) {
  const g = (await createGame(db, { title, genre: extra.genre }, "ui")).result;
  if (extra.genres) await db.update(schema.games).set({ genres: extra.genres }).where(eq(schema.games.id, g.id));
  return g;
}

/** A finished run, straight into the table so dates and scores are exact. */
const finished = (gameId: number, completedOn: string, score: number | null) =>
  db.insert(schema.completions).values({ gameId, completedOn, score, playedMin: 60 });

const titles = async (listId: number) => (await getList(db, listId)).items.map((i) => i.game.title);
const last = async () => (await listActivity(db, { limit: 1 }))[0]!;

describe("your own lists", () => {
  it("makes a list with games, in order, and undoes it", async () => {
    const a = await game("Zz One");
    const b = await game("Zz Two");
    const made = await createList(db, { name: "  Zz Favourites ", note: "", gameIds: [b.id, a.id, b.id] }, "ui");
    expect(made.result).toMatchObject({ name: "Zz Favourites", note: null, numbered: false, gameIds: [b.id, a.id] });
    expect((await last()).summary).toBe("Made the list Zz Favourites with 2 games");
    await undo(db, made.activityId, "ui");
    expect(await listLists(db)).toEqual([]);
    expect(await db.select().from(schema.listItems)).toEqual([]);
  });

  it("changes the name, note and numbering, with undo", async () => {
    const { result } = await createList(db, { name: "Zz A" }, "ui");
    const changed = await updateList(db, result.id, { name: "Zz B", note: "why", numbered: true }, "ui");
    expect(changed.result).toMatchObject({ name: "Zz B", note: "why", numbered: true });
    await undo(db, changed.activityId, "ui");
    expect(await getList(db, result.id)).toMatchObject({ name: "Zz A", note: null, numbered: false });
    await expect(updateList(db, result.id, { name: " " }, "ui")).rejects.toThrow(ValidationError);
    await expect(createList(db, { name: "x".repeat(121) }, "ui")).rejects.toThrow(ValidationError);
  });

  it("adds several games, skips the ones already there, and bumps the list", async () => {
    const [a, b, c] = [await game("Zz A"), await game("Zz B"), await game("Zz C")];
    const made = (await createList(db, { name: "Zz L", gameIds: [a.id] }, "ui")).result;
    await new Promise((r) => setTimeout(r, 5));
    const added = await addListGames(db, made.id, [a.id, b.id, c.id], "ui");
    expect(added.result.gameIds).toEqual([a.id, b.id, c.id]);
    expect(added.result.updatedAt > made.updatedAt).toBe(true);
    expect((await last()).summary).toBe("Added 2 games to the list Zz L");
    await expect(addListGames(db, made.id, [b.id], "ui")).rejects.toThrow("Zz B is already on Zz L.");
    await undo(db, added.activityId, "ui");
    expect(await titles(made.id)).toEqual(["Zz A"]);
  });

  it("lets two adds to the same list be undone in either order", async () => {
    const [a, b] = [await game("Zz A"), await game("Zz B")];
    const made = (await createList(db, { name: "Zz L" }, "ui")).result;
    const first = await addListGames(db, made.id, [a.id], "ui");
    await addListGames(db, made.id, [b.id], "ui");
    await undo(db, first.activityId, "ui");
    expect(await titles(made.id)).toEqual(["Zz B"]);
  });

  it("removes and reorders games, with undo", async () => {
    const [a, b, c] = [await game("Zz A"), await game("Zz B"), await game("Zz C")];
    const id = (await createList(db, { name: "Zz L", gameIds: [a.id, b.id, c.id] }, "ui")).result.id;

    const moved = await reorderListGames(db, id, [c.id, a.id, b.id], "ui");
    expect(moved.result.gameIds).toEqual([c.id, a.id, b.id]);
    await undo(db, moved.activityId, "ui");
    expect((await getList(db, id)).gameIds).toEqual([a.id, b.id, c.id]);

    const gone = await removeListGame(db, id, b.id, "ui");
    expect(gone.result.gameIds).toEqual([a.id, c.id]);
    expect((await last()).summary).toBe("Removed Zz B from the list Zz L");
    await undo(db, gone.activityId, "ui");
    expect((await getList(db, id)).gameIds).toEqual([a.id, b.id, c.id]);

    await expect(reorderListGames(db, id, [a.id, b.id], "ui")).rejects.toThrow(ConflictError);
    await expect(reorderListGames(db, id, [a.id, a.id, b.id], "ui")).rejects.toThrow(ConflictError);
    await expect(removeListGame(db, id, 9999, "ui")).rejects.toThrow(NotFoundError);
    await expect(addListGames(db, id, [9999], "ui")).rejects.toThrow(NotFoundError);
  });

  it("removes several games as one change, skipping the ones not on the list, and undoes it", async () => {
    const [a, b, c, d] = [await game("Zz A"), await game("Zz B"), await game("Zz C"), await game("Zz D")];
    const made = (await createList(db, { name: "Zz L", gameIds: [a.id, b.id, c.id] }, "ui")).result;
    await updateListEntry(db, made.id, c.id, { note: "kept" }, "ui");
    const before = (await listActivity(db, { limit: 100 })).length;
    await new Promise((r) => setTimeout(r, 5));

    const gone = await removeListGames(db, made.id, [c.id, a.id, d.id, a.id], "ui");
    expect(gone.result.gameIds).toEqual([b.id]);
    expect(gone.result.updatedAt > made.updatedAt).toBe(true);
    expect((await listActivity(db, { limit: 100 })).length).toBe(before + 1);
    expect((await last()).summary).toBe("Removed 2 games from the list Zz L");

    await undo(db, gone.activityId, "ui");
    const back = await getList(db, made.id);
    expect(back.gameIds).toEqual([a.id, b.id, c.id]);
    expect(back.items[2]!.note).toBe("kept");

    await expect(removeListGames(db, made.id, [d.id], "ui")).rejects.toThrow("Zz D isn't on Zz L.");
    await expect(removeListGames(db, made.id, [9999], "ui")).rejects.toThrow(NotFoundError);
    await expect(removeListGames(db, 9999, [a.id], "ui")).rejects.toThrow(NotFoundError);
    expect((await removeListGames(db, made.id, [b.id], "ui")).result.gameIds).toEqual([a.id, c.id]);
    expect((await last()).summary).toBe("Removed Zz B from the list Zz L");
  });

  it("says which games are on the wishlist", async () => {
    const wished = (await createGame(db, { title: "Zz Wished", owned: false }, "ui")).result;
    const owned = await game("Zz Owned");
    const made = (await createList(db, { name: "Zz L", gameIds: [wished.id, owned.id] }, "ui")).result;
    expect(made.items.map((i) => [i.game.status, i.game.owned])).toEqual([["backlog", false], ["backlog", true]]);
  });

  it("keeps a note on an entry, with undo", async () => {
    const a = await game("Zz A");
    const id = (await createList(db, { name: "Zz L", gameIds: [a.id] }, "ui")).result.id;
    const noted = await updateListEntry(db, id, a.id, { note: "  great ending " }, "ui");
    expect(noted.result.items[0]!.note).toBe("great ending");
    await undo(db, noted.activityId, "ui");
    expect((await getList(db, id)).items[0]!.note).toBeNull();
  });

  it("deletes a list and brings it back with its games, leaving the games alone", async () => {
    const [a, b] = [await game("Zz A"), await game("Zz B")];
    const id = (await createList(db, { name: "Zz L", note: "n", numbered: true, gameIds: [b.id, a.id] }, "ui")).result.id;
    const del = await deleteList(db, id, "ui");
    expect(await listLists(db)).toEqual([]);
    expect(await db.select().from(schema.games)).toHaveLength(2);
    await expect(getList(db, id)).rejects.toThrow(NotFoundError);
    await undo(db, del.activityId, "ui");
    expect(await getList(db, id)).toMatchObject({ name: "Zz L", note: "n", numbered: true, gameIds: [b.id, a.id] });
    // The sequence has moved past the restored ids.
    expect((await createList(db, { name: "Zz M" }, "ui")).result.id).toBeGreaterThan(id);
  });

  it("reorders the lists themselves, with undo", async () => {
    const a = (await createList(db, { name: "Zz A" }, "ui")).result;
    const b = (await createList(db, { name: "Zz B" }, "ui")).result;
    const moved = await reorderLists(db, [b.id, a.id], "ui");
    expect(moved.result.map((l) => l.name)).toEqual(["Zz B", "Zz A"]);
    await undo(db, moved.activityId, "ui");
    expect((await listLists(db)).map((l) => l.name)).toEqual(["Zz A", "Zz B"]);
    await expect(reorderLists(db, [a.id], "ui")).rejects.toThrow(ConflictError);
  });

  it("hides a deleted game and shows it again when the delete is undone, keeping its place", async () => {
    const [a, b, c] = [await game("Zz A"), await game("Zz B"), await game("Zz C")];
    const id = (await createList(db, { name: "Zz L", gameIds: [a.id, b.id, c.id] }, "ui")).result.id;
    const del = await deleteGame(db, b.id, "ui");
    expect(await titles(id)).toEqual(["Zz A", "Zz C"]);
    expect((await listLists(db))[0]!.covers.map((g) => g.title)).toEqual(["Zz A", "Zz C"]);
    // Reordering what is shown leaves the hidden entry in its slot.
    const moved = await reorderListGames(db, id, [c.id, a.id], "ui");
    await undo(db, moved.activityId, "ui");
    await reorderListGames(db, id, [c.id, a.id], "ui");
    await undo(db, del.activityId, "ui");
    expect(await titles(id)).toEqual(["Zz C", "Zz B", "Zz A"]);
  });

  it("won't undo adding a game while the game is still on a list", async () => {
    const made = await createGame(db, { title: "Zz New" }, "ui");
    const list = (await createList(db, { name: "Zz L" }, "ui")).result;
    const added = await addListGames(db, list.id, [made.result.id], "ui");
    await expect(undo(db, made.activityId, "ui")).rejects.toThrow(ConflictError);
    await undo(db, added.activityId, "ui");
    await undo(db, made.activityId, "ui");
    expect((await getList(db, list.id)).gameIds).toEqual([]);
  });

  it("shows four covers with each game's best score", async () => {
    const ids: number[] = [];
    for (const t of ["Zz A", "Zz B", "Zz C", "Zz D", "Zz E"]) ids.push((await game(t)).id);
    await finished(ids[0]!, "2025-01-01", 6);
    await finished(ids[0]!, "2026-01-01", 8);
    await createList(db, { name: "Zz L", gameIds: ids }, "ui");
    const [list] = await listLists(db);
    expect(list!.gameIds).toHaveLength(5);
    expect(list!.covers.map((g) => [g.title, g.score])).toEqual([["Zz A", 8], ["Zz B", null], ["Zz C", null], ["Zz D", null]]);
  });
});

describe("lists and the rest of the app", () => {
  it("keeps one entry when two merged games are both on a list, and moves the others", async () => {
    const [keep, drop, other] = [await game("Zz Keep"), await game("Zz Drop"), await game("Zz Other")];
    const both = (await createList(db, { name: "Zz Both", gameIds: [drop.id, other.id, keep.id] }, "ui")).result.id;
    const only = (await createList(db, { name: "Zz Only", gameIds: [other.id, drop.id] }, "ui")).result.id;
    await updateListEntry(db, both, drop.id, { note: "from the copy" }, "ui");

    const merged = await mergeGames(db, keep.id, drop.id, "ui");
    expect(await titles(both)).toEqual(["Zz Other", "Zz Keep"]);
    expect((await getList(db, both)).items[1]!.note).toBe("from the copy");
    expect(await titles(only)).toEqual(["Zz Other", "Zz Keep"]);
    expect(await db.select().from(schema.listItems)).toHaveLength(4);

    await undo(db, merged.activityId, "ui");
    expect(await titles(both)).toEqual(["Zz Drop", "Zz Other", "Zz Keep"]);
    expect((await getList(db, both)).items.map((i) => i.note)).toEqual(["from the copy", null, null]);
    expect(await titles(only)).toEqual(["Zz Other", "Zz Drop"]);
  });

  it("won't undo a merge once one of its lists has been deleted", async () => {
    const [keep, drop] = [await game("Zz Keep"), await game("Zz Drop")];
    const id = (await createList(db, { name: "Zz L", gameIds: [keep.id, drop.id] }, "ui")).result.id;
    const merged = await mergeGames(db, keep.id, drop.id, "ui");
    const del = await deleteList(db, id, "ui");
    await expect(undo(db, merged.activityId, "ui")).rejects.toThrow(ConflictError);
    await undo(db, del.activityId, "ui");
    await undo(db, merged.activityId, "ui");
    expect(await titles(id)).toEqual(["Zz Keep", "Zz Drop"]);
  });

  async function twoLists() {
    const [a, b, gone] = [await game("Zz A"), await game("Zz B"), await game("Zz Gone")];
    const one = (await createList(db, { name: "Zz One", note: "n", numbered: true, gameIds: [b.id, gone.id, a.id] }, "ui")).result;
    await createList(db, { name: "Zz Two" }, "ui");
    await deleteGame(db, gone.id, "ui");
    return { a, b, one };
  }

  it("travels with a backup, without the entries of deleted games", async () => {
    const { a, b, one } = await twoLists();
    const file = JSON.parse(JSON.stringify(await exportBackup(db))) as BackupFile;
    expect([file.lists.length, file.listItems.length]).toEqual([2, 2]);
    await deleteList(db, one.id, "ui");
    const restored = await restoreBackup(db, file, "ui");
    expect(restored.result).toMatchObject({ lists: 2, listItems: 2 });
    expect((await listLists(db)).map((l) => [l.name, l.numbered, l.gameIds])).toEqual([
      ["Zz One", true, [b.id, a.id]],
      ["Zz Two", false, []],
    ]);
    // New rows get ids past the restored ones.
    const next = (await createList(db, { name: "Zz Three", gameIds: [a.id] }, "ui")).result;
    expect(next.gameIds).toEqual([a.id]);

    const dir = await mkdtemp(join(tmpdir(), "gt-lists-"));
    try {
      const path = join(dir, "backup.json");
      await writeFile(path, JSON.stringify(file));
      expect((await verifyBackupFile(db, path, { expected: sectionCounts(file) })).status).toBe("passed");
      const off = await verifyBackupFile(db, path, { expected: { ...sectionCounts(file), listItems: 9 } });
      expect(off).toMatchObject({ status: "failed" });
      expect(off.detail).toContain("list entries");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("restores a backup made before lists existed, with none", async () => {
    await twoLists();
    const { lists: _l, listItems: _i, ...old } = JSON.parse(JSON.stringify(await exportBackup(db))) as BackupFile;
    const restored = await restoreBackup(db, old, "ui");
    expect(restored.result).toMatchObject({ games: 2, lists: 0, listItems: 0 });
    expect(await listLists(db)).toEqual([]);
  });

  it("rejects a backup whose entries point nowhere or repeat", async () => {
    await twoLists();
    const file = JSON.parse(JSON.stringify(await exportBackup(db))) as BackupFile;
    const first = file.listItems[0]!;
    expect(() => parseBackup({ ...file, listItems: [{ ...first, listId: 999 }] })).toThrow("list 999");
    expect(() => parseBackup({ ...file, listItems: [{ ...first, gameId: 999 }] })).toThrow("game 999");
    expect(() => parseBackup({ ...file, listItems: [first, { ...first, id: 999 }] })).toThrow("twice");
  });

  it("is cleared by Start fresh", async () => {
    await twoLists();
    expect(await resetCounts(db)).toMatchObject({ lists: 2, listItems: 3 });
    await resetAllData(db, "ui");
    expect(await listLists(db)).toEqual([]);
    expect(await db.select().from(schema.listItems)).toEqual([]);
  });
});

describe("best of", () => {
  async function seed() {
    const a = await game("Zz Alpha", { genre: "Action", genres: ["Action", "RPG"] });
    const b = await game("Zz Beta", { genre: "Puzzle" });
    const c = await game("Zz Gamma", { genres: ["rpg"] });
    const d = await game("Zz Unscored", { genre: "RPG" });
    const e = await game("Zz Gone", { genre: "RPG" });
    await finished(a.id, "2025-03-01", 10);
    await finished(a.id, "2026-02-01", 7);
    await finished(a.id, "2026-06-01", 7);
    await finished(b.id, "2026-05-01", 9);
    await finished(c.id, "2026-07-01", 7);
    await finished(d.id, "2026-07-01", null);
    await finished(e.id, "2026-07-01", 10);
    await deleteGame(db, e.id, "ui");
  }
  const rows = async (opts: Parameters<typeof bestOf>[1] = {}) => (await bestOf(db, opts)).items.map((i) => [i.game.title, i.score, i.completedOn]);

  it("takes each game once with its best score, leaving out unscored and deleted ones", async () => {
    await seed();
    expect(await rows()).toEqual([
      ["Zz Alpha", 10, "2025-03-01"],
      ["Zz Beta", 9, "2026-05-01"],
      ["Zz Gamma", 7, "2026-07-01"],
    ]);
  });

  it("counts only that year's finishes, with ties to the newest finish", async () => {
    await seed();
    expect(await rows({ year: 2026 })).toEqual([
      ["Zz Beta", 9, "2026-05-01"],
      ["Zz Gamma", 7, "2026-07-01"],
      ["Zz Alpha", 7, "2026-06-01"],
    ]);
    expect(await rows({ year: 2026, limit: 1 })).toEqual([["Zz Beta", 9, "2026-05-01"]]);
    expect(await rows({ year: 2019 })).toEqual([]);
  });

  it("matches any stored genre, ignoring case, and offers the years and genres there are", async () => {
    await seed();
    expect(await rows({ genre: "rpg" })).toEqual([
      ["Zz Alpha", 10, "2025-03-01"],
      ["Zz Gamma", 7, "2026-07-01"],
    ]);
    const all = await bestOf(db, { genre: "rpg", year: 2025 });
    expect(all).toMatchObject({ year: 2025, genre: "RPG", years: [2026, 2025], genres: ["Action", "Puzzle", "RPG"] });
    // Nothing is stored.
    expect(await listLists(db)).toEqual([]);
  });
});

describe("lists API", () => {
  it("works end to end over HTTP", async () => {
    const t = await testApp();
    try {
      const read = async (r: Response | Promise<Response>) => (await (await r).json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
      const made = async (title: string) => (await read(t.api("/api/games", { method: "POST", json: { title } }))).result.id as number;
      const [a, b] = [await made("Zz A"), await made("Zz B")];

      let res = await t.api("/api/lists", { method: "POST", json: { name: "Zz L", gameIds: [a] } });
      expect(res.status).toBe(200);
      const { result, activityId } = await read(res);
      expect(activityId).toBeGreaterThan(0);
      const id = result.id as number;

      expect((await t.api(`/api/lists/${id}/games`, { method: "POST", json: { gameIds: [b] } })).status).toBe(200);
      expect((await t.api(`/api/lists/${id}/order`, { method: "PUT", json: { gameIds: [b, a] } })).status).toBe(200);
      expect((await t.api(`/api/lists/${id}`, { method: "PATCH", json: { numbered: true } })).status).toBe(200);
      expect((await t.api(`/api/lists/${id}/games/${a}`, { method: "PATCH", json: { note: "n" } })).status).toBe(200);
      const one = await read(t.api(`/api/lists/${id}`));
      expect(one).toMatchObject({ numbered: true, gameIds: [b, a], items: [{ game: { title: "Zz B", score: null } }, { note: "n" }] });
      expect((await t.api(`/api/lists/${id}/games/${a}`, { method: "DELETE" })).status).toBe(200);
      expect((await t.api("/api/lists/order", { method: "PUT", json: { ids: [id] } })).status).toBe(200);
      expect((await read(t.api("/api/lists")))[0]).toMatchObject({ name: "Zz L", gameIds: [b], covers: [{ owned: true }] });
      expect((await t.api(`/api/lists/${id}/games`, { method: "POST", json: { gameIds: [a] } })).status).toBe(200);
      const several = await read(t.api(`/api/lists/${id}/games/remove`, { method: "POST", json: { gameIds: [a, b] } }));
      expect(several.result.gameIds).toEqual([]);
      expect((await t.api(`/api/lists/${id}/games/remove`, { method: "POST", json: { gameIds: [a] } })).status).toBe(404);
      expect((await t.api(`/api/lists/${id}/games/remove`, { method: "POST", json: { gameIds: [] } })).status).toBe(400);
      expect((await t.api(`/api/activity/${several.activityId}/undo`, { method: "POST" })).status).toBe(200);
      expect((await read(t.api(`/api/lists/${id}`))).gameIds).toEqual([b, a]);
      expect((await t.api(`/api/lists/${id}/games/${a}`, { method: "DELETE" })).status).toBe(200);
      expect((await t.api("/api/lists/best?year=2026&genre=RPG&limit=5")).status).toBe(200);
      expect((await t.api("/api/lists/best?limit=0")).status).toBe(400);
      expect((await t.api("/api/lists", { method: "POST", json: { name: "" } })).status).toBe(400);
      expect((await t.api("/api/lists/999")).status).toBe(404);
      const del = await read(t.api(`/api/lists/${id}`, { method: "DELETE" }));
      expect(del.result.name).toBe("Zz L");
      expect((await t.api(`/api/activity/${del.activityId}/undo`, { method: "POST" })).status).toBe(200);
      expect((await t.api("/api/activity?area=list")).status).toBe(200);
      expect((await read(t.api("/api/activity?area=list"))).items.length).toBeGreaterThan(0);
      expect((await t.app.request("/api/lists")).status).toBe(401);
    } finally {
      await t.close();
    }
  });
});

describe("undoing a removal after the game was put back", () => {
  it("leaves the game on the list once instead of failing", async () => {
    const { result: g } = await createGame(db, { title: "Zz Lantern" }, "ui");
    const { result: list } = await createList(db, { name: "Zz list", gameIds: [g.id] }, "ui");
    const removed = await removeListGame(db, list.id, g.id, "ui");
    await addListGames(db, list.id, [g.id], "ui");
    await undo(db, removed.activityId!, "ui");
    expect((await getList(db, list.id)).items.map((i) => i.game.id)).toEqual([g.id]);
  });
});
