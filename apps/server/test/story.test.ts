import { afterEach, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { undo } from "../src/activity.ts";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import type { Db } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";
import {
  addSession,
  bulkRunAction,
  continueFor100,
  createGame,
  endRun,
  getGame,
  markComplete,
  mergeWithPreviousRun,
  moveToBacklog,
  splitRun,
  startPlaying,
  updateCompletion,
  updatePlaythrough,
} from "../src/services/index.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";

const today = "2026-12-12";
let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function setup() {
  const h = await testDb();
  close = h.close;
  return h.db;
}

const game = async (db: Db, title = "Lantern Vale") => (await createGame(db, { title }, "ui")).result;
const start = async (db: Db, gameId: number, startedOn = "2026-01-01") => (await startPlaying(db, gameId, { target: "Main", startedOn, today }, "ui")).result.playthrough!;
const play = (db: Db, ptId: number, playedOn: string, minutes: number) => addSession(db, ptId, { playedOn, minutes, today }, "ui");
const patch = (db: Db, ptId: number, p: Parameters<typeof updatePlaythrough>[2]) => updatePlaythrough(db, ptId, p, today, "ui");
const complete = (db: Db, gameId: number, over: Partial<Parameters<typeof markComplete>[2]> = {}) => markComplete(db, gameId, { today, ...over }, "ui");
const runs = (db: Db) => db.select().from(schema.playthroughs).orderBy(asc(schema.playthroughs.id));
const comps = (db: Db) => db.select().from(schema.completions).orderBy(asc(schema.completions.id));
const snapshot = async (db: Db) => ({
  status: (await db.select().from(schema.games)).map((g) => g.status),
  runs: await runs(db),
  comps: await comps(db),
});

/** A game completed once: story on 1 Mar at 32h, 40h in all, scored and reviewed. */
async function completed(db: Db) {
  const g = await game(db);
  const pt = await start(db, g.id);
  await play(db, pt.id, "2026-03-01", 1920);
  await play(db, pt.id, "2026-04-01", 480);
  const done = await complete(db, g.id, { completedOn: "2026-04-01", score: 8, recommend: "Yes", notes: "Lovely", storyOn: "2026-03-01", storyMin: 1920 });
  return { g, pt, completion: done.result.completion };
}

describe("story on a run", () => {
  it("saves, shows and undoes it", async () => {
    const db = await setup();
    const g = await game(db);
    const pt = await start(db, g.id);
    await play(db, pt.id, "2026-02-01", 600);
    const set = await patch(db, pt.id, { storyOn: "2026-02-01", storyMin: 600 });
    expect(set.result).toMatchObject({ storyOn: "2026-02-01", storyMin: 600, active: true });
    await undo(db, set.activityId, "ui");
    expect((await runs(db))[0]).toMatchObject({ storyOn: null, storyMin: null });
    // Either field on its own is fine.
    expect((await patch(db, pt.id, { storyMin: 30 })).result).toMatchObject({ storyOn: null, storyMin: 30 });
    expect((await patch(db, pt.id, { storyOn: "2026-02-01", storyMin: null })).result).toMatchObject({ storyOn: "2026-02-01", storyMin: null });
  });

  it("refuses a story that can't be", async () => {
    const db = await setup();
    const g = await game(db);
    const pt = await start(db, g.id);
    await play(db, pt.id, "2026-02-01", 600);
    await expect(patch(db, pt.id, { storyOn: "2026-12-13" })).rejects.toThrow("in the future");
    await expect(patch(db, pt.id, { storyOn: "2025-12-31" })).rejects.toThrow("before the start date");
    await expect(patch(db, pt.id, { storyMin: 601 })).rejects.toThrow("can't be more than the 10h 00m played");
    await expect(patch(db, pt.id, { storyMin: -1 })).rejects.toThrow();
    await patch(db, pt.id, { storyOn: "2026-02-01", storyMin: 600 });
    // Checked against the merged values: the other side moving is caught too.
    await expect(patch(db, pt.id, { startedOn: "2026-02-02" })).rejects.toThrow("before the start date");
    await expect(patch(db, pt.id, { playedMin: 500 })).rejects.toThrow("can't be more than");
    await expect(complete(db, g.id, { completedOn: "2026-01-20" })).rejects.toThrow("after the completion date");
    await expect(complete(db, g.id, { playedMin: 300 })).rejects.toThrow("can't be more than");
    await expect(bulkRunAction(db, [g.id], "complete", { date: "2026-01-20", today }, "ui")).rejects.toThrow("after the completion date");
  });

  it("leaves odd older values alone when something else is edited", async () => {
    const db = await setup();
    const g = await game(db);
    const pt = await start(db, g.id);
    await db.update(schema.playthroughs).set({ storyOn: "2025-01-01", storyMin: 999 });
    expect((await patch(db, pt.id, { notes: "still editable" })).result.notes).toBe("still editable");
  });

  it("goes to the completion when not given, and null clears it", async () => {
    const db = await setup();
    const a = await game(db, "Lantern Vale");
    const pa = await start(db, a.id);
    await play(db, pa.id, "2026-02-01", 600);
    await patch(db, pa.id, { storyOn: "2026-02-01", storyMin: 600 });
    expect((await complete(db, a.id)).result.completion).toMatchObject({ storyOn: "2026-02-01", storyMin: 600, completedOn: today });
    const b = await game(db, "Moss Harbour");
    const pb = await start(db, b.id);
    await play(db, pb.id, "2026-02-01", 600);
    await patch(db, pb.id, { storyOn: "2026-02-01", storyMin: 600 });
    expect((await complete(db, b.id, { storyOn: null, storyMin: null })).result.completion).toMatchObject({ storyOn: null, storyMin: null });
  });

  it("doesn't block completing when it is ahead of the logged time, as one read from Steam's total is", async () => {
    const db = await setup();
    const a = await game(db, "Lantern Vale");
    const pa = await start(db, a.id);
    await play(db, pa.id, "2026-02-01", 600);
    await db.update(schema.games).set({ steamPlaytimeMin: 3000 }).where(eq(schema.games.id, a.id));
    await patch(db, pa.id, { storyOn: "2026-02-01", storyMin: 2000 });
    const b = await game(db, "Moss Harbour");
    await start(db, b.id);
    // Both given by hand: still refused.
    await expect(complete(db, a.id, { playedMin: 600, storyMin: 2000 })).rejects.toThrow("can't be more than the 10h 00m");
    await bulkRunAction(db, [a.id, b.id], "complete", { today }, "ui");
    const [done] = await comps(db);
    expect(done).toMatchObject({ gameId: a.id, storyMin: 2000, playedMin: 2000 });
  });

  it("edits and validates it on a completion", async () => {
    const db = await setup();
    const { completion } = await completed(db);
    await expect(updateCompletion(db, completion.id, { storyOn: "2026-04-02" }, today, "ui")).rejects.toThrow("after the completion date");
    await expect(updateCompletion(db, completion.id, { completedOn: "2026-02-01" }, today, "ui")).rejects.toThrow("after the completion date");
    await expect(updateCompletion(db, completion.id, { storyMin: 2401 }, today, "ui")).rejects.toThrow("can't be more than the 40h 00m");
    const set = await updateCompletion(db, completion.id, { storyOn: null, storyMin: null }, today, "ui");
    expect(set.result).toMatchObject({ storyOn: null, storyMin: null });
    await undo(db, set.activityId, "ui");
    expect((await comps(db))[0]).toMatchObject({ storyOn: "2026-03-01", storyMin: 1920 });
  });
});

describe("continue for 100%", () => {
  it("reopens the run, and finishing changes the same completion", async () => {
    const db = await setup();
    const { g, pt, completion } = await completed(db);
    const before = await snapshot(db);
    const cont = await continueFor100(db, g.id, today, "ui");
    expect(cont.result.game.status).toBe("playing");
    expect(cont.result.playthrough).toMatchObject({ id: pt.id, active: true, target: "100%", storyOn: "2026-03-01", storyMin: 1920 });
    expect(await comps(db)).toEqual(before.comps);

    await play(db, pt.id, "2026-12-01", 1260);
    const playing = await snapshot(db);
    const done = await complete(db, g.id, { hundredPercent: true });
    expect(done.result.completion).toMatchObject({ id: completion.id, completedOn: today, playedMin: 3660, storyOn: "2026-03-01", storyMin: 1920, score: 8, recommend: "Yes", notes: "Lovely", startedOn: "2026-01-01", hundredPercent: true });
    expect(await comps(db)).toHaveLength(1);

    await undo(db, done.activityId, "ui");
    // The completion row is back exactly; the run only has a newer stamp, as after any Undo of a finish.
    const after = await snapshot(db);
    expect(after.comps).toEqual(playing.comps);
    expect(after).toMatchObject({ status: playing.status, runs: playing.runs.map(({ updatedAt: _, ...r }) => r) });
    // Bulk complete goes the same way.
    await bulkRunAction(db, [g.id], "complete", { today }, "ui");
    expect(await comps(db)).toHaveLength(1);
    await expect(continueFor100(db, g.id, today, "ui")).resolves.toBeTruthy();
  });

  it("notes the completion day as the story day when the completion has none", async () => {
    const db = await setup();
    const g = await game(db);
    const pt = await start(db, g.id);
    await play(db, pt.id, "2026-03-01", 600);
    await complete(db, g.id, { completedOn: "2026-03-01" });
    const cont = await continueFor100(db, g.id, today, "ui");
    expect(cont.result.playthrough).toMatchObject({ storyOn: "2026-03-01", storyMin: 600 });
    await complete(db, g.id);
    expect(await comps(db)).toMatchObject([{ completedOn: today, storyOn: "2026-03-01", storyMin: 600 }]);
  });

  it("makes a run for a completion without one, and undo takes it away", async () => {
    const db = await setup();
    const g = await game(db);
    await complete(db, g.id, { completedOn: "2025-05-05", playedMin: 900, score: 7, startedOn: "2025-04-01" });
    const before = await snapshot(db);
    const cont = await continueFor100(db, g.id, today, "ui");
    expect(cont.result.playthrough).toMatchObject({ startedOn: "2025-04-01", clockStartMin: 0, playedMin: 900, storyOn: "2025-05-05", storyMin: 900, target: "100%" });
    expect((await comps(db))[0]!.playthroughId).toBe(cont.result.playthrough!.id);
    await undo(db, cont.activityId, "ui");
    expect(await snapshot(db)).toEqual(before);
  });

  it("is only for a completed game that isn't at 100%", async () => {
    const db = await setup();
    const g = await game(db);
    await expect(continueFor100(db, g.id, today, "ui")).rejects.toThrow("Only a completed game");
    await complete(db, g.id, { hundredPercent: true });
    await expect(continueFor100(db, g.id, today, "ui")).rejects.toThrow("already at 100%");
  });

  it("keeps the old completion when the run is dropped or moved to the backlog", async () => {
    const db = await setup();
    const { g } = await completed(db);
    const before = (await comps(db))[0];
    await continueFor100(db, g.id, today, "ui");
    const dropped = await endRun(db, g.id, { result: "dropped", today }, "ui");
    expect(await comps(db)).toEqual([before]);
    await undo(db, dropped.activityId, "ui");
    await moveToBacklog(db, g.id, "ui");
    expect(await comps(db)).toEqual([before]);
  });

  it("stays one completion when the story is edited while playing", async () => {
    const db = await setup();
    const { g, pt, completion } = await completed(db);
    await continueFor100(db, g.id, today, "ui");
    await expect(patch(db, pt.id, { storyOn: null })).rejects.toThrow("changed but not removed");
    await expect(patch(db, pt.id, { storyOn: "2026-04-02" })).rejects.toThrow("after the completion date");
    const moved = await patch(db, pt.id, { storyOn: "2026-02-20", storyMin: 1900 });
    expect((await comps(db))[0]).toMatchObject({ storyOn: "2026-02-20", storyMin: 1900, completedOn: "2026-04-01" });
    await undo(db, moved.activityId, "ui");
    expect((await comps(db))[0]).toMatchObject({ storyOn: "2026-03-01", storyMin: 1920 });
    // And from the completion's side.
    await updateCompletion(db, completion.id, { storyOn: null }, today, "ui");
    expect((await runs(db))[0]).toMatchObject({ storyOn: "2026-04-01" });
    await updateCompletion(db, completion.id, { completedOn: "2026-04-05" }, today, "ui");
    expect((await runs(db))[0]).toMatchObject({ storyOn: "2026-04-05" });
    await complete(db, g.id);
    expect(await comps(db)).toMatchObject([{ id: completion.id, completedOn: today }]);
  });
});

const result = async (res: Response) => ((await res.json()) as { result: { id: number; completion: { id: number } } & Record<string, unknown> }).result;

describe("story with split, merge, backup and the files", () => {
  it("splits and merges, and Undo puts it back", async () => {
    const db = await setup();
    const { pt } = await completed(db);
    const before = await snapshot(db);
    const split = await splitRun(db, pt.id, { date: "2026-03-15", earlier: { ended: "stopped" }, today }, "ui");
    expect((await runs(db)).map((r) => [r.storyOn, r.storyMin])).toEqual([["2026-03-01", 1920], [null, null]]);
    expect((await comps(db))[0]).toMatchObject({ storyOn: null, storyMin: null });
    await undo(db, split.activityId, "ui");
    expect(await snapshot(db)).toEqual(before);
    const again = await splitRun(db, pt.id, { date: "2026-03-15", earlier: { ended: "stopped" }, today }, "ui");
    const merged = await mergeWithPreviousRun(db, again.result.later.id, today, "ui");
    expect(await runs(db)).toMatchObject([{ storyOn: "2026-03-01", storyMin: 1920 }]);
    expect((await comps(db))[0]).toMatchObject({ storyOn: "2026-03-01", storyMin: 1920, playedMin: 2400 });
    await undo(db, merged.activityId, "ui");
    expect(await runs(db)).toHaveLength(2);
  });

  it("round-trips through a backup, and takes one from before the story fields", async () => {
    const db = await setup();
    const { g } = await completed(db);
    await continueFor100(db, g.id, today, "ui");
    const file = JSON.parse(JSON.stringify(await exportBackup(db)));
    await restoreBackup(db, file, "ui");
    expect(await runs(db)).toMatchObject([{ storyOn: "2026-03-01", storyMin: 1920 }]);
    expect(await comps(db)).toMatchObject([{ storyOn: "2026-03-01", storyMin: 1920 }]);
    for (const row of [...file.playthroughs, ...file.completions]) {
      delete row.storyOn;
      delete row.storyMin;
    }
    await restoreBackup(db, file, "ui");
    expect(await comps(db)).toMatchObject([{ storyOn: null, storyMin: null }]);
    expect((await getGame(db, g.id)).completions[0]).toMatchObject({ storyOn: null });
  });

  it("goes through the API and into the CSV files", async () => {
    const t = await testApp();
    close = t.close;
    const g = await game(t.db);
    const pt = await start(t.db, g.id);
    await play(t.db, pt.id, "2026-02-01", 600);
    const patched = await t.api(`/api/playthroughs/${pt.id}`, { method: "PATCH", json: { storyOn: "2026-02-01", story: "9h 30m" } });
    expect(await result(patched)).toMatchObject({ storyOn: "2026-02-01", storyMin: 570 });
    const done = await result(await t.api(`/api/games/${g.id}/complete`, { method: "POST", json: { story: "9h" } }));
    expect(done.completion).toMatchObject({ storyOn: "2026-02-01", storyMin: 540 });
    const edited = await t.api(`/api/completions/${done.completion.id}`, { method: "PATCH", json: { storyMin: 500 } });
    expect((await result(edited)).storyMin).toBe(500);
    const bad = await t.api(`/api/completions/${done.completion.id}`, { method: "PATCH", json: { storyOn: "2027-01-01" } });
    expect(bad.status).toBe(400);
    const again = await t.api(`/api/games/${g.id}/continue-100`, { method: "POST" });
    expect(again.status).toBe(200);
    expect((await t.api(`/api/games/${g.id}/continue-100`, { method: "POST" })).status).toBe(409);

    const zip = Buffer.from(await (await t.api("/api/export.zip")).arrayBuffer()).toString("utf8");
    expect(zip).toContain("Story finished on,Story hours (minutes),Story hours");
    expect(zip).toContain("2026-02-01,500,8h 20m");
  });
});
