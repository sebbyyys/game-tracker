import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, isNull } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AchievementSync, registerSync } from "../src/achievements/steam-sync.ts";
import { activity, completions, games, playthroughs, playSessions, suggestions, timeChoices, timeLinks, timeSources } from "../src/db/schema.ts";
import { DetailsFiller, registerDetails } from "../src/enrich/details.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { syncSteamGame } from "../src/steam/game-sync.ts";
import { registerSteamSync, SteamSync } from "../src/steam/sync.ts";
import { testApp } from "./app-helpers.ts";
import { body, KEY, STEAM_ID, ts } from "./steam-helpers.ts";

interface Fake {
  requests: string[];
  owned: Record<number, number>;
  unlocked: Record<string, string>;
  ownedStatus?: number;
  achievementStatus?: number;
  /** Every request fails with an error that quotes the address, key and all. */
  explode?: boolean;
  /** Holds back the answer to the next library reads; what it says is fixed when the request is made. */
  gate?: Promise<void>;
}

function fakeSteam(f: Fake): FetchLike {
  return async (url) => {
    f.requests.push(url);
    if (f.explode) throw new Error(`connect failed for ${url}`);
    const u = new URL(url);
    switch (u.pathname) {
      case "/IPlayerService/GetOwnedGames/v1/": {
        if (f.ownedStatus) return new Response("no", { status: f.ownedStatus });
        const list = Object.entries(f.owned).map(([id, min]) => ({ appid: Number(id), name: `App ${id}`, playtime_forever: min }));
        await f.gate;
        return Response.json({ response: { games: list } });
      }
      case "/ISteamUserStats/GetSchemaForGame/v2/":
        if (f.achievementStatus) return new Response("no", { status: f.achievementStatus });
        return Response.json({ game: { availableGameStats: { achievements: [{ name: "A1", displayName: "First" }, { name: "A2", displayName: "Second" }] } } });
      case "/ISteamUserStats/GetPlayerAchievements/v1/":
        return Response.json({ playerstats: { success: true, achievements: ["A1", "A2"].map((n) => ({ apiname: n, achieved: f.unlocked[n] ? 1 : 0, unlocktime: f.unlocked[n] ? ts(f.unlocked[n]!) : 0 })) } });
      case "/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/":
        return Response.json({ achievementpercentages: { achievements: [] } });
      default:
        return new Response("?", { status: 404 });
    }
  };
}

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

const ownedReads = (f: Fake) => f.requests.filter((r) => r.includes("GetOwnedGames")).length;
const gate = () => {
  let open!: () => void;
  const wait = new Promise<void>((done) => (open = done));
  return { wait, open };
};

async function setup(owned: Record<number, number> = { 10: 160 }, env: Record<string, string> = {}) {
  const f: Fake = { requests: [], owned, unlocked: {} };
  const t = await testApp(env);
  cleanup.push(t.close);
  const now = () => new Date("2026-12-12T12:00:00Z");
  const cfg = { apiKey: KEY, steamId: STEAM_ID, timeZone: "Europe/London", fetch: fakeSteam(f), gaps: { "*": 0 } };
  const playtime = new SteamSync(t.db, cfg, { now });
  const achievements = new AchievementSync(t.db, cfg, { now });
  registerSteamSync(t.db, playtime);
  registerSync(t.db, achievements);
  const add = async (json: object, extra: Partial<typeof games.$inferInsert> = {}) => {
    const g = (await body(await t.api("/api/games", { method: "POST", json }))).result as { id: number; title: string };
    if (Object.keys(extra).length) await t.db.update(games).set(extra).where(eq(games.id, g.id));
    return g;
  };
  /** A game being played: `logged` minutes on the run, `steam` minutes already seen on Steam. */
  const playing = async (logged = 100, steam = 100, appId = 10) => {
    const g = await add({ title: `Zz game ${appId}`, status: "playing" }, { steamAppId: appId, steamPlaytimeMin: steam, owned: true });
    await t.db.update(playthroughs).set({ playedMin: logged }).where(eq(playthroughs.gameId, g.id));
    return g;
  };
  const row = async (id: number) => (await t.db.select().from(games).where(eq(games.id, id)))[0]!;
  const run = async (id: number) => (await t.db.select().from(playthroughs).where(eq(playthroughs.gameId, id)))[0]!;
  const sync = (id: number) => t.api(`/api/games/${id}/steam-sync`, { method: "POST" });
  const synced = async (id: number) => body(await sync(id));
  const openSuggestions = () => t.db.select().from(suggestions).where(isNull(suggestions.resolvedAt));
  const complete = (id: number, json: object = {}) => t.api(`/api/games/${id}/complete`, { method: "POST", json });
  const undo = (id: number) => t.api(`/api/activity/${id}/undo`, { method: "POST" });
  return { ...t, f, playtime, achievements, add, playing, row, run, sync, synced, openSuggestions, complete, undo };
}

describe("POST /api/games/{id}/steam-sync", () => {
  it("syncs play time and achievements for that game only, with no daily note", async () => {
    const t = await setup({ 10: 160, 11: 500 });
    t.f.unlocked.A1 = "2026-12-12";
    const g = await t.playing(100, 100);
    const other = await t.playing(100, 100, 11);
    // Something yesterday, which a full run would write a note about.
    await t.db.insert(playSessions).values({ playthroughId: (await t.run(other.id)).id, playedOn: "2026-12-11", minutes: 30, source: "steam" });
    const before = await t.row(other.id);

    const r = await t.synced(g.id);
    expect(r.playtime).toEqual({ state: "added", addedMin: 60, steamMin: 160, message: null });
    expect(r.achievements).toMatchObject({ added: 2, unlocked: 1, total: 2, unlockedTotal: 1 });
    expect(r.achievementsMessage).toBeNull();
    expect(r.details).toEqual({ state: "off", filled: [], message: null });
    expect(r).toMatchObject({ gameId: g.id, playedMin: 160, clockStartMin: 0, runMin: 160 });
    expect(r.activityIds).toHaveLength(2);
    expect(r.activityIds[0]).toBeGreaterThan(r.activityIds[1]);

    expect(await t.row(other.id)).toEqual(before);
    expect((await t.run(other.id)).playedMin).toBe(100);
    expect(await t.db.select().from(activity).where(eq(activity.action, "steam.daily"))).toHaveLength(0);
    const [log] = await t.db.select().from(activity).where(eq(activity.action, "steam.playtime"));
    expect(log!.summary).toBe("Steam play time for Zz game 10: 1 session added (1h 00m)");
  });

  it("is undone by undoing its activities newest first", async () => {
    const t = await setup();
    t.f.unlocked.A1 = "2026-12-12";
    const g = await t.playing();
    const r = await t.synced(g.id);
    for (const id of r.activityIds) expect((await t.undo(id)).status).toBe(200);
    expect((await t.run(g.id)).playedMin).toBe(100);
    expect(await t.db.select().from(playSessions)).toHaveLength(0);
    expect((await body(await t.api(`/api/achievements?gameId=${g.id}`))) as unknown[]).toHaveLength(0);
  });

  it("keeps each status and the play time setting as they are", async () => {
    const t = await setup({ 10: 160, 11: 160, 12: 105 });
    const done = await t.add({ title: "Zz done" }, { steamAppId: 10, steamPlaytimeMin: 100, status: "completed", owned: true });
    const off = await t.playing(100, 100, 11);
    const small = await t.add({ title: "Zz small" }, { steamAppId: 12, steamPlaytimeMin: 100, owned: true });
    const unlisted = await t.add({ title: "Zz unlisted" }, { steamAppId: 99 });

    expect((await t.synced(done.id)).playtime).toMatchObject({ state: "suggested", addedMin: 0 });
    expect((await t.openSuggestions()).map((s) => s.kind)).toEqual(["start_playing"]);
    // Under ten minutes on a backlog game: held, as in the hourly run.
    expect((await t.synced(small.id)).playtime).toMatchObject({ state: "unchanged", addedMin: 0 });
    expect((await t.row(small.id)).steamPlaytimeMin).toBe(100);
    expect((await t.synced(unlisted.id)).playtime).toMatchObject({ state: "not-in-library", message: null });

    await t.api("/api/settings", { method: "PUT", json: { steam: { playtimeSync: "off" } } });
    expect((await t.synced(off.id)).playtime).toMatchObject({ state: "off", addedMin: 0, steamMin: 160 });
    expect((await t.run(off.id)).playedMin).toBe(100);
  });

  it("only refreshes the Steam total for a game another tracker counts", async () => {
    const t = await setup();
    const g = await t.playing();
    const [source] = await t.db.insert(timeSources).values({ kind: "prism", name: "Prism" }).returning();
    await t.db.insert(timeLinks).values({ sourceId: source!.id, gameId: g.id, externalKey: "k", displayName: "Zz key", linkedAt: new Date("2026-12-01T00:00:00Z") });
    await t.db.insert(timeChoices).values({ gameId: g.id, steam: false, sourceId: source!.id });
    expect((await t.synced(g.id)).playtime).toMatchObject({ state: "other-source", addedMin: 0, steamMin: 160 });
    expect((await t.run(g.id)).playedMin).toBe(100);
  });
});

describe("one Steam read and write at a time", () => {
  it("a one-game sync waits for the full run, so the time is counted once", async () => {
    const t = await setup({ 10: 160 });
    const g = await t.playing(100, 100);
    const held = gate();
    t.f.gate = held.wait;
    const full = t.playtime.run();
    await vi.waitFor(() => expect(ownedReads(t.f)).toBe(1));
    t.f.owned[10] = 260;
    t.f.gate = undefined;
    const one = t.sync(g.id);
    await new Promise((done) => setTimeout(done, 100));
    expect(ownedReads(t.f)).toBe(1); // not read while the full run is on its way
    held.open();
    await full;
    expect((await body(await one)).playtime).toMatchObject({ state: "added", addedMin: 100 });
    await t.playtime.run();
    expect((await t.run(g.id)).playedMin).toBe(260);
    expect((await t.row(g.id)).steamPlaytimeMin).toBe(260);
  });

  it("and the full run waits for a one-game sync", async () => {
    const t = await setup({ 10: 160 });
    const g = await t.playing(100, 100);
    const held = gate();
    t.f.gate = held.wait;
    const one = t.sync(g.id);
    await vi.waitFor(() => expect(ownedReads(t.f)).toBe(1));
    t.f.owned[10] = 260;
    t.f.gate = undefined;
    const full = t.playtime.run();
    await new Promise((done) => setTimeout(done, 100));
    expect(ownedReads(t.f)).toBe(1);
    held.open();
    await Promise.all([one, full]);
    expect((await t.run(g.id)).playedMin).toBe(260);
    expect((await t.row(g.id)).steamPlaytimeMin).toBe(260);
  });

  it("two presses for the same game are one sync", async () => {
    const t = await setup();
    const g = await t.playing();
    const [a, b] = await Promise.all([t.synced(g.id), t.synced(g.id)]);
    expect(a).toEqual(b);
    expect(ownedReads(t.f)).toBe(1);
    expect(t.f.requests.filter((r) => r.includes("GetSchemaForGame"))).toHaveLength(1);
    expect((await t.run(g.id)).playedMin).toBe(160);
  });
});

describe("failures", () => {
  it("lets each part fail on its own", async () => {
    const t = await setup();
    const g = await t.playing();
    t.f.ownedStatus = 500;
    const a = await t.synced(g.id);
    expect(a.playtime).toMatchObject({ state: "failed", message: "Steam answered 500. Try again later." });
    expect(a.achievements).toMatchObject({ added: 2 });

    t.f.ownedStatus = undefined;
    t.f.achievementStatus = 500;
    const b = await t.synced(g.id);
    expect(b.playtime).toMatchObject({ state: "added", addedMin: 60 });
    expect(b.achievements).toBeNull();
    expect(b.achievementsMessage).toBe("Steam answered 500. Try again later.");
    expect(b.activityIds).toHaveLength(1);
  });

  it("never puts the API key in an answer", async () => {
    const t = await setup();
    const g = await t.playing();
    t.f.explode = true;
    const res = await t.sync(g.id);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text)).toMatchObject({ playtime: { state: "failed" }, achievements: null, achievementsMessage: "Couldn't sync achievements from Steam." });
  });

  it("answers 404, 409 and 503", async () => {
    const t = await setup();
    const g = await t.add({ title: "Zz unlinked" });
    expect((await t.sync(999999)).status).toBe(404);
    const unlinked = await t.sync(g.id);
    expect(unlinked.status).toBe(409);
    expect((await body(unlinked)).error.message).toBe("This game isn't linked to a Steam app yet, so there's nothing to sync.");

    const bare = await testApp();
    cleanup.push(bare.close);
    const res = await bare.api("/api/games/1/steam-sync", { method: "POST" });
    expect(res.status).toBe(503);
    expect((await body(res)).error.message).toBe("Steam achievement sync isn't set up. Add STEAM_API_KEY and STEAM_ID to the server's .env and restart.");

    const offline = await setup({}, { ENRICH: "off" });
    const off = await offline.sync(1);
    expect(off.status).toBe(503);
    expect((await body(off)).error.message).toBe("Steam achievement sync is off because ENRICH=off keeps the server from contacting Steam.");
  });
});

describe("details, art and links", () => {
  async function withDetails(t: Awaited<ReturnType<typeof setup>>, wait?: Promise<void>) {
    const seen: string[] = [];
    registerDetails(
      t.db,
      new DetailsFiller(t.db, {
        timeZone: "UTC",
        gaps: { "*": 0 },
        fetch: async (url) => {
          seen.push(url);
          await wait;
          return Response.json({ [new URL(url).searchParams.get("appids")!]: { success: true, data: { release_date: { date: "1 May, 2020" }, genres: [{ id: "1", description: "Action" }] } } });
        },
      }),
    );
    return seen;
  }

  it("fills empty details and leaves art and links as they are", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gt-steamsync-"));
    cleanup.push(() => rm(dir, { recursive: true, force: true }));
    const t = await setup({ 10: 160 }, { DATA_DIR: dir });
    const g = await t.playing();
    await t.db.update(games).set({ artStatus: "found", artKinds: ["header"], platform: "PC", backloggdUrl: "https://backloggd.com/games/zz/", hltbUrl: "https://howlongtobeat.com/game/1" }).where(eq(games.id, g.id));
    await mkdir(join(dir, "art", String(g.id)), { recursive: true });
    await writeFile(join(dir, "art", String(g.id), "header.jpg"), "x");
    await withDetails(t);
    const before = await t.row(g.id);

    const r = await t.synced(g.id);
    expect(r.details).toMatchObject({ state: "filled", filled: expect.arrayContaining(["releaseYear", "genre"]) });
    expect(r.activityIds).toHaveLength(3);
    const after = await t.row(g.id);
    expect(after).toMatchObject({ releaseYear: 2020, genre: "Action", artStatus: "found", artKinds: ["header"], backloggdUrl: before.backloggdUrl, hltbUrl: before.hltbUrl, platform: "PC" });
    expect(existsSync(join(dir, "art", String(g.id), "header.jpg"))).toBe(true);
    // Newest first is the order that undoes cleanly.
    for (const id of r.activityIds) expect((await t.undo(id)).status).toBe(200);
    expect((await t.row(g.id)).releaseYear).toBeNull();
  });

  it("does not wait long for a slow details lookup", async () => {
    const t = await setup();
    const g = await t.playing();
    const held = gate();
    await withDetails(t, held.wait);
    const r = await syncSteamGame({ db: t.db, playtime: t.playtime, achievements: t.achievements, detailsWaitMs: 50 }, g.id, "api");
    expect(r.details.state).toBe("working");
    held.open();
    await vi.waitFor(async () => expect((await t.row(g.id)).releaseYear).toBe(2020));
  });
});

describe("finishing a game", () => {
  /** Ask for a sync, finish the game before Steam has answered, then let Steam answer. */
  async function finishDuringSync(t: Awaited<ReturnType<typeof setup>>, gameId: number, json: object) {
    const held = gate();
    t.f.gate = held.wait;
    const pending = t.sync(gameId);
    await vi.waitFor(() => expect(ownedReads(t.f)).toBe(1));
    const done = await body(await t.complete(gameId, json));
    held.open();
    t.f.gate = undefined;
    return { done, sync: await body(await pending) };
  }
  const hours = async (t: Awaited<ReturnType<typeof setup>>, gameId: number) => (await t.db.select().from(completions).where(eq(completions.gameId, gameId)))[0]!.playedMin;

  it("puts a late sync's time on the run just finished, without asking to start again", async () => {
    const t = await setup({ 10: 130 });
    t.f.unlocked = { A1: "2026-12-12", A2: "2026-12-12" };
    const g = await t.playing(100, 100);
    const { done, sync } = await finishDuringSync(t, g.id, { played: 100 });
    expect(sync.playtime).toMatchObject({ state: "finished", addedMin: 30 });
    expect((await t.run(g.id)).playedMin).toBe(130);
    expect(await hours(t, g.id)).toBe(130);
    expect(await t.openSuggestions()).toHaveLength(0);

    // Taking the completion back keeps the time on the reopened run (the achievements of the same sync are separate).
    expect((await t.undo(done.activityId)).status).toBe(200);
    expect(await t.run(g.id)).toMatchObject({ active: true, playedMin: 130 });
    await t.playtime.run();
    expect((await t.run(g.id)).playedMin).toBe(130);
  });

  it("does the same when a full run was ahead of the one-game sync", async () => {
    const t = await setup({ 10: 130 });
    const g = await t.playing(100, 100);
    const held = gate();
    t.f.gate = held.wait;
    const full = t.playtime.run();
    await vi.waitFor(() => expect(ownedReads(t.f)).toBe(1));
    t.f.gate = undefined;
    const one = t.sync(g.id);
    await t.complete(g.id, { played: 100 });
    held.open();
    await full;
    expect((await body(await one)).playtime).toMatchObject({ state: "unchanged", addedMin: 0 });
    expect((await t.run(g.id)).playedMin).toBe(130);
    expect(await hours(t, g.id)).toBe(130);
    expect(await t.openSuggestions()).toHaveLength(0);
  });

  it("keeps hours you typed yourself", async () => {
    const t = await setup({ 10: 130 });
    const g = await t.playing(100, 100);
    await finishDuringSync(t, g.id, { played: 90 });
    expect((await t.run(g.id)).playedMin).toBe(130);
    expect(await hours(t, g.id)).toBe(90);
  });

  it("updates hours filled from Steam's total on a first run", async () => {
    const t = await setup({ 10: 130 });
    const g = await t.playing(0, 100);
    await finishDuringSync(t, g.id, { played: 100 });
    expect(await hours(t, g.id)).toBe(130);
  });

  it("asks nothing about a backlog game finished while syncing", async () => {
    const t = await setup({ 10: 400 });
    const g = await t.add({ title: "Zz backlog" }, { steamAppId: 10, steamPlaytimeMin: 100, owned: true });
    await finishDuringSync(t, g.id, {});
    expect((await t.row(g.id)).steamPlaytimeMin).toBe(400);
    expect(await t.openSuggestions()).toHaveLength(0);
  });

  it("answers Steam's open questions about the game, and brings 'Mark complete?' back on undo", async () => {
    const t = await setup({ 10: 400 });
    t.f.unlocked = { A1: "2026-12-12", A2: "2026-12-12" };
    const g = await t.add({ title: "Zz backlog" }, { steamAppId: 10, steamPlaytimeMin: 100, owned: true });
    await t.synced(g.id);
    const asked = await t.openSuggestions();
    expect(asked.map((s) => s.kind).sort()).toEqual(["mark_complete", "start_playing"]);

    const done = await body(await t.complete(g.id));
    expect(await t.openSuggestions()).toHaveLength(0);
    expect((await body(await t.api("/api/suggestions"))).items).toHaveLength(0);
    // The dashboard card accepts after finishing; that stays fine.
    const mine = asked.find((s) => s.kind === "mark_complete")!;
    expect((await t.api(`/api/suggestions/${mine.id}/accept`, { method: "POST" })).status).toBe(200);

    expect((await t.undo(done.activityId)).status).toBe(200);
    expect((await t.openSuggestions()).map((s) => s.kind)).toEqual(["mark_complete"]);
  });
});
