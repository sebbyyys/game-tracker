import { afterEach, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { buildRuns } from "@gt/core";
import { undo } from "../src/activity.ts";
import type { Db } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";
import {
  addRunNote,
  addSession,
  createGame,
  endRun,
  getGame,
  markComplete,
  mergeWithPreviousRun,
  splitRun,
  startPlaying,
  updatePlaythrough,
} from "../src/services/index.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";
import { body, setupSync, type Fake } from "./steam-helpers.ts";

const today = "2026-12-12";
let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
});

async function setup() {
  const h = await testDb();
  close = h.close;
  return h.db;
}

/** Every row a split or merge may touch, whole. */
const snapshot = async (db: Db) => ({
  games: await db.select().from(schema.games).orderBy(asc(schema.games.id)),
  playthroughs: await db.select().from(schema.playthroughs).orderBy(asc(schema.playthroughs.id)),
  sessions: await db.select().from(schema.playSessions).orderBy(asc(schema.playSessions.id)),
  notes: await db.select().from(schema.runNotes).orderBy(asc(schema.runNotes.id)),
  completions: await db.select().from(schema.completions).orderBy(asc(schema.completions.id)),
});

/** Dates every row in the past, so that an Undo which stamped a new time would show. */
async function age(db: Db) {
  const at = new Date("2025-01-01T00:00:00Z");
  const stamps = { createdAt: at, updatedAt: at };
  await db.update(schema.playthroughs).set(stamps);
  await db.update(schema.runNotes).set(stamps);
  await db.update(schema.completions).set(stamps);
  await db.update(schema.playSessions).set({ createdAt: at });
}

const runsOf = async (db: Db, gameId: number) => {
  const d = await getGame(db, gameId);
  return buildRuns(d.game, d.playthroughs, d.completions);
};
const total = async (db: Db, gameId: number) => (await runsOf(db, gameId)).reduce((n, r) => n + (r.runMin ?? 0), 0);
const game = async (db: Db, title = "Lantern Deep") => (await createGame(db, { title }, "ui")).result;
const start = async (db: Db, gameId: number, startedOn: string, mode: "new" | "continue" = "new") =>
  (await startPlaying(db, gameId, { target: "Main", startedOn, mode, today }, "ui")).result.playthrough!;
const play = (db: Db, ptId: number, playedOn: string, minutes: number) => addSession(db, ptId, { playedOn, minutes, today }, "ui");
const steamTotal = (db: Db, gameId: number, min: number) => db.update(schema.games).set({ steamPlaytimeMin: min }).where(eq(schema.games.id, gameId));
const ptRow = async (db: Db, id: number) => (await db.select().from(schema.playthroughs).where(eq(schema.playthroughs.id, id)))[0]!;
const split = (db: Db, id: number, date: string, ended: "stopped" | "shelved" | "dropped" | "completed" = "stopped") => splitRun(db, id, { date, earlier: { ended }, today }, "ui");
const merge = (db: Db, id: number) => mergeWithPreviousRun(db, id, today, "ui");

describe("split a run", () => {
  it("moves sessions, notes and area history from the day on, and Undo puts every row back", async () => {
    const db = await setup();
    const g = await game(db);
    const pt = await start(db, g.id, "2025-01-01");
    await play(db, pt.id, "2025-01-02", 60);
    await play(db, pt.id, "2025-03-01", 100);
    await play(db, pt.id, "2025-03-05", 20);
    await updatePlaythrough(db, pt.id, { currentArea: "Sunken gate", name: "Blind", review: "Good so far" }, today, "ui");
    await addRunNote(db, pt.id, { text: "First steps", notedOn: "2025-01-02", today }, "ui");
    await addRunNote(db, pt.id, { text: "Back again", notedOn: "2025-03-01", today }, "ui");
    await age(db);
    const before = await snapshot(db);

    const r = await split(db, pt.id, "2025-03-01", "shelved");
    const { earlier, later } = r.result;
    expect(earlier).toMatchObject({ id: pt.id, active: false, result: "shelved", playedMin: 60, name: "Blind", endedOn: "2025-01-02", review: null, currentArea: null });
    expect(later).toMatchObject({ active: true, clockStartMin: 60, playedMin: 180, startedOn: "2025-03-01", lastPlayedOn: "2025-03-05", review: "Good so far", currentArea: "Sunken gate", name: null });
    const after = await snapshot(db);
    expect(after.sessions.map((s) => s.playthroughId)).toEqual([pt.id, later.id, later.id]);
    expect(after.sessions.map((s) => s.minutes)).toEqual([60, 100, 20]);
    // The area history entry is dated today, so it goes with the second part, like the note of 1 March.
    expect(after.notes.filter((n) => n.playthroughId === later.id).map((n) => n.text).sort()).toEqual(["Back again", "Sunken gate"]);
    expect(after.games).toEqual(before.games);
    expect((await runsOf(db, g.id)).map((x) => [x.label, x.status, x.runMin])).toEqual([["Blind", "shelved", 60], ["Run 2", "playing", 120]]);
    const [log] = await db.select().from(schema.activity).where(eq(schema.activity.id, r.activityId));
    expect(log).toMatchObject({ action: "playthrough.split", summary: "Split Blind of Lantern Deep on 1 Mar 2025" });

    await undo(db, r.activityId, "ui");
    expect(await snapshot(db)).toEqual(before);
  });

  it("splits a finished run: the completion follows its day, filled-in hours become the second part's", async () => {
    const db = await setup();
    const g = await game(db);
    const pt = await start(db, g.id, "2025-01-01");
    await play(db, pt.id, "2025-01-02", 60);
    await play(db, pt.id, "2025-03-01", 120);
    await markComplete(db, g.id, { completedOn: "2025-03-01", score: 8, today }, "ui");
    await age(db);
    const before = await snapshot(db);
    const r = await split(db, pt.id, "2025-03-01", "completed");
    const after = await snapshot(db);
    expect(after.completions.map((c) => [c.playthroughId, c.playedMin, c.score, c.completedOn, c.startedOn])).toEqual([
      [r.result.later.id, 120, 8, "2025-03-01", "2025-03-01"],
      [pt.id, 60, null, "2025-01-02", "2025-01-01"],
    ]);
    expect(await total(db, g.id)).toBe(180);
    expect((await getGame(db, g.id)).game.status).toBe("completed");
    await undo(db, r.activityId, "ui");
    expect(await snapshot(db)).toEqual(before);
  });

  it("leaves typed hours on a completion as they are", async () => {
    const db = await setup();
    const g = await game(db);
    const pt = await start(db, g.id, "2025-01-01");
    await play(db, pt.id, "2025-01-02", 60);
    await play(db, pt.id, "2025-03-01", 120);
    await markComplete(db, g.id, { completedOn: "2025-03-01", playedMin: 999, today }, "ui");
    const r = await split(db, pt.id, "2025-03-01");
    expect((await snapshot(db)).completions).toMatchObject([{ playthroughId: r.result.later.id, playedMin: 999 }]);
  });
});

describe("merge a run with the one before", () => {
  it("keeps one row with everything from both, adds up same-day sync rows, and Undo puts every row back", async () => {
    const db = await setup();
    const g = await game(db);
    const first = await start(db, g.id, "2025-01-01");
    await play(db, first.id, "2025-01-05", 30);
    await db.insert(schema.playSessions).values({ playthroughId: first.id, playedOn: "2025-02-01", minutes: 40, source: "steam", note: "From Steam" });
    await db.update(schema.playthroughs).set({ playedMin: 70, review: "Slow start", notes: "a" }).where(eq(schema.playthroughs.id, first.id));
    await addRunNote(db, first.id, { text: "One", notedOn: "2025-01-05", today }, "ui");
    await endRun(db, g.id, { result: "shelved", endedOn: "2025-02-01", today }, "ui");
    const second = await start(db, g.id, "2025-02-01");
    await db.insert(schema.playSessions).values({ playthroughId: second.id, playedOn: "2025-02-01", minutes: 15, source: "steam", note: "From Steam" });
    await play(db, second.id, "2025-02-01", 5);
    await db.update(schema.playthroughs).set({ playedMin: second.playedMin + 20 }).where(eq(schema.playthroughs.id, second.id));
    await updatePlaythrough(db, second.id, { review: "Better", target: "100%", onHold: true, name: "Again" }, today, "ui");
    await addRunNote(db, second.id, { text: "Two", notedOn: "2025-02-01", today }, "ui");
    await age(db);
    const before = await snapshot(db);
    const time = await total(db, g.id);

    const r = await merge(db, second.id);
    expect(r.result).toMatchObject({ id: first.id, active: true, onHold: true, target: "100%", result: null, endedOn: null, name: "Again", review: "Slow start\n\nBetter", notes: "a", startedOn: "2025-01-01", clockStartMin: 0, playedMin: time });
    const after = await snapshot(db);
    expect(after.playthroughs.map((p) => p.id)).toEqual([first.id]);
    expect(after.sessions.map((s) => [s.playthroughId, s.playedOn, s.source, s.minutes])).toEqual([
      [first.id, "2025-01-05", "manual", 30],
      [first.id, "2025-02-01", "steam", 55],
      [first.id, "2025-02-01", "manual", 5],
    ]);
    expect(after.notes.map((n) => n.playthroughId)).toEqual([first.id, first.id]);
    expect(await total(db, g.id)).toBe(time);
    expect(after.games).toEqual(before.games);
    const [log] = await db.select().from(schema.activity).where(eq(schema.activity.id, r.activityId));
    expect(log).toMatchObject({ action: "playthrough.merge", summary: "Merged two runs of Lantern Deep" });

    await undo(db, r.activityId, "ui");
    expect(await snapshot(db)).toEqual(before);
    // Ids are handed out past the restored rows again.
    await expect(split(db, first.id, "2025-02-01")).resolves.toBeTruthy();
  });

  it("relinks the later run's completion with filled-in hours as the merged time, typed ones untouched", async () => {
    const db = await setup();
    for (const [title, typed, hours] of [["Filled", undefined, 150], ["Typed", 999, 999]] as const) {
      const g = await game(db, title);
      const first = await start(db, g.id, "2025-01-01");
      await play(db, first.id, "2025-01-02", 100);
      await endRun(db, g.id, { result: "shelved", endedOn: "2025-01-03", today }, "ui");
      const second = await start(db, g.id, "2025-02-01");
      await play(db, second.id, "2025-02-02", 50);
      await markComplete(db, g.id, { completedOn: "2025-02-03", ...(typed ? { playedMin: typed } : {}), today }, "ui");
      await age(db);
      const before = await snapshot(db);
      const r = await merge(db, second.id);
      const done = (await db.select().from(schema.completions).where(eq(schema.completions.gameId, g.id)))[0]!;
      expect(done).toMatchObject({ playthroughId: first.id, playedMin: hours, startedOn: "2025-01-01" });
      await undo(db, r.activityId, "ui");
      expect(await snapshot(db)).toEqual(before);
    }
  });

  it("refuses a finished earlier run and a run with nothing before it", async () => {
    const db = await setup();
    const g = await game(db);
    const first = await start(db, g.id, "2025-01-01");
    await play(db, first.id, "2025-01-02", 100);
    await markComplete(db, g.id, { completedOn: "2025-01-03", today }, "ui");
    const second = await start(db, g.id, "2025-02-01");
    await expect(merge(db, second.id)).rejects.toThrow("Run 1 is finished, so it stays its own run.");
    await expect(merge(db, first.id)).rejects.toThrow("There is no run before this one.");
  });
});

describe("total time stays the same", () => {
  for (const steam of [null, 1000]) {
    it(`first run and replay, ${steam ? "with a Steam total above the logged time" : "logged time only"}`, async () => {
      const db = await setup();
      // A finished first run and a replay, which is split and merged back.
      const g = await game(db);
      const first = await start(db, g.id, "2025-01-01");
      await play(db, first.id, "2025-01-02", 200);
      await play(db, first.id, "2025-01-09", 100);
      await markComplete(db, g.id, { completedOn: "2025-01-10", today }, "ui");
      const replay = await start(db, g.id, "2025-05-01");
      await play(db, replay.id, "2025-05-02", 90);
      await play(db, replay.id, "2025-06-02", 60);
      if (steam) await steamTotal(db, g.id, steam);
      const time = await total(db, g.id);
      const r = await split(db, replay.id, "2025-06-01");
      expect(await total(db, g.id)).toBe(time);
      await merge(db, r.result.later.id);
      expect(await total(db, g.id)).toBe(time);

      // The first run itself, split and merged back.
      const h = await game(db, "Other");
      const only = await start(db, h.id, "2025-01-01");
      await play(db, only.id, "2025-01-02", 200);
      await play(db, only.id, "2025-03-02", 100);
      if (steam) await steamTotal(db, h.id, steam);
      const mine = await total(db, h.id);
      expect(mine).toBe(steam ?? 300);
      const s = await split(db, only.id, "2025-03-01");
      expect(await total(db, h.id)).toBe(mine);
      await merge(db, s.result.later.id);
      expect(await total(db, h.id)).toBe(mine);
      expect(await ptRow(db, only.id)).toMatchObject({ clockStartMin: 0 });
    });
  }

  it("moves the clock's start when merging would let Steam's total add time", async () => {
    const db = await setup();
    const g = await game(db);
    const first = await start(db, g.id, "2025-01-01");
    await play(db, first.id, "2025-01-02", 100);
    await endRun(db, g.id, { result: "shelved", endedOn: "2025-01-03", today }, "ui");
    await steamTotal(db, g.id, 400);
    const second = (await startPlaying(db, g.id, { target: "Main", startedOn: "2025-02-01", clockStartMin: 400, today }, "ui")).result.playthrough!;
    await play(db, second.id, "2025-02-02", 60);
    await steamTotal(db, g.id, 500);
    expect(await total(db, g.id)).toBe(200);
    await merge(db, second.id);
    expect(await total(db, g.id)).toBe(200);
    expect(await ptRow(db, first.id)).toMatchObject({ clockStartMin: 300, playedMin: 500 });
  });
});

describe("Steam sync after a split or merge", () => {
  it("keeps adding to the run being played, one row per day", async () => {
    const f: Fake = { requests: [], owned: { 10: { name: "Lantern Deep", min: 0, last: "2026-12-01" } }, wishlist: [], store: {} };
    const clock = { now: new Date("2026-12-01T20:00:00Z") };
    const t = await setupSync(f, clock);
    close = t.close;
    const g = await t.add({ title: "Lantern Deep", status: "playing" }, { steamAppId: 10, steamPlaytimeMin: 0 });
    const run = async (day: string, min: number) => {
      f.owned[10] = { name: "Lantern Deep", min, last: day };
      clock.now = new Date(`${day}T20:00:00Z`);
      await t.sync.run();
    };
    const rows = async () => (await t.db.select().from(schema.playSessions).orderBy(asc(schema.playSessions.playedOn), asc(schema.playSessions.id))).map((s) => [s.playthroughId, s.playedOn, s.minutes]);
    await run("2026-12-02", 60);
    await run("2026-12-09", 90);
    const [first] = await t.db.select().from(schema.playthroughs);

    const split = await body(await t.api(`/api/playthroughs/${first!.id}/split`, { method: "POST", json: { date: "2026-12-09", earlier: { ended: "stopped" } } }));
    const later = split.result.later.id as number;
    await run("2026-12-09", 110);
    expect(await rows()).toEqual([[first!.id, "2026-12-02", 60], [later, "2026-12-09", 50]]);
    expect(await total(t.db, g.id)).toBe(110);

    const merged = await t.api(`/api/playthroughs/${later}/merge-previous`, { method: "POST" });
    expect(merged.status).toBe(200);
    await run("2026-12-09", 125);
    await run("2026-12-10", 140);
    expect(await rows()).toEqual([[first!.id, "2026-12-02", 60], [first!.id, "2026-12-09", 65], [first!.id, "2026-12-10", 15]]);
    expect(await total(t.db, g.id)).toBe(140);
  });
});

describe("routes", () => {
  it("answers in plain words, needs signing in and undoes through the change log", async () => {
    const t = await testApp();
    close = t.close;
    const g = await game(t.db);
    const pt = await start(t.db, g.id, "2025-01-01");
    await play(t.db, pt.id, "2025-01-02", 60);
    await play(t.db, pt.id, "2025-03-01", 60);
    const post = (path: string, json?: object) => t.api(path, { method: "POST", json });

    const refused = await post(`/api/playthroughs/${pt.id}/split`, { date: "2025-04-01", earlier: { ended: "stopped" } });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(await refused.json())).toContain("There is no session on or after that day");
    expect((await post(`/api/playthroughs/999/split`, { date: "2025-03-01", earlier: { ended: "stopped" } })).status).toBe(404);
    expect((await post(`/api/playthroughs/${pt.id}/split`, { date: "soon", earlier: { ended: "stopped" } })).status).toBe(400);
    expect((await post(`/api/playthroughs/${pt.id}/merge-previous`)).status).toBe(400);
    expect((await t.app.request(`/api/playthroughs/${pt.id}/merge-previous`, { method: "POST" })).status).toBe(401);

    const done = await post(`/api/playthroughs/${pt.id}/split`, { date: "2025-03-01", name: "Second", earlier: { ended: "dropped" } });
    expect(done.status).toBe(200);
    const r = await body(done);
    expect(r.result).toMatchObject({ earlier: { result: "dropped" }, later: { name: "Second", active: true } });
    expect((await post(`/api/activity/${r.activityId}/undo`)).status).toBe(200);
    expect((await snapshot(t.db)).playthroughs).toHaveLength(1);
    const doc = await (await t.app.request("/api/openapi.json")).json();
    expect(Object.keys((doc as { paths: object }).paths)).toEqual(expect.arrayContaining(["/api/playthroughs/{id}/split", "/api/playthroughs/{id}/merge-previous"]));
  });
});
