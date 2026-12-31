/** One game's trouble (refused, garbled, unwritable) must never stop the others from being read; Steam's or the key's must. */
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AchievementSync, registerSync } from "../src/achievements/steam-sync.ts";
import { achievements, games } from "../src/db/schema.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { SteamImporter } from "../src/import/steam.ts";
import { testApp } from "./app-helpers.ts";

const MIN = 60_000;
const KEY = "SECRETKEY123";
const BAD_KEY = "Steam rejected the API key. Check STEAM_API_KEY in the server's .env.";

interface Fake {
  requests: string[];
  /** Every call that takes the key answers 403. */
  badKey?: boolean;
  /** The Steam library. */
  owned?: number[];
  /** Apps whose achievement list (the schema) answers this status. */
  refused: Record<number, number>;
  /** Apps whose player stats are private: 403 with Steam's own words. */
  private?: number[];
  /** Apps whose schema isn't JSON. */
  garbled?: number[];
  /** Apps whose list can't be written: Postgres takes no NUL in text. */
  unwritable?: number[];
  /** Every call answers 404, the key check too. */
  gone?: boolean;
  /** Every call throws. */
  down?: boolean;
}

function fakeSteam(f: Fake): FetchLike {
  return async (url) => {
    f.requests.push(url);
    const u = new URL(url);
    const app = Number(u.searchParams.get("appid"));
    if (f.down) throw new Error(`could not reach ${url}`);
    if (f.gone) return new Response("x", { status: 404 });
    if (f.badKey) return new Response("Access is denied.", { status: 403 });
    switch (u.pathname) {
      case "/IPlayerService/GetOwnedGames/v1/":
        return Response.json({ response: { games: (f.owned ?? []).map((appid) => ({ appid, name: `Game ${appid}`, playtime_forever: 60 })) } });
      case "/ISteamUser/ResolveVanityURL/v1/":
        return Response.json({ response: { success: 42 } });
      case "/ISteamUserStats/GetSchemaForGame/v2/":
        if (f.refused[app]) return new Response("Forbidden", { status: f.refused[app] });
        if (f.garbled?.includes(app)) return new Response("<html>");
        return Response.json({ game: { availableGameStats: { achievements: [{ name: "A1", displayName: f.unwritable?.includes(app) ? "Bad \u0000 name" : "First" }] } } });
      case "/ISteamUserStats/GetPlayerAchievements/v1/":
        if (f.private?.includes(app)) return Response.json({ playerstats: { error: "Profile is not public", success: false } }, { status: 403 });
        return Response.json({ playerstats: { success: true, achievements: [{ apiname: "A1", achieved: 0, unlocktime: 0 }] } });
      default:
        return Response.json({ achievementpercentages: { achievements: [] } });
    }
  };
}

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

/** `count` backlog games never read, on Steam apps 1 to `count`. */
async function setup(count: number, fake: Partial<Fake> = {}) {
  const t = await testApp();
  close = t.close;
  const f: Fake = { requests: [], refused: {}, ...fake };
  const clock = { now: new Date("2026-12-12T12:00:00Z") };
  const make = () =>
    new AchievementSync(t.db, { apiKey: KEY, steamId: "76561190000000001", timeZone: "Europe/London", fetch: fakeSteam(f), gaps: { "*": 0 } }, { now: () => clock.now });
  const sync = make();
  registerSync(t.db, sync);
  const ids: number[] = [];
  for (let app = 1; app <= count; app++) {
    const g = (await (await t.api("/api/games", { method: "POST", json: { title: `Game ${app}` } })).json()) as { result: { id: number } };
    await t.db.update(games).set({ steamAppId: app }).where(eq(games.id, g.result.id));
    ids.push(g.result.id);
  }
  const later = (ms: number) => (clock.now = new Date(clock.now.getTime() + ms));
  /** The apps that have been read, lowest first. */
  const read = async () => (await t.db.select().from(games)).filter((g) => g.achievementsSyncedAt).map((g) => g.steamAppId!).sort((a, b) => a - b);
  const asked = () => f.requests.filter((r) => r.includes("GetSchemaForGame")).map((r) => Number(new URL(r).searchParams.get("appid")));
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return { ...t, f, sync, make, later, read, asked, range, ids };
}

describe("a 403 about one game", () => {
  it("skips that game and reads the rest", async () => {
    const t = await setup(3, { refused: { 1: 403 } });
    expect(await t.sync.runPending()).toMatchObject({ games: 2, skipped: 1, stoppedBecause: null });
    expect(await t.read()).toEqual([2, 3]);
  });

  it("covers private player stats: the game isn't marked read", async () => {
    const t = await setup(2, { private: [1] });
    expect(await t.sync.runPending()).toMatchObject({ games: 1, skipped: 1, stoppedBecause: null });
    expect(await t.read()).toEqual([2]);
    expect(await t.db.select().from(achievements).where(eq(achievements.gameId, t.ids[0]!))).toEqual([]);
  });

  it("says so on the one-game sync, without blaming the key", async () => {
    const t = await setup(1, { refused: { 1: 403 } });
    const res = await t.api(`/api/games/${t.ids[0]}/achievements/sync`, { method: "POST" });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe("Steam wouldn't share this game's achievements (it answered 403). It may not be released or owned, or its stats are private.");
  });
});

describe("the import preview", () => {
  it("skips a game Steam won't answer about instead of failing", async () => {
    const t = await setup(2, { owned: [1, 2], private: [1] });
    const job = await new SteamImporter(t.db, { apiKey: KEY, steamId: "76561190000000001", timeZone: "Europe/London", fetch: fakeSteam(t.f), gaps: { "*": 0 } }).previewNow();
    expect(job.error).toBeNull();
    expect(job.result!.skipped).toEqual([{ title: "Game 1", reason: "Steam wouldn't share them for this game" }]);
  });
});

describe("a rejected key", () => {
  it("stops the run with the same message after one call to make sure, and pauses", async () => {
    const t = await setup(3, { badKey: true });
    expect(await t.sync.runPending()).toMatchObject({ games: 0, stoppedBecause: BAD_KEY });
    expect(t.f.requests.map((r) => new URL(r).pathname.split("/")[2])).toEqual(["GetSchemaForGame", "ResolveVanityURL"]);
    t.later(MIN);
    expect(await t.sync.runPending()).toBeNull();
    expect(t.f.requests).toHaveLength(2);
  });
});

describe("several refused games", () => {
  it("don't stop the run, and don't starve the others, before or after a restart", async () => {
    // 40 waiting, the first 25 refused: more than one batch of them, with 403, 400 and 404 mixed.
    const refused = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [i + 1, [403, 400, 404][i % 3]!]));
    const t = await setup(40, { refused });
    expect(await t.sync.runPending()).toMatchObject({ games: 0, skipped: 20, stoppedBecause: null });
    t.later(MIN);
    expect(await t.sync.runPending()).toMatchObject({ games: 15, skipped: 5, stoppedBecause: null });
    expect(await t.read()).toEqual(t.range(26, 40));

    // A restart forgets who was refused. They are first in line again and still nobody waits for them.
    await t.db.update(games).set({ achievementsSyncedAt: null });
    const restarted = t.make();
    await restarted.runPending();
    await restarted.runPending();
    expect(await t.read()).toEqual(t.range(26, 40));
    // Each refused one is then left alone.
    t.f.requests.length = 0;
    t.later(MIN);
    expect(await restarted.runPending()).toBeNull();
    expect(t.f.requests).toEqual([]);
  });
});

describe("a real outage", () => {
  it("stops after three games when Steam refuses the check as well", async () => {
    const t = await setup(8, { gone: true });
    expect(await t.sync.runPending()).toMatchObject({ games: 0, stoppedBecause: "Steam answered 404. Try again later." });
    expect(t.asked()).toEqual([1, 2, 3]);
    expect(t.f.requests).toHaveLength(4);
  });

  it("stops after three games when Steam can't be reached", async () => {
    const t = await setup(8, { down: true });
    const out = await t.sync.runPending();
    expect(out).toMatchObject({ games: 0, stoppedBecause: "Steam isn't answering; the rest will sync on the next run." });
    expect(t.asked()).toEqual([1, 2, 3]);
    t.later(MIN);
    expect(await t.sync.runPending()).toBeNull();
  });
});

describe("any other failure of one game", () => {
  it("a garbled answer or a failed write holds only that game back", async () => {
    // A batch's worth of them in front of a good one.
    const t = await setup(22, { garbled: Array.from({ length: 20 }, (_, i) => i + 1), unwritable: [21] });
    expect(await t.sync.runPending()).toMatchObject({ games: 0, stoppedBecause: null });
    t.later(MIN);
    expect(await t.sync.runPending()).toMatchObject({ games: 1, stoppedBecause: null });
    expect(await t.read()).toEqual([22]);
    // Not asked about again every minute, but again later.
    t.f.requests.length = 0;
    t.later(MIN);
    expect(await t.sync.runPending()).toBeNull();
    expect(t.f.requests).toEqual([]);
    t.f.garbled = [];
    t.later(20 * MIN);
    await t.sync.runPending();
    expect(await t.read()).toEqual([...t.range(1, 20), 22]);
  });
});

describe("Sync all", () => {
  const press = async (t: Awaited<ReturnType<typeof setup>>) => (await t.api("/api/achievements/sync", { method: "POST" })).json();

  it("includes backlog games never read, without making the request wait for them", async () => {
    const t = await setup(4);
    await t.db.update(games).set({ trackAchievements: false }).where(eq(games.id, t.ids[3]!));
    expect(await press(t)).toMatchObject({ games: 0, queued: 3, stoppedBecause: null });
    await vi.waitFor(async () => expect(await t.read()).toEqual([1, 2, 3]));
    expect(t.asked()).toEqual([1, 2, 3]);
  });

  it("asks again about the ones that failed lately", async () => {
    const t = await setup(3, { private: [1, 2] });
    await t.sync.runPending();
    t.f.private = [];
    t.later(MIN);
    expect(await press(t)).toMatchObject({ queued: 2 });
    await vi.waitFor(async () => expect(await t.read()).toEqual([1, 2, 3]));
  });
});

it("two asks for the first read at once don't pause it", async () => {
  const t = await setup(21);
  await Promise.all([t.sync.runPending(), t.sync.runPending()]);
  await t.sync.runPending();
  expect(await t.read()).toEqual(t.range(1, 21));
});
