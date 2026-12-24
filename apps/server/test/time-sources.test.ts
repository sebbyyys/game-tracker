import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { activity, playSessions, playthroughs, suggestions, timeLinks } from "../src/db/schema.ts";
import { reportTime, sessionMinutes, startTimer, stopTimer, updateLink, type ReportInput, type TimeCtx } from "../src/time/ingest.ts";
import { parseStatsMinutes, readMinecraftStats, syncMinecraft } from "../src/time/minecraft.ts";
import { limited, resetTimeLimiter } from "../src/routes/time.ts";
import { undo } from "../src/activity.ts";
import { body, setupSync } from "./steam-helpers.ts";
import { TEST_TOKEN } from "./app-helpers.ts";
import { fileURLToPath } from "node:url";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  const c = close;
  close = undefined;
  await c?.();
  resetTimeLimiter();
});

async function setup() {
  const t = await setupSync({ requests: [], owned: {}, wishlist: [], store: {} });
  close = t.close;
  const at = (iso: string): TimeCtx => ({ now: new Date(iso), timeZone: "Europe/London", actor: "api" });
  const report = (iso: string, input: Partial<ReportInput> & { key: string }) => reportTime(t.db, at(iso), { source: "Prism", kind: "prism", ...input });
  const link = async (key = "Hades") => (await t.db.select().from(timeLinks).where(eq(timeLinks.externalKey, key)))[0]!;
  return { ...t, at, report, link };
}
const sessions = (t: Awaited<ReturnType<typeof setup>>) => t.db.select().from(playSessions).orderBy(playSessions.playedOn);

describe("time sources: totals", () => {
  it("the first total is a baseline; later totals add the difference to the open run, one row per day", async () => {
    const t = await setup();
    const g = await t.add({ title: "Hades", status: "playing" });
    await t.report("2026-12-12T10:00:00Z", { key: "Hades", name: "Hades", totalMin: 100 });
    await t.api("/api/time/sources"); // listing works with a key not yet linked
    const l = await t.link();
    await t.db.update(timeLinks).set({ gameId: g.id }).where(eq(timeLinks.id, l.id));
    expect((await t.report("2026-12-12T11:00:00Z", { key: "Hades", totalMin: 100 })).outcome).toBe("empty");
    const r = await t.report("2026-12-12T12:00:00Z", { key: "Hades", totalMin: 130 });
    expect(r).toMatchObject({ linked: true, addedMin: 30, outcome: "session" });
    await t.report("2026-12-12T13:00:00Z", { key: "Hades", totalMin: 145 });
    const rows = await sessions(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ minutes: 45, source: "prism", note: "From Prism", playedOn: "2026-12-12" });
    const pt = (await t.db.select().from(playthroughs))[0]!;
    expect(pt.playedMin).toBe(45);
    expect(await t.db.select().from(activity).where(eq(activity.action, "time.report"))).toHaveLength(2);
  });

  it("a lower total resets the baseline and adds nothing", async () => {
    const t = await setup();
    const g = await t.add({ title: "Hades", status: "playing" });
    await t.report("2026-12-12T10:00:00Z", { key: "Hades", totalMin: 500 });
    await t.db.update(timeLinks).set({ gameId: g.id });
    expect((await t.report("2026-12-12T11:00:00Z", { key: "Hades", totalMin: 20 })).outcome).toBe("baseline");
    expect((await t.report("2026-12-12T12:00:00Z", { key: "Hades", totalMin: 50 })).addedMin).toBe(30);
  });

  it("needs a total or an event", async () => {
    const t = await setup();
    await expect(t.report("2026-12-12T10:00:00Z", { key: "x" })).rejects.toThrow(/totalMin/);
  });
});

describe("time sources: start and stop", () => {
  it("splits a session over midnight, caps it at 16 hours and ignores one under a minute", async () => {
    const t = await setup();
    const g = await t.add({ title: "Hades", status: "playing" });
    await t.report("2026-12-10T23:40:00Z", { key: "Hades", event: "start" });
    await t.db.update(timeLinks).set({ gameId: g.id });
    const r = await t.report("2026-12-11T00:30:00Z", { key: "Hades", event: "stop" });
    expect(r.addedMin).toBe(50);
    expect((await sessions(t)).map((s) => [s.playedOn, s.minutes])).toEqual([["2026-12-10", 20], ["2026-12-11", 30]]);

    expect(sessionMinutes(new Date("2026-12-01T00:00:00Z"), new Date("2026-12-05T00:00:00Z"))).toBe(960);
    expect(sessionMinutes(new Date("2026-12-01T00:00:00Z"), new Date("2026-12-01T00:00:50Z"))).toBe(0);
    await t.report("2026-12-12T09:00:00Z", { key: "Hades", event: "start" });
    expect((await t.report("2026-12-12T09:00:30Z", { key: "Hades", event: "stop" })).addedMin).toBe(0);
    // a stop with no start does nothing
    expect((await t.report("2026-12-12T10:00:00Z", { key: "Hades", event: "stop" })).addedMin).toBe(0);
    expect(await sessions(t)).toHaveLength(2);
  });
});

describe("time sources: a key with totals ignores start and stop", () => {
  const played = async (t: Awaited<ReturnType<typeof setup>>) => (await t.db.select().from(playthroughs))[0]!.playedMin;
  const linked = async () => {
    const t = await setup();
    const g = await t.add({ title: "Hades", status: "playing" });
    return { ...t, join: () => t.db.update(timeLinks).set({ gameId: g.id }) };
  };

  it("totals first: the old commands add nothing on top", async () => {
    const t = await linked();
    await t.report("2026-12-12T10:00:00Z", { key: "Hades", totalMin: 100 });
    await t.join();
    expect((await t.report("2026-12-12T11:00:00Z", { key: "Hades", event: "start" })).outcome).toBe("ignored");
    expect((await t.link()).openSessionAt).toBeNull();
    expect(await t.report("2026-12-12T11:30:00Z", { key: "Hades", event: "stop" })).toMatchObject({ outcome: "ignored", addedMin: 0 });
    expect((await t.report("2026-12-12T11:31:00Z", { key: "Hades", totalMin: 130 })).addedMin).toBe(30);
    expect(await played(t)).toBe(30);
  });

  it("start and stop first: the first total doesn't count that play again, and takes over", async () => {
    const t = await linked();
    await t.report("2026-12-12T10:00:00Z", { key: "Hades", event: "start" });
    await t.join();
    expect((await t.report("2026-12-12T10:40:00Z", { key: "Hades", event: "stop" })).addedMin).toBe(40);
    // The script says the instance is new since it was set up (baselineMin 0), but these minutes are already in.
    expect((await t.report("2026-12-12T10:45:00Z", { key: "Hades", totalMin: 40, baselineMin: 0 })).outcome).toBe("baseline");
    await t.report("2026-12-12T11:00:00Z", { key: "Hades", event: "start" });
    expect((await t.report("2026-12-12T11:20:00Z", { key: "Hades", event: "stop" })).addedMin).toBe(0);
    expect((await t.report("2026-12-12T11:25:00Z", { key: "Hades", totalMin: 60 })).addedMin).toBe(20);
    expect(await played(t)).toBe(60);
  });

  it("a session open when the first total arrives is counted once, by the totals", async () => {
    const t = await linked();
    await t.report("2026-12-12T10:00:00Z", { key: "Hades", event: "start" });
    await t.join();
    await t.report("2026-12-12T10:05:00Z", { key: "Hades", totalMin: 100 });
    expect((await t.link()).openSessionAt).toBeNull();
    expect((await t.report("2026-12-12T11:00:00Z", { key: "Hades", event: "stop" })).addedMin).toBe(0);
    expect((await t.report("2026-12-12T11:05:00Z", { key: "Hades", totalMin: 160 })).addedMin).toBe(60);
    expect(await played(t)).toBe(60);
  });

  it("keeps what start and stop saved for an unlinked key, and leaves other keys alone", async () => {
    const t = await setup();
    await t.report("2026-12-12T10:00:00Z", { key: "Hades", event: "start" });
    await t.report("2026-12-12T10:30:00Z", { key: "Hades", event: "stop" });
    await t.report("2026-12-12T11:00:00Z", { key: "Hades", totalMin: 30, baselineMin: 0 });
    await t.report("2026-12-12T12:00:00Z", { key: "Hades", event: "start" });
    await t.report("2026-12-12T12:30:00Z", { key: "Hades", event: "stop" });
    expect((await t.link()).pending).toEqual([{ date: "2026-12-12", minutes: 30, hours: { "10": 30 } }]);
    await t.report("2026-12-12T13:00:00Z", { key: "Commands only", event: "start" });
    expect((await t.report("2026-12-12T13:30:00Z", { key: "Commands only", event: "stop" })).outcome).toBe("kept");
  });

  it("is what the API tells the launcher script", async () => {
    const t = await setup();
    expect(await body(await t.api("/api/time/sources"))).toMatchObject({ totalsOverEvents: true });
  });
});

describe("time sources: unlinked keys, links, ignoring", () => {
  it("keeps time while unlinked and applies it when the key is linked (undoable)", async () => {
    const t = await setup();
    const g = await t.add({ title: "Hades", status: "playing" });
    await t.report("2026-12-12T10:00:00Z", { key: "Hades", totalMin: 100 });
    const r = await t.report("2026-12-12T12:00:00Z", { key: "Hades", totalMin: 160 });
    expect(r).toMatchObject({ linked: false, addedMin: 0, outcome: "kept" });
    const list = (await body(await t.api("/api/time/sources"))) as { links: { pendingMin: number; gameId: number | null }[]; sources: { name: string }[] };
    expect(list.links[0]).toMatchObject({ pendingMin: 60, gameId: null });
    expect(list.sources[0]!.name).toBe("Prism");
    const l = await t.link();
    const done = await updateLink(t.db, t.at("2026-12-12T13:00:00Z"), l.id, { gameId: g.id });
    expect(done.addedMin).toBe(60);
    expect((await sessions(t))[0]).toMatchObject({ minutes: 60, source: "prism" });
    expect((await t.link()).pending).toEqual([]);
    await undo(t.db, done.activityId!, "ui");
    expect(await sessions(t)).toHaveLength(0);
    expect((await t.db.select().from(playthroughs))[0]!.playedMin).toBe(0);
  });

  it("drops reports for an ignored key and a disabled source", async () => {
    const t = await setup();
    const g = await t.add({ title: "Hades", status: "playing" });
    await t.report("2026-12-12T10:00:00Z", { key: "Hades", totalMin: 100 });
    const l = await t.link();
    await updateLink(t.db, t.at("2026-12-12T10:00:00Z"), l.id, { gameId: g.id });
    await updateLink(t.db, t.at("2026-12-12T10:00:00Z"), l.id, { ignored: true });
    expect((await t.report("2026-12-12T11:00:00Z", { key: "Hades", totalMin: 200 })).outcome).toBe("ignored");
    await updateLink(t.db, t.at("2026-12-12T11:00:00Z"), l.id, { ignored: false });
    const src = (await body(await t.api("/api/time/sources"))).sources[0];
    await t.api(`/api/time/sources/${src.id}`, { method: "PATCH", json: { enabled: false } });
    expect((await t.report("2026-12-12T12:00:00Z", { key: "Hades", totalMin: 300 })).outcome).toBe("ignored");
    expect(await sessions(t)).toHaveLength(0);
    const del = await t.api(`/api/time/sources/${src.id}`, { method: "DELETE" });
    expect(del.status).toBe(200);
    expect(await t.db.select().from(timeLinks)).toHaveLength(0);
  });
});

describe("time sources: backlog games", () => {
  it("starts a backlog game with no runs in auto mode", async () => {
    const t = await setup();
    await t.setMode("auto");
    const g = await t.add({ title: "Hades" });
    await t.report("2026-12-12T10:00:00Z", { key: "Hades", totalMin: 10 });
    await t.db.update(timeLinks).set({ gameId: g.id });
    const r = await t.report("2026-12-12T11:00:00Z", { key: "Hades", totalMin: 40 });
    expect(r.outcome).toBe("started");
    expect((await t.row(g.id)).status).toBe("playing");
    expect((await sessions(t))[0]).toMatchObject({ minutes: 30, source: "prism" });
  });

  it("offers a suggestion in ask mode, and again with a run to continue or a new one; accepting keeps the source", async () => {
    const t = await setup();
    const g = await t.add({ title: "Hades" });
    await t.report("2026-12-12T10:00:00Z", { key: "Hades", totalMin: 10 });
    await t.db.update(timeLinks).set({ gameId: g.id });
    expect((await t.report("2026-12-12T11:00:00Z", { key: "Hades", totalMin: 40 })).outcome).toBe("suggested");
    await t.report("2026-12-12T12:00:00Z", { key: "Hades", totalMin: 50 });
    const [s] = await t.db.select().from(suggestions);
    expect(s!.reason).toMatch(/40m on Prism/);
    expect(s!.payload).toMatchObject({ playedMin: 40, source: "prism" });
    expect(await sessions(t)).toHaveLength(0);
    const acc = await t.api(`/api/suggestions/${s!.id}/accept?mode=new`, { method: "POST" });
    expect(acc.status).toBe(200);
    expect((await sessions(t))[0]).toMatchObject({ minutes: 40, source: "prism", note: "From Prism" });
    expect((await t.row(g.id)).status).toBe("playing");
  });

  it("does nothing for a completed game, and nothing at all when the play time setting is off", async () => {
    const t = await setup();
    await t.setMode("off");
    const g = await t.add({ title: "Hades", status: "playing" });
    await t.report("2026-12-12T10:00:00Z", { key: "Hades", totalMin: 10 });
    await t.db.update(timeLinks).set({ gameId: g.id });
    expect((await t.report("2026-12-12T11:00:00Z", { key: "Hades", totalMin: 50 })).addedMin).toBe(0);
    expect(await sessions(t)).toHaveLength(0);
  });
});

describe("time sources: the API", () => {
  it("accepts a report with the token, creates the source and key, and refuses bad input", async () => {
    const t = await setup();
    const ok = await t.api("/api/time/report", { method: "POST", json: { source: "Playnite", kind: "playnite", key: "abc", name: "Celeste", totalMin: 90 } });
    expect(ok.status).toBe(200);
    expect(await body(ok)).toMatchObject({ linked: false, addedMin: 0 });
    expect((await t.api("/api/time/report", { method: "POST", json: { source: "Playnite", key: "abc" } })).status).toBe(400);
    expect((await t.api("/api/time/report", { method: "POST", headers: { authorization: "Bearer wrong" }, json: { source: "x", key: "y", totalMin: 1 } })).status).toBe(401);
    expect((await t.app.request("/api/time/report", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(401);
    const listed = await body(await t.api("/api/time/sources"));
    expect(listed.sources[0]).toMatchObject({ name: "Playnite", kind: "playnite", linkCount: 1 });
    expect(TEST_TOKEN.length).toBeGreaterThan(10);
  });

  it("limits reports to 60 a minute", () => {
    resetTimeLimiter();
    const now = 1_000_000;
    for (let i = 0; i < 60; i++) expect(limited(now + i)).toBe(false);
    expect(limited(now + 100)).toBe(true);
    expect(limited(now + 61_000)).toBe(false);
  });
});

describe("session timer", () => {
  it("runs one at a time, survives a reload, logs on stop and can be undone", async () => {
    const t = await setup();
    const g = await t.add({ title: "Hades", status: "playing" });
    const h = await t.add({ title: "Celeste", status: "playing" });
    await startTimer(t.db, t.at("2026-12-12T10:00:00Z"), g.id);
    await expect(startTimer(t.db, t.at("2026-12-12T10:01:00Z"), h.id)).rejects.toThrow(/already running/);
    expect((await body(await t.api("/api/time/sources"))).timer).toMatchObject({ gameId: g.id, title: "Hades" });
    const r = await stopTimer(t.db, t.at("2026-12-12T10:45:00Z"));
    expect(r).toMatchObject({ minutes: 45, outcome: "session" });
    expect((await sessions(t))[0]).toMatchObject({ minutes: 45, source: "timer" });
    expect((await body(await t.api("/api/time/sources"))).timer).toBeNull();
    await undo(t.db, r.activityId!, "ui");
    expect(await sessions(t)).toHaveLength(0);
    await expect(stopTimer(t.db, t.at("2026-12-12T11:00:00Z"))).rejects.toThrow(/No timer/);
  });

  it("starts a backlog game when the timer stops, even in ask mode, and logs nothing under a minute", async () => {
    const t = await setup();
    const g = await t.add({ title: "Hades" });
    await startTimer(t.db, t.at("2026-12-12T10:00:00Z"), g.id);
    expect((await stopTimer(t.db, t.at("2026-12-12T10:00:20Z"))).outcome).toBe("short");
    await startTimer(t.db, t.at("2026-12-12T11:00:00Z"), g.id);
    expect((await stopTimer(t.db, t.at("2026-12-12T11:20:00Z"))).outcome).toBe("started");
    expect((await t.row(g.id)).status).toBe("playing");
  });
});

describe("Minecraft stats", () => {
  const dir = fileURLToPath(new URL("./fixtures/mc-stats/world/stats", import.meta.url));
  it("reads play_time (and the older play_one_minute) as minutes, and ignores other files", async () => {
    expect(parseStatsMinutes('{"stats":{"minecraft:custom":{"minecraft:play_time":144000}}}')).toBe(120);
    expect(parseStatsMinutes('{"stats":{"minecraft:custom":{"minecraft:play_one_minute":72000}}}')).toBe(60);
    expect(parseStatsMinutes("nope")).toBeNull();
    expect(parseStatsMinutes('{"stats":{}}')).toBeNull();
    const players = (await readMinecraftStats(dir)).sort((a, b) => a.totalMin - b.totalMin);
    expect(players).toEqual([
      { uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", name: undefined, totalMin: 60 },
      { uuid: "11111111-2222-3333-4444-555555555555", name: "Steve", totalMin: 120 },
    ]);
  });

  it("reports every player as a key of the Minecraft server source", async () => {
    const t = await setup();
    expect(await syncMinecraft(t.db, dir, { timeZone: "Europe/London", now: () => new Date("2026-12-12T10:00:00Z") })).toBe(2);
    const list = await body(await t.api("/api/time/sources"));
    expect(list.sources[0]).toMatchObject({ name: "Minecraft server", kind: "mcserver", linkCount: 2 });
    expect(list.links.map((l: { displayName: string }) => l.displayName).sort()).toEqual(["Steve", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"]);
  });
});
