/**
 * Hours from before a run. A game played long ago, with no earlier run recorded, is started again: the run must show what
 * was played on it, not Steam's lifetime total. Runs that already show the total can have it left out by hand.
 */
import { afterEach, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { buildRuns } from "@gt/core";
import { undo } from "../src/activity.ts";
import { activity, completions, games, playSessions, playthroughs, suggestions, timeChoices, timeLinks } from "../src/db/schema.ts";
import { markComplete, startPlaying } from "../src/services/index.ts";
import { startPlayingIn, type StartPlayingInput } from "../src/services/lifecycle.ts";
import { reportTime, startTimer, stopTimer } from "../src/time/ingest.ts";
import { resetTimeLimiter } from "../src/routes/time.ts";
import { body, setupSync, type Fake } from "./steam-helpers.ts";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  const c = close;
  close = undefined;
  await c?.();
  resetTimeLimiter();
});

const today = "2026-12-12";
/** On Steam before the tracker ever saw a run of it. */
const BEFORE = 1127;
/** 3h, 4h 30m, 5h, 1h 15m and 3h: 16h 45m in all. */
const DAYS: [string, number][] = [
  ["2026-12-04", 180],
  ["2026-12-05", 270],
  ["2026-12-06", 300],
  ["2026-12-07", 75],
  ["2026-12-08", 180],
];
const PLAYED = 1005;
const TOTAL = BEFORE + PLAYED;
const at = (iso: string) => ({ now: new Date(iso), timeZone: "Europe/London", actor: "api" });

async function setup({ playedBefore = true, steam = BEFORE }: { playedBefore?: boolean; steam?: number | null } = {}) {
  const clock = { now: new Date("2026-12-04T09:00:00Z") };
  const f: Fake = { requests: [], owned: { 20: { name: "Lantern Keep", min: steam ?? 0 } }, store: {} };
  const t = await setupSync(f, clock);
  close = t.close;
  const g = await t.add({ title: "Lantern Keep", playedBefore }, steam === null ? {} : { steamAppId: 20, steamPlaytimeMin: steam });
  /** Steam's lifetime total is `min`, last played at `iso`; the hourly sync reads it an hour later. */
  const seen = async (iso: string, min: number) => {
    clock.now = new Date(new Date(iso).getTime() + 60 * 60_000);
    f.owned[20] = { name: "Lantern Keep", min, lastAt: iso };
    await t.sync.run();
  };
  /** The five days, each read by the sync that evening. */
  const fiveDays = async (from = BEFORE) => {
    let total = from;
    for (const [day, min] of DAYS) await seen(`${day}T20:00:00Z`, (total += min));
  };
  const start = (input: Partial<StartPlayingInput> = {}) => startPlaying(t.db, g.id, { target: "Main", startedOn: "2026-12-04", today: "2026-12-04", ...input }, "ui");
  const runs = () => t.db.select().from(playthroughs).orderBy(asc(playthroughs.id));
  const run = async () => (await runs())[0]!;
  const comps = () => t.db.select().from(completions).orderBy(asc(completions.id));
  const rows = async () => (await t.db.select().from(playSessions).orderBy(asc(playSessions.playedOn), asc(playSessions.id))).map((r) => [r.playedOn, r.minutes]);
  const detail = async () => body(await t.api(`/api/games/${g.id}`));
  const shown = async () => {
    const d = await detail();
    return buildRuns(d.game, d.playthroughs, d.completions);
  };
  /** The user's real shape: the run was started with an empty clock, so Steam's total lifts it. */
  const asReported = async (values: Partial<typeof playthroughs.$inferInsert> = {}) => {
    await t.db.update(games).set({ status: "playing", steamPlaytimeMin: TOTAL }).where(eq(games.id, g.id));
    const [pt] = await t.db
      .insert(playthroughs)
      .values({ gameId: g.id, active: true, target: "Main", startedOn: DAYS[0]![0], lastPlayedOn: DAYS.at(-1)![0], clockStartMin: 0, playedMin: PLAYED, ...values })
      .returning();
    await t.db.insert(playSessions).values(DAYS.map(([playedOn, minutes]) => ({ playthroughId: pt!.id, playedOn, minutes, source: "steam", note: "From Steam" })));
    return pt!;
  };
  const leaveOut = async (ptId: number) => {
    const res = await t.api(`/api/playthroughs/${ptId}/leave-out-earlier`, { method: "POST" });
    return { status: res.status, ...(await body(res)) };
  };
  /** Every row the action may touch, without the time it was last written. */
  const snapshot = async () => {
    const plain = <T extends object>(list: T[]) => list.map(({ updatedAt: _, ...r }: T & { updatedAt?: unknown }) => r);
    return { games: plain(await t.db.select().from(games)), runs: plain(await runs()), comps: plain(await comps()), sessions: await rows() };
  };
  return { ...t, g, f, clock, seen, fiveDays, start, runs, run, comps, rows, detail, shown, asReported, leaveOut, snapshot };
}

describe("starting a game's first run", () => {
  it("the reported bug: five days on a game played long ago show as 16h 45m, not Steam's 35h 32m", async () => {
    const t = await setup();
    await t.start(); // no clock and no mode, as the web app sends for a first run
    await t.fiveDays();
    expect(await t.rows()).toEqual(DAYS);
    expect(await t.run()).toMatchObject({ clockStartMin: BEFORE, playedMin: TOTAL });
    expect(await t.shown()).toMatchObject([{ status: "playing", runMin: PLAYED }]);
    // The game's total still holds everything.
    expect((await t.detail()).game.steamPlaytimeMin).toBe(TOTAL);
  });

  it.each([
    ["without a mode", {}],
    ["with mode new", { mode: "new" as const }],
  ])("by hand %s: the clock starts at what was played before", async (_name, input) => {
    const t = await setup();
    await t.start(input);
    expect(await t.run()).toMatchObject({ clockStartMin: BEFORE, playedMin: BEFORE });
    expect(await t.shown()).toMatchObject([{ runMin: 0 }]);
  });

  it.each([
    ["without a mode", {}],
    ["with mode new", { mode: "new" as const }],
  ])("by hand %s on a game not marked played before: Steam's time stays in the run", async (_name, input) => {
    const t = await setup({ playedBefore: false });
    await t.start(input);
    expect(await t.run()).toMatchObject({ clockStartMin: 0, playedMin: 0 });
    expect(await t.shown()).toMatchObject([{ runMin: BEFORE }]);
  });

  it.each([
    [29, 0],
    [30, 30],
  ])("%i minutes before: the clock starts at %i", async (steam, clock) => {
    const t = await setup({ steam });
    await t.start();
    expect(await t.run()).toMatchObject({ clockStartMin: clock, playedMin: clock });
  });

  it("with no Steam time the clock starts at 0", async () => {
    const t = await setup({ steam: null });
    await t.start();
    expect(await t.run()).toMatchObject({ clockStartMin: 0, playedMin: 0 });
  });

  it.each([0, 100])("a clock of %i that was sent always wins, also with mode new", async (clockStartMin) => {
    const t = await setup();
    await t.start({ clockStartMin, mode: "new" });
    expect(await t.run()).toMatchObject({ clockStartMin, playedMin: clockStartMin });
  });

  it("through the API: clockStart 0 is kept, and no clock starts from what was played before", async () => {
    const t = await setup();
    const r = await t.api(`/api/games/${t.g.id}/start`, { method: "POST", json: { target: "Main", clockStart: 0 } });
    expect((await body(r)).result.playthrough).toMatchObject({ clockStartMin: 0 });
    await undo(t.db, (await t.db.select().from(activity).orderBy(asc(activity.id))).at(-1)!.id, "ui");
    const again = await t.api(`/api/games/${t.g.id}/start`, { method: "POST", json: { target: "Main" } });
    expect((await body(again)).result.playthrough).toMatchObject({ clockStartMin: BEFORE, playedMin: BEFORE });
  });

  /** Two hours played before pressing anything: Steam saw them and they wait in an offer. */
  const waited = async (t: Awaited<ReturnType<typeof setup>>) => {
    await t.seen("2026-12-04T20:00:00Z", BEFORE + 120);
    expect(await t.db.select().from(suggestions)).toMatchObject([{ kind: "start_playing", resolvedAt: null }]);
  };

  it("waiting time taken: the clock is what came before it", async () => {
    const t = await setup();
    await waited(t);
    await t.start({ today, startedOn: undefined });
    expect(await t.run()).toMatchObject({ clockStartMin: BEFORE, playedMin: BEFORE + 120 });
    expect(await t.shown()).toMatchObject([{ runMin: 120 }]);
  });

  it("waiting time turned down: the run starts from 0 and the total keeps it", async () => {
    const t = await setup();
    await waited(t);
    await t.start({ waitingTime: false });
    expect(await t.run()).toMatchObject({ clockStartMin: BEFORE + 120, playedMin: BEFORE + 120 });
    await t.seen("2026-12-05T20:00:00Z", BEFORE + 180);
    expect(await t.shown()).toMatchObject([{ runMin: 60 }]);
  });

  it("an accepted suggestion does the same", async () => {
    const t = await setup();
    await waited(t);
    const [s] = await t.db.select().from(suggestions);
    expect((await t.api(`/api/suggestions/${s!.id}/accept`, { method: "POST" })).status).toBe(200);
    expect(await t.run()).toMatchObject({ clockStartMin: BEFORE, playedMin: BEFORE + 120 });
  });

  it("an accepted suggestion on a game not marked played before keeps Steam's time in the run", async () => {
    const t = await setup({ playedBefore: false });
    await waited(t);
    const [s] = await t.db.select().from(suggestions);
    await t.api(`/api/suggestions/${s!.id}/accept`, { method: "POST" });
    expect(await t.run()).toMatchObject({ clockStartMin: 0, playedMin: 120 });
    expect(await t.shown()).toMatchObject([{ runMin: BEFORE + 120 }]);
  });

  it("an auto-start by the Steam sync does the same, and later syncs add only new time", async () => {
    const t = await setup();
    await t.setMode("auto");
    await t.seen("2026-12-04T20:00:00Z", BEFORE + 180);
    expect(await t.run()).toMatchObject({ clockStartMin: BEFORE, playedMin: BEFORE + 180 });
    await t.seen("2026-12-05T20:00:00Z", BEFORE + 450);
    await t.seen("2026-12-05T21:00:00Z", BEFORE + 450);
    expect(await t.run()).toMatchObject({ clockStartMin: BEFORE, playedMin: BEFORE + 450 });
    expect(await t.shown()).toMatchObject([{ runMin: 450 }]);
    expect(await t.rows()).toEqual([DAYS[0], DAYS[1]]);
  });

  it("the timer does the same", async () => {
    const t = await setup();
    await startTimer(t.db, at("2026-12-04T16:00:00Z"), t.g.id);
    const r = await stopTimer(t.db, at("2026-12-04T16:20:00Z"));
    expect(r.outcome).toBe("started");
    expect(await t.run()).toMatchObject({ clockStartMin: BEFORE, playedMin: BEFORE + 20 });
    expect(await t.shown()).toMatchObject([{ runMin: 20 }]);
  });

  it("another source's waiting time goes on top of Steam's time from before", async () => {
    const t = await setup();
    const report = (iso: string, totalMin: number) => reportTime(t.db, at(iso), { source: "heroic", kind: "heroic", key: "h", totalMin });
    await report("2026-12-04T10:00:00Z", 10);
    await t.db.update(timeLinks).set({ gameId: t.g.id });
    // The other source is the one that counts for this game.
    const [link] = await t.db.select().from(timeLinks);
    await t.db.insert(timeChoices).values({ gameId: t.g.id, steam: false, sourceId: link!.sourceId });
    await report("2026-12-04T11:00:00Z", 55);
    await t.start({ today, startedOn: undefined });
    expect(await t.run()).toMatchObject({ clockStartMin: BEFORE, playedMin: BEFORE + 45 });
  });

  it.each([
    ["an hour or more before", 500, 560, { clockStartMin: 500, playedMin: 560 }, 60],
    ["under half an hour before", 10, 80, { clockStartMin: 0, playedMin: 70 }, 80],
  ])("a game added from the untracked card with %s", async (_name, first, then, run, runMin) => {
    const clock = { now: new Date("2026-12-10T12:00:00Z") };
    const f: Fake = { requests: [], owned: { 30: { name: "Quiet Orchard", min: first } }, store: {} };
    const t = await setupSync(f, clock);
    close = t.close;
    await t.sync.run();
    clock.now = new Date("2026-12-10T14:00:00Z");
    f.owned[30] = { name: "Quiet Orchard", min: then, lastAt: "2026-12-10T13:55:00Z" };
    await t.sync.run();
    expect((await t.api("/api/steam/untracked/30/add", { method: "POST" })).status).toBe(200);
    const [pt] = await t.db.select().from(playthroughs);
    expect(pt).toMatchObject(run);
    const [g] = await t.db.select().from(games);
    const d = await body(await t.api(`/api/games/${g!.id}`));
    expect(buildRuns(d.game, d.playthroughs, d.completions)).toMatchObject([{ runMin }]);
  });

  it("a later run is as it was: without a mode 0, as a new run the lifetime", async () => {
    const t = await setup();
    await t.start();
    await t.fiveDays();
    await markComplete(t.db, t.g.id, { completedOn: "2026-12-09", today }, "ui");
    await startPlaying(t.db, t.g.id, { target: "Main", mode: "new", today }, "ui");
    expect((await t.runs())[1]).toMatchObject({ clockStartMin: TOTAL, playedMin: TOTAL });
    expect(await t.shown()).toMatchObject([{ runMin: PLAYED }, { runMin: 0 }]);
  });

  it("a start that left the waiting time behind is repaired out of the first run's clock", async () => {
    const t = await setup();
    await waited(t);
    // A start as it was before the waiting time went along: the offer stays open.
    await t.db.transaction((tx) => startPlayingIn(tx, t.g.id, { target: "Main", startedOn: "2026-12-04", today }, []));
    expect(await t.run()).toMatchObject({ clockStartMin: BEFORE + 120, playedMin: BEFORE + 120 });
    await t.seen("2026-12-04T22:00:00Z", BEFORE + 120);
    expect(await t.run()).toMatchObject({ clockStartMin: BEFORE, playedMin: BEFORE + 120 });
    expect(await t.rows()).toEqual([["2026-12-04", 120]]);
    expect(await t.shown()).toMatchObject([{ runMin: 120 }]);
  });
});

describe("leaving out the time from before a run that already shows it", () => {
  it("is not done by itself: the run still shows Steam's total after a sync", async () => {
    const t = await setup();
    await t.asReported();
    await t.seen("2026-12-09T20:00:00Z", TOTAL);
    expect(await t.shown()).toMatchObject([{ runMin: TOTAL }]);
    expect(await t.run()).toMatchObject({ clockStartMin: 0, playedMin: PLAYED });
  });

  it("moves the clock up, shows the days, and one Undo restores everything", async () => {
    const t = await setup();
    const pt = await t.asReported();
    const before = await t.snapshot();
    const r = await t.leaveOut(pt.id);
    expect(r.status).toBe(200);
    expect(r.result).toMatchObject({ clockStartMin: BEFORE, playedMin: TOTAL });
    expect(await t.shown()).toMatchObject([{ runMin: PLAYED }]);
    expect(await t.rows()).toEqual(DAYS);
    const entries = await t.db.select().from(activity).where(eq(activity.action, "playthrough.leaveOutEarlier"));
    expect(entries).toMatchObject([{ summary: "Left the 18h 47m from before the run out of Lantern Keep" }]);
    expect(entries[0]!.id).toBe(r.activityId);

    await undo(t.db, r.activityId, "ui");
    expect(await t.snapshot()).toEqual(before);
    expect(await t.shown()).toMatchObject([{ runMin: TOTAL }]);
  });

  it("adds only new minutes at later syncs", async () => {
    const t = await setup();
    const pt = await t.asReported();
    await t.leaveOut(pt.id);
    await t.seen("2026-12-09T20:00:00Z", TOTAL);
    await t.seen("2026-12-10T20:00:00Z", TOTAL + 60);
    expect(await t.run()).toMatchObject({ clockStartMin: BEFORE, playedMin: TOTAL + 60 });
    expect(await t.shown()).toMatchObject([{ runMin: PLAYED + 60 }]);
    expect(await t.rows()).toEqual([...DAYS, ["2026-12-10", 60]]);
  });

  it("the Now playing, dashboard, Completed and Wrapped answers all follow", async () => {
    const t = await setup();
    const pt = await t.asReported();
    const read = async (path: string) => body(await t.api(path));
    expect((await read("/api/views/playing")).rows).toMatchObject([{ row: { playedMin: TOTAL, totalMin: TOTAL } }]);
    await t.leaveOut(pt.id);
    expect((await read("/api/views/playing")).rows).toMatchObject([{ row: { playedMin: PLAYED, totalMin: TOTAL } }]);
    expect((await read("/api/stats")).nowPlaying).toMatchObject([{ playedMin: PLAYED }]);
    await markComplete(t.db, t.g.id, { completedOn: "2026-12-09", playedMin: PLAYED, today: "2026-12-09" }, "ui");
    expect((await read("/api/views/completed")).rows).toMatchObject([{ completion: { playedMin: PLAYED } }]);
    expect((await read("/api/wrapped/2026")).completedPlayedMin).toBe(PLAYED);
  });

  it("after a later sync the undo asks for the sync to be undone first, then restores everything", async () => {
    const t = await setup();
    const pt = await t.asReported();
    const before = await t.snapshot();
    const r = await t.leaveOut(pt.id);
    await t.seen("2026-12-10T20:00:00Z", TOTAL + 60);
    const synced = (await t.db.select().from(activity).orderBy(asc(activity.id))).at(-1)!;
    await expect(undo(t.db, r.activityId, "ui")).rejects.toThrow(/Undo that one first/);
    expect(await t.run()).toMatchObject({ clockStartMin: BEFORE, playedMin: TOTAL + 60 });
    await undo(t.db, synced.id, "ui");
    await undo(t.db, r.activityId, "ui");
    expect({ ...(await t.snapshot()), games: [] }).toEqual({ ...before, games: [] });
  });

  it("refuses politely when there is nothing to leave out, and a second press does too", async () => {
    const t = await setup();
    const pt = await t.asReported();
    expect((await t.leaveOut(pt.id)).status).toBe(200);
    const again = await t.leaveOut(pt.id);
    expect(again).toMatchObject({ status: 409, error: { message: "There is no time from before this run to leave out." } });
    expect((await t.leaveOut(999)).status).toBe(404);
  });

  it.each([
    // storyOn, storyMin before, storyMin after
    ["filled in for the last day", "2026-12-08", TOTAL, PLAYED],
    ["filled in for an earlier day", "2026-12-06", TOTAL - 255, PLAYED - 255],
    ["typed and still fitting", "2026-12-08", 600, 600],
    ["typed for an earlier day and still fitting", "2026-12-06", 900, 900],
    ["typed and more than the run", "2026-12-08", 1500, PLAYED],
    ["typed without a day, more than the run", null, 1500, PLAYED],
    ["typed without a day, fitting", null, 500, 500],
  ])("story hours %s", async (_name, storyOn, storyMin, after) => {
    const t = await setup();
    const pt = await t.asReported({ storyOn, storyMin });
    const before = await t.snapshot();
    const r = await t.leaveOut(pt.id);
    expect(r.result).toMatchObject({ storyOn, storyMin: after });
    await undo(t.db, r.activityId, "ui");
    expect(await t.snapshot()).toEqual(before);
  });

  it("a finished run: its filled-in hours and story hours follow", async () => {
    const t = await setup();
    const pt = await t.asReported({ storyOn: "2026-12-08", storyMin: TOTAL });
    await markComplete(t.db, t.g.id, { completedOn: "2026-12-09", playedMin: TOTAL, today }, "ui");
    const before = await t.snapshot();
    expect(before.comps).toMatchObject([{ playedMin: TOTAL, storyMin: TOTAL }]);
    const r = await t.leaveOut(pt.id);
    expect(r.status).toBe(200);
    expect(await t.comps()).toMatchObject([{ playedMin: PLAYED, storyMin: PLAYED, storyOn: "2026-12-08" }]);
    expect(await t.run()).toMatchObject({ clockStartMin: BEFORE, playedMin: TOTAL, storyMin: PLAYED });
    expect(await t.shown()).toMatchObject([{ status: "completed", runMin: PLAYED, storyMin: PLAYED }]);
    await undo(t.db, r.activityId, "ui");
    expect(await t.snapshot()).toEqual(before);
  });

  it("a finished run with no hours of its own shows the days afterwards", async () => {
    const t = await setup();
    const pt = await t.asReported();
    await markComplete(t.db, t.g.id, { completedOn: "2026-12-09", playedMin: null, today }, "ui");
    expect((await t.leaveOut(pt.id)).status).toBe(200);
    expect(await t.comps()).toMatchObject([{ playedMin: null }]);
    expect(await t.shown()).toMatchObject([{ runMin: PLAYED }]);
  });

  it("a finished run with hours you typed is left alone", async () => {
    const t = await setup();
    const pt = await t.asReported();
    await markComplete(t.db, t.g.id, { completedOn: "2026-12-09", playedMin: 1200, today }, "ui");
    const before = await t.snapshot();
    expect((await t.leaveOut(pt.id)).status).toBe(409);
    expect(await t.snapshot()).toEqual(before);
  });

  it("a suggestion to mark it complete fills in the run's time as it is now, not the whole clock", async () => {
    const t = await setup();
    const pt = await t.asReported();
    await t.db.insert(suggestions).values({ gameId: t.g.id, kind: "mark_complete", reason: "You've unlocked every achievement.", payload: { playedMin: TOTAL + 5 } });
    const hours = async () => (await body(await t.api("/api/suggestions"))).items[0].payload.playedMin;
    expect(await hours()).toBe(TOTAL);
    await t.leaveOut(pt.id);
    expect(await hours()).toBe(PLAYED);
  });

  it("a halfway-through game keeps Steam's time unless you press the button", async () => {
    const t = await setup({ playedBefore: false });
    await t.start();
    await t.fiveDays();
    expect(await t.shown()).toMatchObject([{ runMin: TOTAL }]);
    expect(await t.run()).toMatchObject({ clockStartMin: 0, playedMin: PLAYED });
  });
});
