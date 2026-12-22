/** One counting source per game: "Time comes from". */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import { verifyBackupFile } from "../src/backup/verify.ts";
import { activity, games, playSessions, playthroughs, timeChoices, timeLinks, timeSources } from "../src/db/schema.ts";
import { resetAllData } from "../src/services/data.ts";
import { addSession } from "../src/services/index.ts";
import { syncPlaytime } from "../src/steam/playtime-sync.ts";
import { resetTimeLimiter } from "../src/routes/time.ts";
import { chooseSource, countingOf } from "../src/time/counting.ts";
import { listTime, reportTime, startTimer, stopTimer, updateLink, updateSource, type ReportInput, type TimeCtx, type TimeKind } from "../src/time/ingest.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";
import { body, KEY, STEAM_ID } from "./steam-helpers.ts";

const closers: (() => Promise<void>)[] = [];
const dirs: string[] = [];
const tempFile = async (content: string) => {
  const dir = await mkdtemp(join(tmpdir(), "gt-pick-"));
  dirs.push(dir);
  await writeFile(join(dir, "backup.json"), content);
  return join(dir, "backup.json");
};
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
  resetTimeLimiter();
});

const DAY = "2026-12-12";
const at = (time: string, day = DAY) => new Date(`${day}T${time}:00Z`);

async function setup(o: { steam?: boolean } = {}) {
  const t = await testApp(o.steam === false ? {} : { STEAM_API_KEY: KEY, STEAM_ID });
  closers.push(t.close);
  const ctx = (now: Date): TimeCtx => ({ now, timeZone: "Europe/London", actor: "api", ...(o.steam === false ? { steamConfigured: false } : {}) });

  /** A game being played, so reported time lands on its run. */
  const game = async (title: string, steamAppId?: number) => {
    const g = (await body(await t.api("/api/games", { method: "POST", json: { title, status: "playing" } }))).result as { id: number; title: string };
    if (steamAppId) await t.db.update(games).set({ steamAppId }).where(eq(games.id, g.id));
    return g;
  };
  const SOURCES = { prism: "Prism", mcserver: "Minecraft server", lutris: "Lutris", heroic: "Heroic" } as const;
  type Kind = keyof typeof SOURCES;
  const report = (now: Date, kind: Kind, key: string, totalMin?: number, extra: Partial<ReportInput> = {}) =>
    reportTime(t.db, ctx(now), { source: SOURCES[kind], kind: kind as TimeKind, key, ...(totalMin === undefined ? {} : { totalMin }), ...extra });
  const sourceId = async (kind: Kind) => (await t.db.select().from(timeSources).where(eq(timeSources.name, SOURCES[kind])))[0]!.id;
  const keyRow = async (kind: Kind, key: string) => (await t.db.select().from(timeLinks).where(and(eq(timeLinks.sourceId, await sourceId(kind)), eq(timeLinks.externalKey, key))))[0]!;
  /** A key with a baseline of 0, linked to the game. */
  const linked = async (now: Date, kind: Kind, key: string, gameId: number) => {
    await report(now, kind, key, 0);
    return updateLink(t.db, ctx(now), (await keyRow(kind, key)).id, { gameId });
  };
  const steam = (now: Date, appId: number, playtimeMin: number) =>
    syncPlaytime(t.db, [{ appId, name: "x", playtimeMin, lastPlayedOn: now.toISOString().slice(0, 10), lastPlayedAt: now }], { timeZone: "Europe/London", now });
  const total = async (gameId: number) =>
    (await t.db.select({ m: playSessions.minutes }).from(playSessions).innerJoin(playthroughs, eq(playthroughs.id, playSessions.playthroughId)).where(eq(playthroughs.gameId, gameId))).reduce((n, r) => n + r.m, 0);
  const log = async () => (await t.db.select().from(activity).where(eq(activity.action, "time.counting")).orderBy(desc(activity.id))).map((a) => a.summary);
  const counts = async (gameId: number) => countingOf(t.db, gameId, o.steam !== false);
  const pick = (now: Date, gameId: number, from: "auto" | "steam" | number) => chooseSource(t.db, ctx(now), gameId, from);
  return { ...t, ctx, game, report, sourceId, keyRow, linked, steam, total, log, counts, pick };
}

describe("one source per game", () => {
  it("counts the source linked first, every key of it, and always your own time and the timer", async () => {
    const t = await setup();
    const g = await t.game("Minecraft");
    await t.linked(at("08:00"), "prism", "vanilla", g.id);
    await t.linked(at("08:01"), "prism", "modded", g.id);
    await t.linked(at("08:02"), "mcserver", "player", g.id);
    await t.report(at("10:00"), "prism", "vanilla", 30);
    await t.report(at("10:00"), "prism", "modded", 20);
    const server = await t.report(at("10:00"), "mcserver", "player", 100);
    expect(server).toMatchObject({ linked: true, addedMin: 0, outcome: "not-counted", activityId: null });
    expect(await t.total(g.id)).toBe(50);
    // The key's total is still noted, and nothing waits for it.
    expect(await t.keyRow("mcserver", "player")).toMatchObject({ lastTotalMin: 100, pending: [] });

    const [run] = await t.db.select().from(playthroughs).where(eq(playthroughs.gameId, g.id));
    await addSession(t.db, run!.id, { minutes: 15, today: DAY }, "ui");
    await startTimer(t.db, t.ctx(at("11:00")), g.id);
    await stopTimer(t.db, t.ctx(at("11:10")));
    expect(await t.total(g.id)).toBe(75);
  });

  it("lists games with a choice and says which keys aren't counted", async () => {
    const t = await setup();
    const g = await t.game("Minecraft");
    const one = await t.game("Celeste");
    await t.linked(at("08:00"), "prism", "vanilla", g.id);
    await t.linked(at("08:00"), "prism", "other", one.id);
    await t.linked(at("08:01"), "mcserver", "player", g.id);
    const list = await listTime(t.db);
    const prism = await t.sourceId("prism");
    expect(list.games).toEqual([
      {
        gameId: g.id,
        title: "Minecraft",
        options: [{ from: prism, kind: "prism", name: "Prism" }, { from: await t.sourceId("mcserver"), kind: "mcserver", name: "Minecraft server" }],
        automatic: prism,
        choice: "auto",
        counting: prism,
      },
    ]);
    expect(list.links.map((l) => [l.key, l.countsFrom])).toEqual([["vanilla", null], ["other", null], ["player", "Prism"]]);
  });
});

describe("Automatic and Steam", () => {
  it("leaves a game to Lutris until Steam has recorded time, then takes over and says so", async () => {
    const t = await setup();
    const g = await t.game("Celeste", 10);
    await t.steam(at("07:00"), 10, 0); // owned on Steam, never played there
    await t.linked(at("08:00"), "lutris", "celeste", g.id);
    await t.report(at("09:00"), "lutris", "celeste", 30);
    expect(await t.total(g.id)).toBe(30);
    expect((await t.counts(g.id)).counting).toBe(await t.sourceId("lutris"));
    expect(await t.log()).toEqual([]);

    // The same day's play, now seen by Steam too: only what Lutris didn't already add goes on.
    await t.steam(at("10:00"), 10, 45);
    expect(await t.total(g.id)).toBe(45);
    expect(await t.log()).toEqual(["Time for Celeste now comes from Steam, not Lutris. You can change this under Time comes from."]);
    expect(await t.report(at("11:00"), "lutris", "celeste", 90)).toMatchObject({ addedMin: 0, outcome: "not-counted" });
    await t.steam(at("12:00"), 10, 105);
    expect(await t.total(g.id)).toBe(105);
    expect(await t.log()).toHaveLength(1);
    expect((await listTime(t.db)).links[0]!.countsFrom).toBe("Steam");
  });

  it("doesn't count Steam while the server can't sync it", async () => {
    const t = await setup({ steam: false });
    const g = await t.game("Celeste", 10);
    await t.db.update(games).set({ steamPlaytimeMin: 500 }).where(eq(games.id, g.id));
    await t.linked(at("08:00"), "lutris", "celeste", g.id);
    await t.report(at("09:00"), "lutris", "celeste", 30);
    expect(await t.total(g.id)).toBe(30);
  });

  it("gives nothing to Steam while Steam play time is off, and says so when it comes back on", async () => {
    const t = await setup();
    const g = await t.game("Celeste", 10);
    await t.steam(at("07:00"), 10, 100);
    await t.linked(at("08:00"), "lutris", "celeste", g.id);
    const set = (playtimeSync: string) => t.api("/api/settings", { method: "PUT", json: { steam: { playtimeSync } } });
    expect((await set("off")).status).toBe(200);
    expect((await body(await t.api(`/api/time/games/${g.id}`))).counting).toBe(await t.sourceId("lutris"));
    expect((await set("auto")).status).toBe(200);
    expect(await t.log()).toEqual(["Time for Celeste now comes from Steam, not Lutris. You can change this under Time comes from."]);
    expect(await t.report(at("10:00"), "lutris", "celeste", 60)).toMatchObject({ outcome: "not-counted" });
  });
});

describe("picking a source", () => {
  it("affects new time only, can be undone, and falls back to Automatic when the source goes", async () => {
    const t = await setup();
    const g = await t.game("Minecraft");
    await t.linked(at("08:00"), "prism", "vanilla", g.id);
    await t.linked(at("08:00"), "mcserver", "player", g.id);
    await t.report(at("09:00"), "prism", "vanilla", 60);
    await t.report(at("09:00"), "mcserver", "player", 600);
    const prism = await t.sourceId("prism");
    const server = await t.sourceId("mcserver");

    const switched = await t.pick(at("10:00"), g.id, server);
    expect(switched.counting).toMatchObject({ choice: server, counting: server, automatic: prism });
    expect((await t.log())[0]).toBe("Time for Minecraft now comes from Minecraft server");
    expect(await t.total(g.id)).toBe(60); // nothing added or removed by the switch itself
    // 100 more on the server's total, but only 10 minutes have passed since the switch.
    await t.report(at("10:10"), "mcserver", "player", 700);
    expect(await t.total(g.id)).toBe(70);
    expect(await t.report(at("10:20"), "prism", "vanilla", 90)).toMatchObject({ outcome: "not-counted" });

    expect((await t.api(`/api/activity/${switched.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect(await t.counts(g.id)).toMatchObject({ choice: "auto", counting: prism });
    expect(await t.db.select().from(timeChoices)).toEqual([]);

    await t.pick(at("11:00"), g.id, server);
    await updateSource(t.db, server, { enabled: false });
    expect(await t.counts(g.id)).toMatchObject({ choice: "auto", counting: prism });
    await updateSource(t.db, server, { enabled: true });
    expect(await t.counts(g.id)).toMatchObject({ choice: server, counting: server });
    expect((await t.api(`/api/time/sources/${server}`, { method: "DELETE" })).status).toBe(200);
    expect(await t.counts(g.id)).toMatchObject({ choice: "auto", counting: prism });
    expect(await t.db.select().from(timeChoices)).toEqual([]);
  });

  it("only takes time from after the switch for a session that was running at the time", async () => {
    const t = await setup();
    const g = await t.game("Minecraft");
    await t.linked(at("08:00"), "prism", "vanilla", g.id);
    await t.linked(at("08:00"), "mcserver", "player", g.id);
    const prism = await t.sourceId("prism");
    const server = await t.sourceId("mcserver");

    // Running on the server when it starts counting: from the switch on.
    await t.report(at("09:00"), "mcserver", "player", undefined, { event: "start" });
    await t.pick(at("09:30"), g.id, server);
    await t.report(at("10:00"), "mcserver", "player", undefined, { event: "stop" });
    expect(await t.total(g.id)).toBe(30);

    // Running on a source that stops counting before the stop arrives: nothing.
    await t.report(at("11:00"), "mcserver", "player", undefined, { event: "start" });
    await t.pick(at("11:30"), g.id, prism);
    expect(await t.report(at("12:00"), "mcserver", "player", undefined, { event: "stop" })).toMatchObject({ outcome: "not-counted" });
    expect(await t.total(g.id)).toBe(30);
  });

  it("can be read and set over the API, and refuses a source the game doesn't have", async () => {
    const t = await setup();
    const g = await t.game("Celeste", 10);
    await t.steam(at("07:00"), 10, 100);
    await t.linked(at("08:00"), "heroic", "celeste", g.id);
    const heroic = await t.sourceId("heroic");
    const url = `/api/time/games/${g.id}`;
    expect(await body(await t.api(url))).toEqual({
      options: [{ from: "steam", kind: "steam", name: "Steam" }, { from: heroic, kind: "heroic", name: "Heroic" }],
      automatic: "steam",
      choice: "auto",
      counting: "steam",
    });
    const put = await body(await t.api(url, { method: "PUT", json: { from: heroic } }));
    expect(put.result).toMatchObject({ choice: heroic, counting: heroic });
    expect(put.activityId).toBeGreaterThan(0);
    expect((await body(await t.api(url, { method: "PUT", json: { from: heroic } }))).activityId).toBeNull();
    expect((await t.api(url, { method: "PUT", json: { from: 999 } })).status).toBe(400);
    expect((await t.api(url, { method: "PUT", json: { from: "nope" } })).status).toBe(400);
    expect((await t.api("/api/time/games/999")).status).toBe(404);
    // With Heroic picked, Steam's new time is only cached.
    await t.steam(new Date(Date.now() + 3_600_000), 10, 160);
    expect(await t.total(g.id)).toBe(0);
    expect((await t.db.select().from(games).where(eq(games.id, g.id)))[0]!.steamPlaytimeMin).toBe(160);
  });
});

describe("linking a key to a game that already has a source", () => {
  it("doesn't add the kept time when another source counts, and says which", async () => {
    const t = await setup();
    const g = await t.game("Celeste", 10);
    await t.steam(at("07:00"), 10, 100);
    await t.report(at("08:00"), "lutris", "celeste", 0);
    await t.report(at("09:00"), "lutris", "celeste", 40);
    const r = await updateLink(t.db, t.ctx(at("10:00")), (await t.keyRow("lutris", "celeste")).id, { gameId: g.id });
    expect(r).toMatchObject({ addedMin: 0, skippedMin: 40, countsFrom: "Steam", activityId: null });
    expect(await t.total(g.id)).toBe(0);
    expect((await t.keyRow("lutris", "celeste")).pending).toEqual([]);
  });

  it("adds the kept time when the new source is picked, leaving out minutes already added those days", async () => {
    const t = await setup();
    const g = await t.game("Minecraft");
    await t.linked(at("08:00", "2026-12-11"), "prism", "vanilla", g.id);
    await t.report(at("20:00", "2026-12-11"), "prism", "vanilla", 20);
    // The server saw 30 minutes on the 11th and 45 on the 12th before it was linked.
    await t.report(at("08:00", "2026-12-10"), "mcserver", "player", 0);
    await t.report(at("21:00", "2026-12-11"), "mcserver", "player", 30);
    await t.report(at("09:00"), "mcserver", "player", 75);
    const server = await t.sourceId("mcserver");
    const r = await updateLink(t.db, t.ctx(at("10:00")), (await t.keyRow("mcserver", "player")).id, { gameId: g.id, from: server });
    expect(r).toMatchObject({ addedMin: 55, skippedMin: 20 });
    expect(await t.total(g.id)).toBe(75);
    expect((await t.counts(g.id)).counting).toBe(server);
    // Undoing the link puts both the time and the pick back.
    expect((await t.api(`/api/activity/${r.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect(await t.total(g.id)).toBe(20);
    expect(await t.db.select().from(timeChoices)).toEqual([]);
  });

  it("accepts the choice over the API, keeping the old one when asked", async () => {
    const t = await setup();
    const g = await t.game("Minecraft");
    await t.linked(at("08:00"), "prism", "vanilla", g.id);
    await t.report(at("08:30"), "mcserver", "player", 0);
    await t.report(at("09:00"), "mcserver", "player", 25);
    const prism = await t.sourceId("prism");
    const res = await body(await t.api(`/api/time/links/${(await t.keyRow("mcserver", "player")).id}`, { method: "PATCH", json: { gameId: g.id, from: prism } }));
    expect(res.result).toMatchObject({ addedMin: 0, skippedMin: 25, countsFrom: "Prism" });
    expect((await t.counts(g.id)).choice).toBe(prism);
    expect(await t.total(g.id)).toBe(0);
  });
});

describe("picks survive merges and backups", () => {
  it("moves the pick with a merge and puts it back on undo", async () => {
    const t = await setup();
    const keep = await t.game("Minecraft");
    const drop = (await body(await t.api("/api/games", { method: "POST", json: { title: "Minecraft Java", status: "backlog" } }))).result as { id: number };
    await t.linked(at("08:00"), "prism", "vanilla", drop.id);
    await t.linked(at("08:00"), "mcserver", "player", drop.id);
    const server = await t.sourceId("mcserver");
    await t.pick(at("09:00"), drop.id, server);
    const merged = await body(await t.api("/api/games/merge", { method: "POST", json: { keepId: keep.id, dropId: drop.id } }));
    expect(await t.counts(keep.id)).toMatchObject({ choice: server });
    expect((await t.api(`/api/activity/${merged.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect(await t.db.select({ gameId: timeChoices.gameId }).from(timeChoices)).toEqual([{ gameId: drop.id }]);
  });

  it("is backed up, restored, checked, and cleared by Start fresh", async () => {
    const t = await setup();
    const g = await t.game("Minecraft");
    await t.linked(at("08:00"), "prism", "vanilla", g.id);
    await t.linked(at("08:00"), "mcserver", "player", g.id);
    await t.pick(at("09:00"), g.id, await t.sourceId("mcserver"));
    const file = JSON.parse(JSON.stringify(await exportBackup(t.db)));
    expect(file.timeChoices).toHaveLength(1);
    expect(file.timeLinks[0].linkedAt).toBe("2026-12-12T08:00:00.000Z");
    expect((await verifyBackupFile(t.db, await tempFile(JSON.stringify(file)))).status).toBe("passed");

    const target = await testDb();
    closers.push(target.close);
    await restoreBackup(target.db, file, "ui");
    const again = JSON.parse(JSON.stringify(await exportBackup(target.db)));
    expect(again.timeChoices).toEqual(file.timeChoices);
    expect(again.timeLinks).toEqual(file.timeLinks);

    const bad = structuredClone(file);
    bad.timeChoices[0].sourceId = 999;
    await expect(restoreBackup(target.db, bad, "ui")).rejects.toThrow(/time source pick/);

    await resetAllData(target.db, "ui");
    expect(await target.db.select().from(timeChoices)).toEqual([]);
  });
});
