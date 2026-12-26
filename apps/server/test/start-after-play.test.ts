/** Playing first and pressing Start playing afterwards: the time Steam already saw belongs on the run. */
import { afterEach, describe, expect, it } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import type { AchievementSync } from "../src/achievements/steam-sync.ts";
import { syncSteamGame } from "../src/steam/game-sync.ts";
import { activity, completions, games, playSessions, playthroughs, suggestions, timeChoices, timeLinks } from "../src/db/schema.ts";
import { undo } from "../src/activity.ts";
import { addSession, continueFor100, endRun, markComplete, startPlaying } from "../src/services/index.ts";
import { startPlayingIn, type StartPlayingInput } from "../src/services/lifecycle.ts";
import { reportTime, startTimer, stopTimer, type ReportInput } from "../src/time/ingest.ts";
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
const at = (iso: string) => ({ now: new Date(iso), timeZone: "Europe/London", actor: "api" });

async function setup() {
  const clock = { now: new Date("2026-12-11T21:00:00Z") };
  const f: Fake = { requests: [], owned: { 20: { name: "Celeste", min: 100 } }, store: {} };
  const t = await setupSync(f, clock);
  close = t.close;
  const g = await t.add({ title: "Celeste" }, { steamAppId: 20, steamPlaytimeMin: 100 });
  /** Steam's lifetime total is `min` at `iso`; the hourly sync reads it. */
  const seen = async (iso: string, min: number) => {
    clock.now = new Date(iso);
    f.owned[20] = { name: "Celeste", min };
    await t.sync.run();
  };
  /** Two hours on the 11th and one on the 12th, waiting in a suggestion. */
  const played = async () => {
    await seen("2026-12-11T21:00:00Z", 220);
    await seen("2026-12-12T15:00:00Z", 280);
  };
  const rows = async () => (await t.db.select().from(playSessions).orderBy(asc(playSessions.playedOn), asc(playSessions.id))).map((r) => [r.playedOn, r.minutes]);
  const runs = () => t.db.select().from(playthroughs).orderBy(asc(playthroughs.id));
  const active = async () => (await runs()).find((r) => r.active)!;
  const offers = () => t.db.select().from(suggestions).orderBy(asc(suggestions.id));
  const start = (input: Partial<StartPlayingInput> = {}) => startPlaying(t.db, g.id, { target: "Main", today, ...input }, "ui");
  /** A start as it was before the waiting time went along: the suggestion stays open. */
  const oldStart = (input: Partial<StartPlayingInput> = {}) =>
    t.db.transaction((tx) => startPlayingIn(tx, g.id, { target: "Main", today, startedOn: today, ...input }, []));
  /** `min` more minutes read by a sync that didn't take the waiting time yet: today's Steam row and the new total. */
  const oldSync = async (min: number) => {
    const pt = await active();
    await t.db.insert(playSessions).values({ playthroughId: pt.id, playedOn: today, minutes: min, note: "From Steam", source: "steam" });
    await t.db.update(playthroughs).set({ playedMin: pt.playedMin + min }).where(eq(playthroughs.id, pt.id));
    await t.db.update(games).set({ steamPlaytimeMin: 280 + min }).where(eq(games.id, g.id));
  };
  const summary = async (id: number) => (await t.db.select().from(activity).where(eq(activity.id, id)))[0]!.summary;
  const detail = async () => body(await t.api(`/api/games/${g.id}`));
  /** An earlier, finished run of 100 minutes. */
  const finishedRun = async () => {
    await startPlaying(t.db, g.id, { target: "Main", clockStartMin: 0, startedOn: "2026-10-01", today: "2026-10-01" }, "ui");
    await markComplete(t.db, g.id, { completedOn: "2026-10-20", playedMin: 100, today: "2026-10-20" }, "ui");
  };
  return { ...t, g, f, clock, seen, played, rows, runs, active, offers, start, oldStart, oldSync, summary, detail, finishedRun };
}

const DAYS = [["2026-12-11", 120], ["2026-12-12", 60]];

describe("starting by hand takes the waiting time", () => {
  it("says since the first day played, not the day the offer was made, also as the offer grows", async () => {
    const t = await setup();
    t.clock.now = new Date("2026-12-12T09:00:00Z");
    t.f.owned[20] = { name: "Celeste", min: 160, lastAt: "2026-12-10T20:00:00Z" };
    await t.sync.run();
    expect((await t.offers())[0]!.reason).toBe("You played 1h 00m on Steam since 10 Dec.");
    await t.seen("2026-12-12T15:00:00Z", 220);
    expect((await t.offers())[0]!.reason).toBe("You played 2h 00m on Steam since 10 Dec.");
  });

  it("puts the waiting Steam time on the run, on the days it was played", async () => {
    const t = await setup();
    await t.played();
    const before = (await t.db.select().from(activity)).length;
    const r = await t.start({ mode: "new", startedOn: today });
    t.clock.now = new Date("2026-12-12T16:00:00Z");
    await t.sync.syncGame(t.g.id, "ui");

    expect(await t.rows()).toEqual(DAYS);
    expect(await t.active()).toMatchObject({ clockStartMin: 0, playedMin: 180, lastPlayedOn: today, startedOn: today });
    expect(r.result.playthrough).toMatchObject({ playedMin: 180 });
    expect(await t.offers()).toMatchObject([{ resolution: "accepted" }]);
    expect(await t.summary(r.activityId)).toBe("Started playing Celeste, with 3h 00m from Steam");
    expect((await t.db.select().from(activity)).length).toBe(before + 1);
  });

  it("shows the waiting time on the game until it is started", async () => {
    const t = await setup();
    expect((await t.detail()).waitingTime).toBeNull();
    await t.played();
    expect((await t.detail()).waitingTime).toEqual({ source: "Steam", minutes: 180, days: [{ date: "2026-12-11", minutes: 120 }, { date: today, minutes: 60 }], clockMin: 100 });
    await t.start();
    expect((await t.detail()).waitingTime).toBeNull();
  });

  it("starts a replay with the clock at the time before the waiting minutes", async () => {
    const t = await setup();
    await t.finishedRun();
    await t.played();
    await t.start({ mode: "new" });
    expect(await t.active()).toMatchObject({ clockStartMin: 100, playedMin: 280, startedOn: "2026-12-11" });
    expect(await t.rows()).toEqual(DAYS);
  });

  it("adds it to a continued run, which keeps its start date", async () => {
    const t = await setup();
    await startPlaying(t.db, t.g.id, { target: "Main", clockStartMin: 0, startedOn: "2026-11-01", today: "2026-11-01" }, "ui");
    await addSession(t.db, (await t.active()).id, { minutes: 100, playedOn: "2026-11-02", today }, "ui");
    await endRun(t.db, t.g.id, { result: "shelved", endedOn: "2026-11-20", today }, "ui");
    await t.played();
    const r = await t.start({ mode: "continue" });
    expect(await t.runs()).toHaveLength(1);
    expect(await t.active()).toMatchObject({ clockStartMin: 0, playedMin: 280, startedOn: "2026-11-01", lastPlayedOn: today });
    expect(await t.rows()).toEqual([["2026-11-02", 100], ...DAYS]);
    expect(await t.summary(r.activityId)).toBe("Continued Run 1 of Celeste, with 3h 00m from Steam");
  });

  it("keeps a clock you typed and puts the minutes on top", async () => {
    const t = await setup();
    await t.finishedRun();
    await t.played();
    await t.start({ mode: "new", clockStartMin: 30 });
    expect(await t.active()).toMatchObject({ clockStartMin: 30, playedMin: 210 });
  });

  it("waitingTime false starts without it and dismisses the offer; undo brings it back", async () => {
    const t = await setup();
    await t.finishedRun();
    await t.played();
    const r = await t.start({ mode: "new", waitingTime: false });
    expect(await t.active()).toMatchObject({ clockStartMin: 280, playedMin: 280, startedOn: today });
    expect(await t.rows()).toEqual([]);
    expect(await t.offers()).toMatchObject([{ resolution: "dismissed" }]);
    expect(await t.summary(r.activityId)).toBe("Started a new run of Celeste");
    await undo(t.db, r.activityId, "ui");
    expect(await t.offers()).toMatchObject([{ resolution: null, resolvedAt: null }]);
  });

  it("leaves out a day you are logging yourself", async () => {
    const t = await setup();
    await t.played();
    const r = await t.start({ skipWaitingDay: today, startedOn: "2026-12-11" });
    expect(await t.rows()).toEqual([["2026-12-11", 120]]);
    expect(await t.active()).toMatchObject({ playedMin: 120 });
    expect(await t.summary(r.activityId)).toBe("Started playing Celeste, with 2h 00m from Steam");
  });

  it("undo takes the run, the days and the minutes back and reopens the offer; starting again takes them again", async () => {
    const t = await setup();
    await t.played();
    const r = await t.start();
    await undo(t.db, r.activityId, "ui");
    expect(await t.rows()).toEqual([]);
    expect(await t.runs()).toEqual([]);
    expect((await t.row(t.g.id)).status).toBe("backlog");
    expect(await t.offers()).toMatchObject([{ resolvedAt: null, resolution: null, payload: { playedMin: 180 } }]);
    await t.start();
    expect(await t.rows()).toEqual(DAYS);
    expect(await t.active()).toMatchObject({ playedMin: 180 });
  });

  it("undo still works when a newer offer opened since: its time joins the old one", async () => {
    const t = await setup();
    await t.played();
    const r = await t.start();
    const dropped = await endRun(t.db, t.g.id, { result: "shelved", today }, "ui");
    await t.seen("2026-12-12T18:00:00Z", 310);
    expect((await t.offers()).map((s) => s.resolvedAt === null)).toEqual([false, true]);
    await undo(t.db, dropped.activityId, "ui");
    await undo(t.db, r.activityId, "ui");
    const offers = await t.offers();
    expect(offers).toHaveLength(1);
    expect(offers[0]).toMatchObject({ resolvedAt: null, payload: { playedMin: 210, beforeMin: 100, steamPlaytimeMin: 310, days: [{ date: "2026-12-11", minutes: 120 }, { date: today, minutes: 90 }] } });
    expect(offers[0]!.reason).toBe("You played 3h 30m on Steam since 11 Dec.");
  });

  it("the timer takes the waiting time too, once", async () => {
    const t = await setup();
    await t.played();
    await startTimer(t.db, at("2026-12-12T16:00:00Z"), t.g.id);
    const r = await stopTimer(t.db, at("2026-12-12T16:20:00Z"));
    expect(r.outcome).toBe("started");
    const rows = await t.db.select().from(playSessions).orderBy(asc(playSessions.playedOn), asc(playSessions.id));
    expect(rows.map((s) => [s.playedOn, s.minutes, s.source])).toEqual([["2026-12-11", 120, "steam"], [today, 60, "steam"], [today, 20, "timer"]]);
    expect(await t.active()).toMatchObject({ clockStartMin: 0, playedMin: 200, startedOn: "2026-12-11" });
    expect(await t.offers()).toMatchObject([{ resolution: "accepted" }]);
    // The timer's one entry takes all of it back.
    await undo(t.db, r.activityId!, "ui");
    expect(await t.rows()).toEqual([]);
    expect(await t.offers()).toMatchObject([{ resolvedAt: null }]);
  });

  it("accepting the suggestion adds the time once, and undoing it brings the offer back", async () => {
    const t = await setup();
    await t.played();
    const [s] = await t.offers();
    const r = await body(await t.api(`/api/suggestions/${s!.id}/accept`, { method: "POST" }));
    expect(await t.rows()).toEqual(DAYS);
    expect(await t.active()).toMatchObject({ clockStartMin: 0, playedMin: 180, startedOn: "2026-12-11" });
    expect(await t.summary(r.activityId)).toBe("Started playing Celeste");
    await undo(t.db, r.activityId, "ui");
    expect(await t.rows()).toEqual([]);
    expect(await t.offers()).toMatchObject([{ resolvedAt: null }]);
  });

  it.each([
    ["heroic", "Heroic", "Heroic"],
    ["generic", "My tracker", "My tracker"],
  ] as const)("takes time from another source (%s), by its name", async (kind, source, name) => {
    const t = await setup();
    await t.db.delete(suggestions);
    const other = (await body(await t.api("/api/games", { method: "POST", json: { title: "Hades" } }))).result;
    const report = (iso: string, input: Partial<ReportInput>) => reportTime(t.db, at(iso), { source, kind, key: "h", ...input });
    await report("2026-12-12T10:00:00Z", { totalMin: 10 });
    await t.db.update(timeLinks).set({ gameId: other.id });
    await report("2026-12-12T11:00:00Z", { totalMin: 55 });
    expect((await body(await t.api(`/api/games/${other.id}`))).waitingTime).toMatchObject({ source: name, minutes: 45 });
    const r = await startPlaying(t.db, other.id, { target: "Main", today }, "ui");
    const [row] = await t.db.select().from(playSessions);
    expect(row).toMatchObject({ minutes: 45, source: kind, note: `From ${name}`, playedOn: today });
    expect(await t.summary(r.activityId)).toBe(`Started playing Hades, with 0h 45m from ${name}`);
  });

  it("works from the API with only the target, starting on the first waiting day", async () => {
    const t = await setup();
    await t.played();
    const r = await t.api(`/api/games/${t.g.id}/start`, { method: "POST", json: { target: "Main" } });
    expect(r.status).toBe(200);
    expect((await body(r)).result.playthrough).toMatchObject({ startedOn: "2026-12-11", playedMin: 180 });
    expect(await t.rows()).toEqual(DAYS);
  });
});

describe("Continue for 100% takes the waiting time", () => {
  it("puts it on the reopened run, and undo restores the lot", async () => {
    const t = await setup();
    await t.finishedRun();
    await t.played();
    const before = { run: (await t.runs())[0]!, status: (await t.db.select().from(games))[0]!.status };
    const r = await continueFor100(t.db, t.g.id, today, "ui");

    expect(await t.runs()).toHaveLength(1);
    expect(await t.active()).toMatchObject({ target: "100%", playedMin: 280, lastPlayedOn: today });
    expect(await t.rows()).toEqual(DAYS);
    expect(r.result.playthrough).toMatchObject({ playedMin: 280, lastPlayedOn: today });
    expect(await t.offers()).toMatchObject([{ resolution: "accepted" }]);
    expect(await t.summary(r.activityId)).toBe("Continued Celeste for 100%, with 3h 00m from Steam");

    await undo(t.db, r.activityId!, "ui");
    expect((await t.db.select().from(games))[0]).toMatchObject({ status: before.status });
    expect((await t.runs())[0]).toMatchObject({ active: false, playedMin: before.run.playedMin, lastPlayedOn: before.run.lastPlayedOn, result: before.run.result, target: before.run.target });
    expect(await t.rows()).toEqual([]);
    expect(await t.offers()).toMatchObject([{ resolution: null, resolvedAt: null }]);
  });

  it("does the same for a completion that has no run", async () => {
    const t = await setup();
    await t.db.insert(completions).values({ gameId: t.g.id, completedOn: "2026-10-20", playedMin: 100 });
    await t.db.update(games).set({ status: "completed" });
    await t.played();
    await continueFor100(t.db, t.g.id, today, "ui");
    expect(await t.active()).toMatchObject({ clockStartMin: 0, playedMin: 280 });
    expect(await t.rows()).toEqual(DAYS);
  });

  it("works through the API", async () => {
    const t = await setup();
    await t.finishedRun();
    await t.played();
    const r = await t.api(`/api/games/${t.g.id}/continue-100`, { method: "POST" });
    expect(r.status).toBe(200);
    expect((await body(r)).result.playthrough).toMatchObject({ playedMin: 280 });
  });
});

describe("a Steam sync repairs a game started without its waiting time", () => {
  const repaired = (t: Awaited<ReturnType<typeof setup>>) =>
    t.db.select().from(activity).where(and(eq(activity.action, "steam.playtime"), eq(activity.summary, "Steam play time for Celeste: 3h 00m from before you started it")));

  it("on the hourly run, once, and undo takes it back for good", async () => {
    const t = await setup();
    await t.played();
    await t.oldStart();
    await t.seen("2026-12-12T16:00:00Z", 280);
    expect(await t.rows()).toEqual(DAYS);
    expect(await t.active()).toMatchObject({ clockStartMin: 0, playedMin: 180, startedOn: today, lastPlayedOn: today });
    expect(await t.offers()).toMatchObject([{ resolution: "accepted" }]);
    expect((await t.sync.status()).playtime.addedMin).toBe(180);
    const [entry] = await repaired(t);
    expect(entry).toBeDefined();

    await t.seen("2026-12-12T17:00:00Z", 280);
    expect(await t.rows()).toEqual(DAYS);
    expect(await repaired(t)).toHaveLength(1);

    await undo(t.db, entry!.id, "ui");
    expect(await t.rows()).toEqual([]);
    expect(await t.active()).toMatchObject({ playedMin: 0 });
    await t.seen("2026-12-12T18:00:00Z", 280);
    expect(await t.rows()).toEqual([]);
  });

  it("alongside new time, and can be undone on its own", async () => {
    const t = await setup();
    await t.played();
    await t.oldStart();
    await t.seen("2026-12-12T16:00:00Z", 310);
    // The 30 new minutes land on the 12th, on top of the hour that was waiting for it.
    expect(await t.rows()).toEqual([["2026-12-11", 120], [today, 90]]);
    expect(await t.active()).toMatchObject({ playedMin: 210 });
    const [entry] = await repaired(t);
    await undo(t.db, entry!.id, "ui");
    expect(await t.rows()).toEqual([[today, 30]]);
    expect(await t.active()).toMatchObject({ playedMin: 30 });
  });

  it("on the one-game sync, which says time was added", async () => {
    const t = await setup();
    await t.played();
    await t.oldStart();
    const achievements = { syncGame: async () => ({ result: null, activityId: null }) } as unknown as AchievementSync;
    const r = await syncSteamGame({ db: t.db, playtime: t.sync, achievements }, t.g.id, "ui");
    expect(r.playtime).toMatchObject({ state: "added", addedMin: 180 });
    expect(r.activityIds).toEqual([(await repaired(t))[0]!.id]);
    expect(await t.rows()).toEqual(DAYS);
  });

  it("leaves a day you logged yourself", async () => {
    const t = await setup();
    await t.played();
    await t.oldStart();
    await addSession(t.db, (await t.active()).id, { minutes: 45, playedOn: today, today }, "ui");
    await t.seen("2026-12-12T16:00:00Z", 280);
    expect(await t.rows()).toEqual([["2026-12-11", 120], [today, 45]]);
    expect(await t.active()).toMatchObject({ playedMin: 165 });
    expect(await t.offers()).toMatchObject([{ resolution: "accepted" }]);
  });

  it("adds to a day that already has newer Steam time, and skips a day you logged, once", async () => {
    const t = await setup();
    await t.played();
    await t.oldStart();
    await addSession(t.db, (await t.active()).id, { minutes: 45, playedOn: "2026-12-11", today }, "ui");
    await t.oldSync(20);
    await t.seen("2026-12-12T16:00:00Z", 300);
    expect(await t.rows()).toEqual([["2026-12-11", 45], [today, 80]]);
    expect(await t.active()).toMatchObject({ playedMin: 125 });
    await t.seen("2026-12-12T17:00:00Z", 300);
    expect(await t.rows()).toEqual([["2026-12-11", 45], [today, 80]]);
    expect(await t.active()).toMatchObject({ playedMin: 125 });
  });

  it("does the same on a replay, taking only what was added out of its clock", async () => {
    const t = await setup();
    await t.finishedRun();
    await t.played();
    await t.oldStart({ mode: "new" });
    await addSession(t.db, (await t.active()).id, { minutes: 45, playedOn: "2026-12-11", today }, "ui");
    await t.oldSync(20);
    await t.seen("2026-12-12T16:00:00Z", 300);
    expect(await t.rows()).toEqual([["2026-12-11", 45], [today, 80]]);
    // 45 logged, 20 newer and 60 waiting.
    expect(await t.active()).toMatchObject({ clockStartMin: 220, playedMin: 345 });
    await t.seen("2026-12-12T17:00:00Z", 300);
    expect(await t.active()).toMatchObject({ clockStartMin: 220, playedMin: 345 });
  });

  it("takes the minutes out of a replay's clock when the clock already held them", async () => {
    const t = await setup();
    await t.finishedRun();
    await t.played();
    await t.oldStart({ mode: "new" });
    expect(await t.active()).toMatchObject({ clockStartMin: 280, playedMin: 280 });
    await t.seen("2026-12-12T16:00:00Z", 280);
    expect(await t.active()).toMatchObject({ clockStartMin: 100, playedMin: 280 });
    expect(await t.rows()).toEqual(DAYS);
    await undo(t.db, (await repaired(t))[0]!.id, "ui");
    expect(await t.active()).toMatchObject({ clockStartMin: 280, playedMin: 280 });
  });

  it("adds to a replay whose clock was something else", async () => {
    const t = await setup();
    await t.finishedRun();
    await t.played();
    await t.oldStart({ clockStartMin: 0 });
    await t.seen("2026-12-12T16:00:00Z", 280);
    expect(await t.active()).toMatchObject({ clockStartMin: 0, playedMin: 180 });
  });

  it.each([
    ["the run was made before the time was seen", async (t: Awaited<ReturnType<typeof setup>>) => {
      await t.db.update(playthroughs).set({ createdAt: new Date("2020-01-01T00:00:00Z") });
    }],
    ["the run started more than two weeks after the last day", async (t: Awaited<ReturnType<typeof setup>>) => {
      await t.db.update(playthroughs).set({ startedOn: "2026-12-27" });
    }],
    ["play time sync is off", async (t: Awaited<ReturnType<typeof setup>>) => {
      await t.setMode("off");
    }],
    ["another source counts for the game", async (t: Awaited<ReturnType<typeof setup>>) => {
      await reportTime(t.db, at("2026-12-12T15:30:00Z"), { source: "Heroic", kind: "heroic", key: "c", totalMin: 5 });
      await t.db.update(timeLinks).set({ gameId: t.g.id });
      const [link] = await t.db.select().from(timeLinks);
      await t.db.insert(timeChoices).values({ gameId: t.g.id, steam: false, sourceId: link!.sourceId });
    }],
  ])("not when %s", async (_why, arrange) => {
    const t = await setup();
    await t.played();
    await t.oldStart();
    await arrange(t);
    await t.seen("2026-12-12T16:00:00Z", 280);
    expect(await t.rows()).toEqual([]);
    expect(await t.offers()).toMatchObject([{ resolvedAt: null }]);
    expect(await repaired(t)).toHaveLength(0);
  });

  it("still when the run started exactly two weeks after the last day", async () => {
    const t = await setup();
    await t.played();
    await t.oldStart({ startedOn: "2026-12-26" });
    await t.seen("2026-12-12T16:00:00Z", 280);
    expect(await t.rows()).toEqual(DAYS);
    expect(await t.active()).toMatchObject({ startedOn: "2026-12-26" });
    expect(await t.db.select().from(completions)).toHaveLength(0);
  });
});
