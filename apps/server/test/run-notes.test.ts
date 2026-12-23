import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { listActivity, undo } from "../src/activity.ts";
import { exportBackup, parseBackup, restoreBackup, sectionCounts, type BackupFile } from "../src/backup/json.ts";
import { verifyBackupFile } from "../src/backup/verify.ts";
import { connectPglite, migrationsFolder, type Db, type DbHandle } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  addRunNote,
  createGame,
  deleteGame,
  deletePlaythrough,
  deleteRunNote,
  endRun,
  getGame,
  mergeGames,
  resetAllData,
  resetCounts,
  startPlaying,
  updatePlaythrough,
  updateRunNote,
} from "../src/services/index.ts";
import { recordExamples, setupView } from "../src/services/setup.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";

const today = "2026-12-12";
let h: DbHandle;
let db: Db;
const extra: DbHandle[] = [];
const dirs: string[] = [];

beforeEach(async () => {
  h = await testDb();
  db = h.db;
});
afterEach(async () => {
  await h.close();
  for (const x of extra.splice(0)) await x.close();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

/** A made-up game being played, started before today. */
async function playing(title = "Zz Notes Game", startedOn = "2026-12-01") {
  const g = (await createGame(db, { title }, "ui")).result;
  const pt = (await startPlaying(db, g.id, { target: "Main", startedOn, today }, "ui")).result.playthrough!;
  return { g, pt };
}

/** What an import leaves behind: a value in the box with no history. */
const boxHolds = (id: number, values: { currentArea: string; lastPlayedOn?: string | null; startedOn?: string | null }) =>
  db.update(schema.playthroughs).set(values).where(eq(schema.playthroughs.id, id));

const rowsOf = async (from: Db = db) =>
  (await from.select().from(schema.runNotes).orderBy(schema.runNotes.notedOn, schema.runNotes.id)).map((n) => ({
    kind: n.kind,
    notedOn: n.notedOn,
    text: n.text,
  }));
const area = async (id: number) => (await db.select().from(schema.playthroughs).where(eq(schema.playthroughs.id, id)))[0]!.currentArea;
const setArea = (id: number, currentArea: string | null, on = today) => updatePlaythrough(db, id, { currentArea }, on, "ui");

describe("journal notes", () => {
  it("adds a trimmed note dated today, or any past day, to an open or closed run", async () => {
    const { g, pt } = await playing();
    const a = await addRunNote(db, pt.id, { text: "  Beat the boss  \n", today }, "ui");
    expect(a.result).toEqual({ id: a.result.id, playthroughId: pt.id, notedOn: today, kind: "note", text: "Beat the boss" });
    await addRunNote(db, pt.id, { text: "Before the run began", notedOn: "2026-11-01", today }, "ui");
    await endRun(db, g.id, { result: "shelved", today }, "ui");
    await addRunNote(db, pt.id, { text: "Written after shelving", notedOn: "2026-12-05", today }, "ui");

    const journal = (await getGame(db, g.id)).playthroughs[0]!.journal;
    expect(journal.map((n) => [n.notedOn, n.text])).toEqual([
      ["2026-11-01", "Before the run began"],
      ["2026-12-05", "Written after shelving"],
      [today, "Beat the boss"],
    ]);
    expect((await listActivity(db))[0]!.summary).toBe("Added a note to Zz Notes Game");
  });

  it("refuses an empty, too long or future note, and an unknown run", async () => {
    const { g, pt } = await playing();
    const add = (text: string, notedOn?: string) => addRunNote(db, pt.id, { text, notedOn, today }, "ui");
    await expect(add("   ")).rejects.toThrow("Write something in the note first.");
    await expect(add("x".repeat(2001))).rejects.toThrow("A note can have at most 2000 characters.");
    await expect(add("later", "2026-12-13")).rejects.toThrow("A note can't be dated in the future.");
    await expect(add("when", "2026-02-30")).rejects.toThrow(ValidationError);
    expect((await add(`  ${"x".repeat(2000)}  `)).result.text).toHaveLength(2000);
    await expect(addRunNote(db, 999, { text: "a", today }, "ui")).rejects.toThrow(NotFoundError);

    const note = (await getGame(db, g.id)).playthroughs[0]!.journal[0]!;
    await expect(updateRunNote(db, note.id, { text: " " }, today, "ui")).rejects.toThrow(ValidationError);
    await expect(updateRunNote(db, note.id, { notedOn: "2026-12-13" }, today, "ui")).rejects.toThrow("future");
    await deleteGame(db, g.id, "ui");
    await expect(add("gone")).rejects.toThrow(NotFoundError);
    await expect(updateRunNote(db, note.id, { text: "gone" }, today, "ui")).rejects.toThrow("That note doesn't exist.");
    await expect(deleteRunNote(db, note.id, "ui")).rejects.toThrow("That note doesn't exist.");
  });

  it("undoes adding, editing and deleting, one step each", async () => {
    const { pt } = await playing();
    const added = await addRunNote(db, pt.id, { text: "first", notedOn: "2026-12-03", today }, "ui");
    await undo(db, added.activityId, "ui");
    expect(await rowsOf()).toEqual([]);

    const { result: note } = await addRunNote(db, pt.id, { text: "second", notedOn: "2026-12-03", today }, "ui");
    const edited = await updateRunNote(db, note.id, { text: "second, fixed", notedOn: "2026-12-04" }, today, "ui");
    expect(edited.result).toMatchObject({ text: "second, fixed", notedOn: "2026-12-04" });
    await undo(db, edited.activityId, "ui");
    expect(await rowsOf()).toEqual([{ kind: "note", notedOn: "2026-12-03", text: "second" }]);

    const deleted = await deleteRunNote(db, note.id, "ui");
    expect(deleted.result).toMatchObject({ id: note.id, text: "second" });
    expect(await rowsOf()).toEqual([]);
    await undo(db, deleted.activityId, "ui");
    expect(await rowsOf()).toEqual([{ kind: "note", notedOn: "2026-12-03", text: "second" }]);
    // The next new note doesn't collide with the one that came back.
    expect((await addRunNote(db, pt.id, { text: "third", today }, "ui")).result.id).toBeGreaterThan(note.id);
  });

  it("keeps the start of a run from being undone from under its notes", async () => {
    const g = (await createGame(db, { title: "Zz Notes Game" }, "ui")).result;
    const start = await startPlaying(db, g.id, { target: "Main", today }, "ui");
    const added = await addRunNote(db, start.result.playthrough!.id, { text: "hello", today }, "ui");
    await expect(undo(db, start.activityId, "ui")).rejects.toThrow(ConflictError);
    await undo(db, added.activityId, "ui");
    expect(await rowsOf()).toEqual([]);
  });
});

describe("Area history", () => {
  it("adds one entry a day and rewrites it for a second change that day", async () => {
    const { pt } = await playing();
    await setArea(pt.id, "Cvae", "2026-12-10");
    const fix = await setArea(pt.id, "Cave", "2026-12-10");
    expect(await rowsOf()).toEqual([{ kind: "area", notedOn: "2026-12-10", text: "Cave" }]);
    await setArea(pt.id, "Forest");
    expect(await rowsOf()).toEqual([
      { kind: "area", notedOn: "2026-12-10", text: "Cave" },
      { kind: "area", notedOn: today, text: "Forest" },
    ]);
    expect(fix.result.currentArea).toBe("Cave");
  });

  it("undoes a change and its entry together", async () => {
    const { pt } = await playing();
    const first = await setArea(pt.id, "Cvae");
    const fix = await setArea(pt.id, "Cave");
    // The earlier change can't be undone under the later one.
    await expect(undo(db, first.activityId, "ui")).rejects.toThrow(ConflictError);
    await undo(db, fix.activityId, "ui");
    expect(await area(pt.id)).toBe("Cvae");
    expect(await rowsOf()).toEqual([{ kind: "area", notedOn: today, text: "Cvae" }]);
    await undo(db, first.activityId, "ui");
    expect(await area(pt.id)).toBeNull();
    expect(await rowsOf()).toEqual([]);
  });

  it.each([
    ["last played", { lastPlayedOn: "2026-12-08", startedOn: "2026-12-01" }, "2026-12-08"],
    ["started", { lastPlayedOn: null, startedOn: "2026-12-02" }, "2026-12-02"],
  ])("first keeps what was in the box, dated by when it was %s", async (_name, dates, expected) => {
    const { pt } = await playing();
    await boxHolds(pt.id, { currentArea: "Harbour", ...dates });
    const change = await setArea(pt.id, "Castle");
    expect(await rowsOf()).toEqual([
      { kind: "area", notedOn: expected, text: "Harbour" },
      { kind: "area", notedOn: today, text: "Castle" },
    ]);
    // Both entries and the box go back in one step.
    await undo(db, change.activityId, "ui");
    expect(await rowsOf()).toEqual([]);
    expect(await area(pt.id)).toBe("Harbour");
  });

  /** Undo the changes newest first; after each, the box and the history are what they were before it. */
  async function undoEach(id: number, steps: { activityId: number; box: string | null; texts: string[] }[]) {
    for (const step of steps) {
      await undo(db, step.activityId, "ui");
      expect(await area(id)).toBe(step.box);
      expect((await rowsOf()).map((n) => n.text)).toEqual(step.texts);
    }
  }

  it("fixes a typo made the same day without a second entry, after keeping the old value", async () => {
    const { pt } = await playing();
    await boxHolds(pt.id, { currentArea: "Harbour", lastPlayedOn: today });
    const typed = await setArea(pt.id, "Castel");
    const fixed = await setArea(pt.id, "Castle");
    expect(await rowsOf()).toEqual([
      { kind: "area", notedOn: today, text: "Harbour" },
      { kind: "area", notedOn: today, text: "Castle" },
    ]);
    await undoEach(pt.id, [
      { activityId: fixed.activityId, box: "Castel", texts: ["Harbour", "Castel"] },
      { activityId: typed.activityId, box: "Harbour", texts: [] },
    ]);
  });

  it("keeps both when the first change clears the box and a new value follows the same day", async () => {
    const { pt } = await playing();
    await boxHolds(pt.id, { currentArea: "Harbour", lastPlayedOn: today });
    const cleared = await setArea(pt.id, null);
    const typed = await setArea(pt.id, "Castle");
    expect(await rowsOf()).toEqual([
      { kind: "area", notedOn: today, text: "Harbour" },
      { kind: "area", notedOn: today, text: "Castle" },
    ]);
    await undoEach(pt.id, [
      { activityId: typed.activityId, box: null, texts: ["Harbour"] },
      { activityId: cleared.activityId, box: "Harbour", texts: [] },
    ]);
  });

  it("keeps the old value through change, clear and a new value on the day the run was last played", async () => {
    const { pt } = await playing();
    await boxHolds(pt.id, { currentArea: "Harbour", lastPlayedOn: today });
    const changed = await setArea(pt.id, "Castle");
    const cleared = await setArea(pt.id, null);
    const typed = await setArea(pt.id, "Forest");
    expect((await rowsOf()).map((n) => n.text)).toEqual(["Harbour", "Castle", "Forest"]);
    await undoEach(pt.id, [
      { activityId: typed.activityId, box: null, texts: ["Harbour", "Castle"] },
      { activityId: cleared.activityId, box: "Castle", texts: ["Harbour", "Castle"] },
      { activityId: changed.activityId, box: "Harbour", texts: [] },
    ]);
  });

  it("keeps a value an import put in the box, dated no earlier than the entry before it", async () => {
    const { pt } = await playing();
    await setArea(pt.id, "Cave", "2026-12-10");
    await boxHolds(pt.id, { currentArea: "Harbour", lastPlayedOn: "2026-12-03" });
    const typed = await setArea(pt.id, "Castle");
    expect(await rowsOf()).toEqual([
      { kind: "area", notedOn: "2026-12-10", text: "Cave" },
      { kind: "area", notedOn: "2026-12-10", text: "Harbour" },
      { kind: "area", notedOn: today, text: "Castle" },
    ]);
    await undoEach(pt.id, [{ activityId: typed.activityId, box: "Harbour", texts: ["Cave"] }]);
  });

  it("never rewrites a kept old value, even when an import puts it back in the box", async () => {
    const { pt } = await playing();
    await boxHolds(pt.id, { currentArea: "Harbour", lastPlayedOn: today });
    const cleared = await setArea(pt.id, null);
    await boxHolds(pt.id, { currentArea: "Harbour" });
    const typed = await setArea(pt.id, "Castle");
    expect((await rowsOf()).map((n) => n.text)).toEqual(["Harbour", "Castle"]);
    await undoEach(pt.id, [{ activityId: typed.activityId, box: "Harbour", texts: ["Harbour"] }]);
    await undoEach(pt.id, [{ activityId: cleared.activityId, box: "Harbour", texts: [] }]);
  });

  it("adds an entry instead of rewriting one that was edited by hand", async () => {
    const { g, pt } = await playing();
    await setArea(pt.id, "Cave", "2026-12-10");
    const entry = (await getGame(db, g.id)).playthroughs[0]!.journal[0]!;
    await updateRunNote(db, entry.id, { notedOn: today }, today, "ui");
    const typed = await setArea(pt.id, "Forest");
    expect((await rowsOf()).map((n) => n.text)).toEqual(["Cave", "Forest"]);
    await undoEach(pt.id, [{ activityId: typed.activityId, box: "Cave", texts: ["Cave"] }]);
  });

  it("keeps the history when the box is cleared, and stores what was there if there is none yet", async () => {
    const { pt } = await playing();
    await setArea(pt.id, "Cave", "2026-12-10");
    const cleared = await setArea(pt.id, "  ");
    expect(cleared.result.currentArea).toBeNull();
    expect(await rowsOf()).toEqual([{ kind: "area", notedOn: "2026-12-10", text: "Cave" }]);

    const other = await playing("Zz Notes Other");
    await boxHolds(other.pt.id, { currentArea: "Harbour", lastPlayedOn: "2026-12-07" });
    const gone = await setArea(other.pt.id, null);
    expect((await getGame(db, other.g.id)).playthroughs[0]!.journal.map((n) => [n.notedOn, n.text])).toEqual([["2026-12-07", "Harbour"]]);
    await undo(db, gone.activityId, "ui");
    expect((await getGame(db, other.g.id)).playthroughs[0]!.journal).toEqual([]);
    expect(await area(other.pt.id)).toBe("Harbour");
  });

  it("writes nothing when the box doesn't really change", async () => {
    const { pt } = await playing();
    await boxHolds(pt.id, { currentArea: " Harbour " });
    await setArea(pt.id, "Harbour");
    await updatePlaythrough(db, pt.id, { notes: "other field" }, today, "ui");
    expect(await rowsOf()).toEqual([]);
  });

  it("writes the history of a closed run too, and nothing when the edit is refused", async () => {
    const { g, pt } = await playing();
    await endRun(db, g.id, { result: "dropped", today }, "ui");
    await setArea(pt.id, "Swamp");
    await expect(updatePlaythrough(db, pt.id, { currentArea: "Desert", playedMin: 0, clockStartMin: 60 }, today, "ui")).rejects.toThrow(ValidationError);
    expect(await rowsOf()).toEqual([{ kind: "area", notedOn: today, text: "Swamp" }]);
  });

  it("can be edited or removed on its own, without touching the box", async () => {
    const { g, pt } = await playing();
    await setArea(pt.id, "Cave");
    const entry = (await getGame(db, g.id)).playthroughs[0]!.journal[0]!;
    const edited = await updateRunNote(db, entry.id, { text: "Deep cave", notedOn: "2026-12-04" }, today, "ui");
    expect(edited.result).toMatchObject({ kind: "area", text: "Deep cave", notedOn: "2026-12-04" });
    expect(await area(pt.id)).toBe("Cave");
    await deleteRunNote(db, entry.id, "ui");
    expect(await area(pt.id)).toBe("Cave");
    expect(await rowsOf()).toEqual([]);
  });
});

describe("notes go where their run goes", () => {
  it("delete a run, then undo: the notes come back", async () => {
    const { g, pt } = await playing();
    const added = await addRunNote(db, pt.id, { text: "keep me", notedOn: "2026-12-03", today }, "ui");
    await setArea(pt.id, "Cave");
    await endRun(db, g.id, { result: "dropped", today }, "ui");
    const before = await db.select().from(schema.runNotes).orderBy(schema.runNotes.id);

    const del = await deletePlaythrough(db, pt.id, "ui");
    expect(await rowsOf()).toEqual([]);
    await expect(undo(db, added.activityId, "ui")).rejects.toThrow(ConflictError);
    await undo(db, del.activityId, "ui");
    expect(await db.select().from(schema.runNotes).orderBy(schema.runNotes.id)).toEqual(before);
  });

  it("merge two games, then undo", async () => {
    const keep = (await createGame(db, { title: "Zz Notes Keep" }, "ui")).result;
    const drop = await playing("Zz Notes Drop");
    await addRunNote(db, drop.pt.id, { text: "from the other one", today }, "ui");
    const merged = await mergeGames(db, keep.id, drop.g.id, "ui");
    expect((await getGame(db, keep.id)).playthroughs[0]!.journal.map((n) => n.text)).toEqual(["from the other one"]);
    expect(await rowsOf()).toHaveLength(1); // merging writes no history
    await undo(db, merged.activityId, "ui");
    expect((await getGame(db, keep.id)).playthroughs).toEqual([]);
    expect((await getGame(db, drop.g.id)).playthroughs[0]!.journal.map((n) => n.text)).toEqual(["from the other one"]);
  });

  it("Start fresh counts and removes them", async () => {
    const { pt } = await playing();
    await addRunNote(db, pt.id, { text: "one", today }, "ui");
    await setArea(pt.id, "Cave");
    expect((await resetCounts(db)).runNotes).toBe(2);
    expect((await resetAllData(db, "ui")).runNotes).toBe(2);
    expect(await rowsOf()).toEqual([]);
  });

  it("a note on an example game counts as a change you made", async () => {
    const g = (await createGame(db, { title: "Zz Notes Example" }, "examples")).result;
    const pt = (await startPlaying(db, g.id, { target: "Main", today }, "examples")).result.playthrough!;
    await recordExamples(db);
    expect((await setupView(db, false))!.examples[0]!.changed).toBe(false);
    await addRunNote(db, pt.id, { text: "mine now", today }, "ui");
    expect((await setupView(db, false))!.examples[0]!.changed).toBe(true);
  });
});

describe("run notes in backups", () => {
  const withoutStamp = ({ exportedAt: _e, ...rest }: BackupFile) => rest;

  async function withNotes() {
    const { pt } = await playing();
    await addRunNote(db, pt.id, { text: "one", notedOn: "2026-12-03", today }, "ui");
    await setArea(pt.id, "Cave");
    const gone = await playing("Zz Notes Gone");
    await addRunNote(db, gone.pt.id, { text: "deleted game", today }, "ui");
    await deleteGame(db, gone.g.id, "ui");
    return { pt };
  }

  it("round-trips, leaving out the notes of deleted games", async () => {
    await withNotes();
    const first = await exportBackup(db);
    expect(first.version).toBe(1);
    expect(first.runNotes.map((n) => n.text)).toEqual(["one", "Cave"]);
    expect(sectionCounts(first).runNotes).toBe(2);

    const target = await testDb();
    extra.push(target);
    const restored = await restoreBackup(target.db, JSON.parse(JSON.stringify(first)), "ui");
    expect(restored.result.runNotes).toBe(2);
    expect(withoutStamp(await exportBackup(target.db))).toEqual(withoutStamp(first));
    const run = (await target.db.select().from(schema.playthroughs))[0]!;
    await addRunNote(target.db, run.id, { text: "new after restore", today }, "ui");
  });

  it("restores an older backup without the section, with no notes", async () => {
    await withNotes();
    const { runNotes: _n, ...old } = JSON.parse(JSON.stringify(await exportBackup(db))) as BackupFile;
    const restored = await restoreBackup(db, old, "ui");
    expect(restored.result).toMatchObject({ playthroughs: 1, runNotes: 0 });
    expect(await rowsOf()).toEqual([]);
  });

  it("is checked for broken references and counted by the restore test", async () => {
    await withNotes();
    const file = JSON.parse(JSON.stringify(await exportBackup(db))) as BackupFile;
    const broken = { ...file, runNotes: [{ ...file.runNotes[0]!, playthroughId: 999 }] };
    expect(() => parseBackup(broken)).toThrow(/run note \d+ refers to playthrough 999/);
    expect(() => parseBackup({ ...file, runNotes: [file.runNotes[0], file.runNotes[0]] })).toThrow("appears twice");

    const dir = await mkdtemp(join(tmpdir(), "gt-notes-"));
    dirs.push(dir);
    const path = join(dir, "backup.json");
    await writeFile(path, JSON.stringify(file));
    expect((await verifyBackupFile(db, path, { expected: sectionCounts(file) })).status).toBe("passed");
    const off = await verifyBackupFile(db, path, { expected: { ...sectionCounts(file), runNotes: 3 } });
    expect(off).toMatchObject({ status: "failed", detail: expect.stringContaining("run notes: expected 3, found 2") });
    expect(await rowsOf()).toHaveLength(3); // the trial run changed nothing
  });
});

describe("run notes API", () => {
  it("adds, edits, deletes and undoes, and shows the journal on the game only", async () => {
    const t = await testApp();
    extra.push({ db: t.db, close: t.close, ping: async () => {} });
    const read = async (r: Response | Promise<Response>) => JSON.parse(await (await r).text());
    const game = await read(t.api("/api/games", { method: "POST", json: { title: "Zz Notes Api" } }));
    const started = await read(t.api(`/api/games/${game.result.id}/start`, { method: "POST", json: { target: "Main" } }));
    const pt = started.result.playthrough.id as number;

    const added = await t.api(`/api/playthroughs/${pt}/notes`, { method: "POST", json: { text: " hi " } });
    expect(added.status).toBe(200);
    const note = await read(added);
    expect(note.activityId).toEqual(expect.any(Number));
    expect(note.result).toEqual({ id: expect.any(Number), playthroughId: pt, notedOn: today, kind: "note", text: "hi" });

    const future = await t.api(`/api/playthroughs/${pt}/notes`, { method: "POST", json: { text: "x", notedOn: "2026-12-13" } });
    expect(future.status).toBe(400);
    expect((await read(future)).error.message).toBe("A note can't be dated in the future.");
    expect((await t.api(`/api/playthroughs/${pt}/notes`, { method: "POST", json: {} })).status).toBe(400);
    expect((await t.api("/api/playthroughs/999/notes", { method: "POST", json: { text: "x" } })).status).toBe(404);
    expect((await t.app.request(`/api/playthroughs/${pt}/notes`, { method: "POST" })).status).toBe(401);

    // The Area box, through the API: "today" is the app's.
    await t.api(`/api/playthroughs/${pt}`, { method: "PATCH", json: { currentArea: "Cave" } });
    const detail = await read(t.api(`/api/games/${game.result.id}`));
    expect(detail.playthroughs[0].journal.map((n: { kind: string; notedOn: string; text: string }) => [n.kind, n.notedOn, n.text])).toEqual([
      ["note", today, "hi"],
      ["area", today, "Cave"],
    ]);
    for (const path of ["/api/games", "/api/views/playing"]) expect(await (await t.api(path)).text()).not.toContain("journal");

    const patched = await read(t.api(`/api/run-notes/${note.result.id}`, { method: "PATCH", json: { notedOn: "2026-12-01" } }));
    expect(patched.result).toMatchObject({ text: "hi", notedOn: "2026-12-01" });
    const removed = await read(t.api(`/api/run-notes/${note.result.id}`, { method: "DELETE" }));
    expect(removed.result.id).toBe(note.result.id);
    expect((await t.api(`/api/run-notes/${note.result.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await t.api(`/api/activity/${removed.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect((await read(t.api(`/api/games/${game.result.id}`))).playthroughs[0].journal).toHaveLength(2);
  });
});

describe("migration 0028 (run notes)", () => {
  it("adds only the new table to a database that already has runs", async () => {
    const tmp = await mkdtemp(join(tmpdir(), "gt-mig28-"));
    dirs.push(tmp);
    await cp(migrationsFolder(), join(tmp, "drizzle"), { recursive: true });
    const journalPath = join(tmp, "drizzle/meta/_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8"));
    const dataDir = join(tmp, "pg");
    /** The database, migrated no further than `last`: later migrations change other things. */
    const connectAt = async (last: number): Promise<DbHandle> => {
      await writeFile(journalPath, JSON.stringify({ ...journal, entries: journal.entries.filter((e: { idx: number }) => e.idx <= last) }));
      process.env.MIGRATIONS_DIR = join(tmp, "drizzle");
      try {
        return await connectPglite(dataDir);
      } finally {
        delete process.env.MIGRATIONS_DIR;
      }
    };
    const old = await connectAt(27);
    await old.db.execute(sql`insert into games (title, title_key, status) values ('Zz A', 'zz a', 'playing')`);
    await old.db.execute(sql`insert into playthroughs (game_id, active, played_min, current_area) values (1, true, 30, 'Harbour')`);
    await old.db.execute(sql`insert into play_sessions (playthrough_id, played_on, minutes) values (1, '2026-12-10', 30)`);

    const query = async (x: Db, q: ReturnType<typeof sql>) => ((await x.execute(q)) as unknown as { rows: Record<string, unknown>[] }).rows;
    const picture = async (x: Db) => ({
      columns: await query(x, sql`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name <> 'run_notes' order by 1, 2`),
      indexes: await query(x, sql`select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' and tablename <> 'run_notes' order by 1, 2`),
      constraints: await query(x, sql`select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as d from pg_constraint where connamespace = 'public'::regnamespace and conrelid::regclass::text <> 'run_notes' order by 1, 2`),
      games: await query(x, sql`select * from games`),
      playthroughs: await query(x, sql`select * from playthroughs`),
      sessions: await query(x, sql`select * from play_sessions`),
    });
    const before = await picture(old.db);
    await old.close();

    const upgraded = await connectAt(28);
    extra.push(upgraded);
    expect(await picture(upgraded.db)).toEqual(before);
    expect(await rowsOf(upgraded.db)).toEqual([]);
    await upgraded.db.execute(sql`insert into run_notes (playthrough_id, noted_on, text) values (1, '2026-12-10', 'a')`);
    expect((await rowsOf(upgraded.db))[0]!.kind).toBe("note");
    await expect(upgraded.db.execute(sql`insert into run_notes (playthrough_id, noted_on, text) values (1, '2026-12-10', '')`)).rejects.toThrow();
    await expect(upgraded.db.execute(sql`insert into run_notes (playthrough_id, noted_on, kind, text) values (1, '2026-12-10', 'other', 'a')`)).rejects.toThrow();
    await upgraded.db.execute(sql`delete from playthroughs where id = 1`);
    expect(await rowsOf(upgraded.db)).toEqual([]);
  });
});
