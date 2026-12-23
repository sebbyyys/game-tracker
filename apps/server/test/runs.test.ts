import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { type Db, type DbHandle } from "../src/db/client.ts";
import { undo } from "../src/activity.ts";
import {
  ConflictError,
  ValidationError,
  addSession,
  createGame,
  endRun,
  getGame,
  markComplete,
  startPlaying,
  updatePlaythrough,
} from "../src/services/index.ts";
import { testDb } from "./helpers.ts";

const today = "2026-12-12";
let h: DbHandle;
let db: Db;

beforeEach(async () => {
  h = await testDb();
  db = h.db;
});
afterEach(async () => {
  await h.close();
});

async function game(title = "Hades") {
  return (await createGame(db, { title }, "ui")).result;
}

describe("migration 0019", () => {
  it("adds the run columns and only allows dropped or shelved as a result", async () => {
    const g = await game();
    const { result } = await startPlaying(db, g.id, { target: "Main", today }, "ui");
    const pt = result.playthrough!;
    expect(pt).toMatchObject({ name: null, result: null, endedOn: null, review: null });
    await expect(db.execute(sql`update playthroughs set result = 'finished' where id = ${pt.id}`)).rejects.toThrow();
    await updatePlaythrough(db, pt.id, { name: "First playthrough", review: "Great", endedOn: today }, today, "ui");
    const d = await getGame(db, g.id);
    expect(d.playthroughs[0]).toMatchObject({ name: "First playthrough", review: "Great", endedOn: today });
  });
});

describe("new run or continue", () => {
  it("a new run on a game with earlier time starts its clock at the lifetime total", async () => {
    const g = await game();
    const first = (await startPlaying(db, g.id, { target: "Main", today }, "ui")).result.playthrough!;
    await addSession(db, first.id, { minutes: 600, today }, "ui");
    await markComplete(db, g.id, { today }, "ui");
    const second = await startPlaying(db, g.id, { target: "Main", mode: "new", name: "100%", today }, "ui");
    expect(second.result.playthrough).toMatchObject({ active: true, name: "100%", clockStartMin: 600, playedMin: 600 });
    const added = await addSession(db, second.result.playthrough!.id, { minutes: 90, today }, "ui");
    // Run time is what came after the clock started.
    expect(added.result.playthrough.playedMin - added.result.playthrough.clockStartMin).toBe(90);
    const d = await getGame(db, g.id);
    expect(d.playthroughs).toHaveLength(2);
    expect(d.completions).toHaveLength(1);
  });

  it("continue reopens the latest run, keeps its hours and its completion", async () => {
    const g = await game();
    const first = (await startPlaying(db, g.id, { target: "Main", today }, "ui")).result.playthrough!;
    await addSession(db, first.id, { minutes: 300, today }, "ui");
    await markComplete(db, g.id, { hundredPercent: true, today }, "ui");
    const cont = await startPlaying(db, g.id, { target: "Main", mode: "continue", today }, "ui");
    expect(cont.result.playthrough).toMatchObject({ id: first.id, active: true, result: null, endedOn: null, playedMin: 300, clockStartMin: 0 });
    const d = await getGame(db, g.id);
    expect(d.game.status).toBe("playing");
    expect(d.playthroughs).toHaveLength(1);
    expect(d.completions).toHaveLength(1);
    // Undo puts the run back the way it was.
    await undo(db, cont.activityId, "ui");
    const back = await getGame(db, g.id);
    expect(back.game.status).toBe("completed");
    expect(back.playthroughs[0]!.active).toBe(false);
  });

  it("continue fails when there is no earlier run", async () => {
    const g = await game();
    await expect(startPlaying(db, g.id, { target: "Main", mode: "continue", today }, "ui")).rejects.toThrow(ValidationError);
  });
});

describe("drop and shelve", () => {
  it.each(["dropped", "shelved"] as const)("%s closes the run, sends the game to the backlog and can be undone", async (result) => {
    const g = await game(`Game ${result}`);
    const pt = (await startPlaying(db, g.id, { target: "Main", today }, "ui")).result.playthrough!;
    await addSession(db, pt.id, { minutes: 120, today }, "ui");
    const ended = await endRun(db, g.id, { result, endedOn: today, today }, "ui");
    expect(ended.result.game.status).toBe("backlog");
    expect(ended.result.playthrough).toMatchObject({ active: false, result, endedOn: today, playedMin: 120 });
    const detail = await getGame(db, g.id);
    expect(detail.playthroughs).toHaveLength(1);
    expect(detail.completions).toHaveLength(0);
    await undo(db, ended.activityId, "ui");
    const back = await getGame(db, g.id);
    expect(back.game.status).toBe("playing");
    expect(back.playthroughs[0]).toMatchObject({ active: true, result: null, endedOn: null });
  });

  it("only a playing game can be dropped, and the end date can't be before the start", async () => {
    const g = await game();
    await expect(endRun(db, g.id, { result: "dropped", today }, "ui")).rejects.toThrow(ConflictError);
    await startPlaying(db, g.id, { target: "Main", startedOn: "2026-12-10", today }, "ui");
    await expect(endRun(db, g.id, { result: "shelved", endedOn: "2026-12-01", today }, "ui")).rejects.toThrow(ValidationError);
  });

  it("a dropped run can be continued", async () => {
    const g = await game();
    const pt = (await startPlaying(db, g.id, { target: "Main", today }, "ui")).result.playthrough!;
    await addSession(db, pt.id, { minutes: 45, today }, "ui");
    await endRun(db, g.id, { result: "dropped", today }, "ui");
    const cont = await startPlaying(db, g.id, { target: "Main", mode: "continue", today }, "ui");
    expect(cont.result.playthrough).toMatchObject({ id: pt.id, active: true, result: null, endedOn: null, playedMin: 45 });
  });
});
