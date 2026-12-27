/** Runs from before, added by hand, and time logged on a run that is over. */
import { afterEach, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { buildRuns } from "@gt/core";
import { undo } from "../src/activity.ts";
import { completions, games, playSessions, playthroughs } from "../src/db/schema.ts";
import { addSession, deleteSession, endRun, markComplete, moveToBacklog, startPlaying, updateSession } from "../src/services/index.ts";
import { testApp } from "./app-helpers.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any;

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  const c = close;
  close = undefined;
  await c?.();
});

const today = "2026-12-12";

async function setup(steamMin: number | null = null) {
  const t = await testApp();
  close = t.close;
  const json = async (path: string, init?: object) => (await (await t.api(path, init as never)).json()) as J;
  const g = (await json("/api/games", { method: "POST", json: { title: "Celeste" } })).result as { id: number };
  if (steamMin !== null) await t.db.update(games).set({ steamAppId: 20, steamPlaytimeMin: steamMin }).where(eq(games.id, g.id));
  const add = async (body: object) => {
    const res = await t.api(`/api/games/${g.id}/runs`, { method: "POST", json: body });
    return { status: res.status, ...((await res.json()) as J) };
  };
  const detail = () => json(`/api/games/${g.id}`);
  const runs = async () => {
    const d = await detail();
    return buildRuns(d.game, d.playthroughs, d.completions);
  };
  const rows = () => t.db.select().from(playthroughs).orderBy(asc(playthroughs.id));
  const comps = () => t.db.select().from(completions).orderBy(asc(completions.id));
  const game = async () => (await t.db.select().from(games).where(eq(games.id, g.id)))[0]!;
  const summary = async (id: number) => (await json("/api/activity")).items.find((a: J) => a.id === id)?.summary;
  const start = (input: { startedOn: string; clockStartMin?: number }) => startPlaying(t.db, g.id, { target: "Main", today: input.startedOn, ...input }, "ui");
  return { ...t, g, json, add, detail, runs, rows, comps, game, summary, start };
}

describe("pace of the run being played", () => {
  it("counts the dated time since its start only, on Now playing and the dashboard", async () => {
    const t = await setup(1320); // 22h on Steam from before
    await t.db.update(games).set({ hltbMainMin: 3000 }).where(eq(games.id, t.g.id));
    await t.start({ startedOn: "2026-12-11" });
    const rows = async () => [(await t.json("/api/views/playing")).rows[0].row, (await t.json("/api/stats")).nowPlaying[0]];
    for (const row of await rows()) expect(row).toMatchObject({ playedMin: 1320, paceMinPerWeek: null, estFinish: null });

    const [pt] = await t.rows();
    await addSession(t.db, pt!.id, { minutes: 190, playedOn: today, today }, "ui");
    for (const row of await rows()) expect(row).toMatchObject({ playedMin: 1320, paceMinPerWeek: 190, estFinish: "2027-02-12" });
  });
});

describe("adding a past run", () => {
  it("adds a finished run with its completion, leaves the game where it is, and Undo takes it all back", async () => {
    const t = await setup();
    const r = await t.add({ ended: "completed", startedOn: "2024-01-05", endedOn: "2024-02-01", played: "12h", score: 8, hundredPercent: true, name: "First time" });

    expect(r.status).toBe(200);
    expect(await t.rows()).toMatchObject([{ active: false, target: "100%", startedOn: "2024-01-05", clockStartMin: 0, playedMin: 720, result: null, name: "First time", lastPlayedOn: "2024-02-01" }]);
    expect(await t.comps()).toMatchObject([{ startedOn: "2024-01-05", completedOn: "2024-02-01", playedMin: 720, score: 8, hundredPercent: true }]);
    expect(await t.game()).toMatchObject({ status: "backlog", playedBefore: true });
    expect(await t.runs()).toMatchObject([{ status: "mastered", runMin: 720, score: 8, label: "First time" }]);
    expect(await t.summary(r.activityId)).toBe("Added a past run of Celeste, finished on 1 Feb 2024");

    await undo(t.db, r.activityId, "ui");
    expect(await t.rows()).toEqual([]);
    expect(await t.comps()).toEqual([]);
    expect(await t.game()).toMatchObject({ playedBefore: false });
  });

  it.each(["shelved", "dropped"] as const)("adds a %s run without a completion", async (ended) => {
    const t = await setup();
    const r = await t.add({ ended, endedOn: "2025-03-04", played: "2h" });
    expect(r.status).toBe(200);
    expect(await t.rows()).toMatchObject([{ active: false, result: ended, startedOn: null, endedOn: "2025-03-04", playedMin: 120 }]);
    expect(await t.comps()).toEqual([]);
    expect(await t.runs()).toMatchObject([{ status: ended, runMin: 120 }]);
    await undo(t.db, r.activityId, "ui");
    expect(await t.rows()).toEqual([]);
  });

  it("refuses days and fields that can't be", async () => {
    const t = await setup();
    const bad = async (body: object, message: RegExp) => {
      const r = await t.add(body);
      expect(r.status).toBe(400);
      expect(r.error.message).toMatch(message);
    };
    await bad({ ended: "completed", endedOn: "2026-12-13" }, /future/);
    await bad({ ended: "completed", startedOn: "2025-02-01", endedOn: "2025-01-01" }, /after the end date/);
    await bad({ ended: "shelved", endedOn: "2025-01-01", score: 7 }, /finished run/);
    await bad({ ended: "completed" }, /./);
    expect((await t.api("/api/games/999/runs", { method: "POST", json: { ended: "completed", endedOn: "2025-01-01" } })).status).toBe(404);
    expect(await t.rows()).toEqual([]);
  });

  it("leaves the run being played as it is, and lists the past run before it", async () => {
    const t = await setup();
    await t.start({ startedOn: "2026-12-01" });
    const [active] = await t.rows();
    await t.add({ ended: "completed", endedOn: "2024-05-01", played: "10h" });

    expect((await t.rows())[0]).toEqual(active);
    expect(await t.game()).toMatchObject({ status: "playing", playedBefore: true });
    expect((await t.runs()).map((r) => [r.label, r.status, r.playthroughId === active!.id])).toEqual([["Run 1", "completed", false], ["Run 2", "playing", true]]);
    const playing = await t.json("/api/views/playing");
    expect(playing.rows).toHaveLength(1);
    expect(playing.rows[0].playthrough.id).toBe(active!.id);
  });

  it("takes the hours off the run Steam's total lifts when that total already holds them", async () => {
    const t = await setup(3000);
    await t.start({ startedOn: "2026-12-01" });
    expect(await t.runs()).toMatchObject([{ runMin: 3000 }]);
    const r = await t.add({ ended: "completed", endedOn: "2024-05-01", played: "10h", inSteamTotal: true });

    expect((await t.runs()).map((x) => x.runMin)).toEqual([600, 2400]);
    expect((await t.rows())[0]).toMatchObject({ clockStartMin: 600, playedMin: 600 });
    await undo(t.db, r.activityId, "ui");
    expect(await t.runs()).toMatchObject([{ runMin: 3000 }]);
    expect((await t.rows())[0]).toMatchObject({ clockStartMin: 0, playedMin: 0 });
  });

  it("never takes more than the lifted part, so logged time stays on the run", async () => {
    const t = await setup(3000);
    await t.start({ startedOn: "2026-12-01" });
    const [pt] = await t.rows();
    await addSession(t.db, pt!.id, { minutes: 2900, playedOn: "2026-12-02", today }, "ui");
    await t.add({ ended: "shelved", endedOn: "2024-05-01", played: "10h", inSteamTotal: true });
    expect((await t.rows())[0]).toMatchObject({ clockStartMin: 100, playedMin: 3000 });
    expect((await t.runs()).map((x) => x.runMin)).toEqual([600, 2900]);
  });

  it("keeps the other run's hours when Steam's total does not hold the past one", async () => {
    const t = await setup(3000);
    await t.start({ startedOn: "2026-12-01" });
    const r = await t.add({ ended: "completed", endedOn: "2024-05-01", played: "10h", inSteamTotal: false });
    expect((await t.runs()).map((x) => x.runMin)).toEqual([600, 3000]);
    await undo(t.db, r.activityId, "ui");
    expect((await t.rows())[0]).toMatchObject({ clockStartMin: 0, playedMin: 0 });
  });

  it("changes a finished run's hours with it only when the app filled them in", async () => {
    for (const typed of [false, true]) {
      const t = await setup(3000);
      await t.start({ startedOn: "2026-12-01" });
      // 50h is what the app shows for the run; 45h is typed.
      await markComplete(t.db, t.g.id, { playedMin: typed ? 2700 : 3000, completedOn: "2026-12-05", today }, "ui");
      await t.add({ ended: "shelved", endedOn: "2024-05-01", played: "10h", inSteamTotal: true });
      expect((await t.comps())[0]!.playedMin).toBe(typed ? 2700 : 2400);
      await close!();
      close = undefined;
    }
  });

  it("counts a finished past run in the year it was finished", async () => {
    const t = await setup();
    await t.add({ ended: "completed", endedOn: "2024-05-01", played: "10h", score: 9 });
    const y = await t.json("/api/stats?year=2024");
    expect(y.tiles.doneInStatsYear.value).toBe(1);
    expect(y.completionsByMonth.months[4]).toMatchObject({ games: 1, minutes: 600 });
    expect((await t.json("/api/stats?year=2026")).tiles.doneInStatsYear.value).toBe(0);
  });
});

describe("logging time on a run that is over", () => {
  /** A run finished on 5 December with 2h logged; `hours` is what was put on the completion. */
  async function finished(hours?: number) {
    const t = await setup();
    await t.start({ startedOn: "2026-12-01" });
    const [pt] = await t.rows();
    await addSession(t.db, pt!.id, { minutes: 120, playedOn: "2026-12-02", today }, "ui");
    await markComplete(t.db, t.g.id, { completedOn: "2026-12-05", today, ...(hours === undefined ? {} : { playedMin: hours }) }, "ui");
    const log = (playedOn: string, minutes = 60) => addSession(t.db, pt!.id, { minutes, playedOn, today }, "ui");
    const done = async () => (await t.comps())[0]!.playedMin;
    const run = async () => (await t.rows())[0]!;
    return { ...t, pt: pt!, log, done, run };
  }

  it("raises the run and the hours the app filled in, and Undo puts both back", async () => {
    const t = await finished();
    expect(await t.done()).toBe(120);
    const r = await t.log("2026-12-05");
    expect(await t.run()).toMatchObject({ playedMin: 180, lastPlayedOn: "2026-12-05", active: false });
    expect(await t.done()).toBe(180);
    await undo(t.db, r.activityId, "ui");
    expect(await t.run()).toMatchObject({ playedMin: 120, lastPlayedOn: "2026-12-02" });
    expect(await t.done()).toBe(120);
  });

  it("keeps hours that were typed", async () => {
    const t = await finished(500);
    await t.log("2026-12-03");
    expect((await t.run()).playedMin).toBe(180);
    expect(await t.done()).toBe(500);
  });

  it("takes the filled-in hours down again when the entry is changed or removed", async () => {
    const t = await finished();
    const { result } = await t.log("2026-12-03");
    await updateSession(t.db, result.session.id, { minutes: 90 }, today, "ui");
    expect(await t.done()).toBe(210);
    await deleteSession(t.db, result.session.id, "ui");
    expect(await t.done()).toBe(120);
  });

  it("only takes a day of that run", async () => {
    const t = await finished();
    for (const day of ["2026-11-30", "2026-12-06"]) await expect(t.log(day)).rejects.toThrow("That run went from 1 Dec 2026 to 5 Dec 2026. Pick a day in it.");
    const { result } = await t.log("2026-12-01");
    await expect(updateSession(t.db, result.session.id, { playedOn: "2026-12-07" }, today, "ui")).rejects.toThrow(/went from/);
    await updateSession(t.db, result.session.id, { playedOn: "2026-12-04" }, today, "ui");
    expect(await t.db.select().from(playSessions)).toHaveLength(2);
  });

  it("takes a day before the start that the run already has time on", async () => {
    const t = await finished();
    await t.db.insert(playSessions).values({ playthroughId: t.pt.id, playedOn: "2026-11-29", minutes: 60, source: "steam" });
    await t.log("2026-11-30");
    await expect(t.log("2026-11-28")).rejects.toThrow("That run went from 29 Nov 2026 to 5 Dec 2026. Pick a day in it.");
  });

  it("works on a shelved run up to its end, and on a stopped one up to today", async () => {
    const t = await setup();
    await t.start({ startedOn: "2026-12-01" });
    await endRun(t.db, t.g.id, { result: "shelved", endedOn: "2026-12-03", today }, "ui");
    const [shelved] = await t.rows();
    await expect(addSession(t.db, shelved!.id, { minutes: 30, playedOn: "2026-12-04", today }, "ui")).rejects.toThrow(/went from/);
    await addSession(t.db, shelved!.id, { minutes: 30, playedOn: "2026-12-03", today }, "ui");
    expect((await t.runs())[0]).toMatchObject({ runMin: 30, status: "shelved" });

    await startPlaying(t.db, t.g.id, { target: "Main", mode: "new", today: "2026-12-06" }, "ui");
    await moveToBacklog(t.db, t.g.id, "ui");
    const stopped = (await t.rows())[1]!;
    await addSession(t.db, stopped.id, { minutes: 15, playedOn: today, today }, "ui");
    expect((await t.rows())[1]).toMatchObject({ playedMin: stopped.playedMin + 15, lastPlayedOn: today });
  });
});
