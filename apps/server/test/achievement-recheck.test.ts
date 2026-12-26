/** Reading achievements again: the 6-hourly re-reads of other automatic games, and the 10-minute check for played ones. */
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AchievementSync, registerSync } from "../src/achievements/steam-sync.ts";
import type { Db } from "../src/db/client.ts";
import { achievements, activity, games, playSessions } from "../src/db/schema.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { testApp } from "./app-helpers.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const KEY = "SECRETKEY123";

interface Owned {
  appid: number;
  minutes?: number;
  lastPlayed?: Date;
}
interface Fake {
  requests: string[];
  owned: Owned[];
  unlocked: Record<string, string>;
  /** Every request answers this. */
  status?: number;
  /** Achievement requests answer this; the library still reads. */
  listStatus?: number;
  /** App ids whose achievement list answers 400. */
  broken?: number[];
  /** Every request throws, with the address in the message. */
  down?: boolean;
}

function fakeSteam(f: Fake): FetchLike {
  return async (url) => {
    f.requests.push(url);
    const u = new URL(url);
    if (f.down) throw new Error(`could not reach ${url}`);
    if (f.status) return new Response("x", { status: f.status });
    if (u.pathname === "/IPlayerService/GetOwnedGames/v1/") {
      const rows = f.owned.map((o) => ({ appid: o.appid, name: `App ${o.appid}`, playtime_forever: o.minutes ?? 0, rtime_last_played: o.lastPlayed ? Math.floor(o.lastPlayed.getTime() / 1000) : 0 }));
      return Response.json({ response: { game_count: rows.length, games: rows } });
    }
    if (f.listStatus) return new Response("x", { status: f.listStatus });
    switch (u.pathname) {
      case "/ISteamUserStats/GetSchemaForGame/v2/":
        if (f.broken?.includes(Number(u.searchParams.get("appid")))) return new Response("x", { status: 400 });
        return Response.json({ game: { availableGameStats: { achievements: [{ name: "A1", displayName: "First" }, { name: "A2", displayName: "Second" }] } } });
      case "/ISteamUserStats/GetPlayerAchievements/v1/":
        return Response.json({ playerstats: { success: true, achievements: ["A1", "A2"].map((n) => ({ apiname: n, achieved: f.unlocked[n] ? 1 : 0, unlocktime: f.unlocked[n] ? Date.parse(`${f.unlocked[n]}T12:00:00Z`) / 1000 : 0 })) } });
      default:
        return Response.json({ achievementpercentages: { achievements: [] } });
    }
  };
}

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  vi.useRealTimers();
  await close?.();
  close = undefined;
});

async function setup(owned: Owned[] = []) {
  const t = await testApp();
  close = t.close;
  const f: Fake = { requests: [], owned, unlocked: {} };
  const clock = { now: new Date("2026-12-12T12:00:00Z") };
  const logs: string[] = [];
  const make = () =>
    new AchievementSync(t.db, { apiKey: KEY, steamId: "76561190000000001", timeZone: "Europe/London", fetch: fakeSteam(f), gaps: { "*": 0 } }, { now: () => clock.now, log: (m) => logs.push(m) });
  const sync = make();
  registerSync(t.db, sync);
  const ago = (ms: number) => new Date(clock.now.getTime() - ms);
  const later = (ms: number) => (clock.now = new Date(clock.now.getTime() + ms));
  /** A Steam-linked game. `read` is how long ago its achievements were read; leave it out for never. */
  const game = async (appId: number, o: { json?: object; read?: number; playedAt?: Date } = {}) => {
    const g = (await (await t.api("/api/games", { method: "POST", json: { title: `Game ${appId}`, ...o.json } })).json()) as { result: { id: number } };
    const id = g.result.id;
    await t.db
      .update(games)
      .set({ steamAppId: appId, achievementsSyncedAt: o.read === undefined ? null : ago(o.read), steamLastPlayedAt: o.playedAt ?? null })
      .where(eq(games.id, id));
    return id;
  };
  const row = async (id: number) => (await t.db.select().from(games).where(eq(games.id, id)))[0]!;
  /** Apps whose achievement list was asked for, in order. */
  const asked = () => f.requests.filter((r) => r.includes("GetSchemaForGame")).map((r) => Number(new URL(r).searchParams.get("appid")));
  const libraryReads = () => f.requests.filter((r) => r.includes("GetOwnedGames")).length;
  const forget = () => (f.requests.length = 0);
  return { ...t, f, sync, make, clock, ago, later, game, row, asked, libraryReads, forget, logs };
}

describe("the 6-hourly run and other automatic games", () => {
  it("reads one again when Steam says it was played after the last read, and counts its unlocks as earned", async () => {
    const t = await setup();
    const id = await t.game(1);
    t.f.unlocked = { A1: "2026-11-02" };
    expect(await t.sync.runPending()).toMatchObject({ games: 1, unlocked: 1, firstRead: true });
    const untouched = await t.game(2, { read: DAY, playedAt: t.ago(2 * DAY) });
    t.later(12 * HOUR);
    await t.db.update(games).set({ steamLastPlayedAt: t.ago(HOUR) }).where(eq(games.id, id));
    t.f.unlocked.A2 = "2026-12-12";
    t.forget();
    expect(await t.sync.run()).toMatchObject({ games: 1, unlocked: 1, firstRead: false });
    expect(t.asked()).toEqual([1]);
    expect((await t.row(untouched)).achievementsSyncedAt).toEqual(new Date("2026-12-11T12:00:00Z"));
  });

  it("reads one again after 30 days: at most 20 a run, the oldest first, after the tracked games", async () => {
    const t = await setup();
    await t.game(100, { json: { status: "playing" }, read: DAY });
    // Apps 1 to 25: the higher the number, the longer ago it was read.
    for (let i = 1; i <= 25; i++) await t.game(i, { read: 30 * DAY + i * HOUR });
    await t.game(50, { read: 29 * DAY });
    const out = await t.sync.run();
    expect(out.games).toBe(21);
    expect(t.asked()).toEqual([100, ...Array.from({ length: 20 }, (_, i) => 25 - i)]);
    t.forget();
    t.later(6 * HOUR + MIN);
    await t.sync.run();
    expect(t.asked()).toEqual([100, 5, 4, 3, 2, 1]);
  });

  it("never reads switched-off games, and treats a wishlist game like any other on automatic", async () => {
    const t = await setup();
    await t.game(1, { json: { trackAchievements: false }, read: 60 * DAY, playedAt: t.ago(DAY) });
    await t.game(2, { json: { trackAchievements: false, status: "playing" }, read: 60 * DAY });
    await t.game(3, { json: { owned: false }, read: 60 * DAY });
    const deleted = await t.game(4, { read: 60 * DAY, playedAt: t.ago(DAY) });
    await t.api(`/api/games/${deleted}`, { method: "DELETE" });
    await t.sync.run();
    await t.sync.run({ asked: true });
    expect(t.asked()).toEqual([3]);
  });

  it("the button reads the played ones too, but not those that are only old", async () => {
    const t = await setup();
    await t.game(1, { read: DAY, playedAt: t.ago(HOUR) });
    await t.game(2, { read: 60 * DAY });
    await t.game(3, { read: HOUR, playedAt: t.ago(MIN) }); // played since, so how recent the read was doesn't matter
    const res = await t.api("/api/achievements/sync", { method: "POST" });
    expect(await res.json()).toMatchObject({ games: 2, stoppedBecause: null });
    expect(t.asked()).toEqual([1, 3]);
    // The count in the sync line is still the tracked games only.
    expect(await t.sync.status()).toMatchObject({ tracked: 0 });
  });
});

describe("the light check for played games", () => {
  it("reads a played game within one check and leaves play time and sessions alone", async () => {
    const t = await setup();
    const id = await t.game(1, { read: DAY });
    const idle = await t.game(2, { read: DAY });
    t.f.owned = [
      { appid: 1, minutes: 90, lastPlayed: t.ago(10 * MIN) },
      { appid: 2, minutes: 500, lastPlayed: t.ago(3 * DAY) },
    ];
    t.f.unlocked = { A1: "2026-12-12" };
    const before = await t.row(id);
    const out = await t.sync.checkPlayed();
    expect(out).toMatchObject({ games: 1, added: 2, unlocked: 1, firstRead: false });
    expect(t.libraryReads()).toBe(1);
    expect(t.asked()).toEqual([1]);
    expect(t.f.requests).toHaveLength(4); // one library read and the three calls for one game
    // On the game's own row only the time of the achievement read moves.
    expect({ ...(await t.row(id)), achievementsSyncedAt: null, updatedAt: null }).toEqual({ ...before, achievementsSyncedAt: null, updatedAt: null });
    expect((await t.row(idle)).achievementsSyncedAt).toEqual(new Date("2026-12-11T12:00:00Z"));
    expect(await t.db.select().from(playSessions)).toEqual([]);
    expect((await t.db.select().from(activity)).map((a) => a.action).filter((a) => a.startsWith("steam."))).toEqual(["steam.achievements"]);
    expect((await t.sync.status()).lastRun).toMatchObject({ games: 1, unlocked: 1 });

    // Nothing changed since: one library read, no achievement calls.
    t.forget();
    t.later(10 * MIN);
    expect(await t.sync.checkPlayed()).toBeNull();
    expect(t.libraryReads()).toBe(1);
    expect(t.f.requests).toHaveLength(1);
  });

  it("reads a game whose total went up since the previous check; after a restart the first check only notes the totals", async () => {
    const t = await setup();
    await t.game(1, { read: HOUR });
    t.f.owned = [{ appid: 1, minutes: 100 }];
    expect(await t.sync.checkPlayed()).toBeNull();
    t.f.owned = [{ appid: 1, minutes: 130 }];
    t.later(10 * MIN);
    expect(await t.sync.checkPlayed()).toMatchObject({ games: 1 });

    const restarted = t.make();
    t.f.owned = [{ appid: 1, minutes: 160 }];
    t.forget();
    expect(await restarted.checkPlayed()).toBeNull();
    expect(t.asked()).toEqual([]);
    // Played after the last read needs no baseline.
    t.later(HOUR);
    t.f.owned = [{ appid: 1, minutes: 160, lastPlayed: t.ago(MIN) }];
    expect(await restarted.checkPlayed()).toMatchObject({ games: 1 });
  });

  it("never reads switched-off or never-read games, and writes nothing when there is nothing to read", async () => {
    const t = await setup();
    await t.game(1, { json: { trackAchievements: false }, read: DAY });
    await t.game(2); // never read: runPending's job
    await t.game(3, { read: DAY });
    t.f.owned = [1, 2, 3].map((appid) => ({ appid, minutes: 10, lastPlayed: appid === 3 ? t.ago(2 * DAY) : t.ago(MIN) }));
    const writes = [vi.spyOn(t.db, "insert"), vi.spyOn(t.db, "update"), vi.spyOn(t.db, "delete"), vi.spyOn(t.db, "transaction")];
    const before = await t.sync.status();
    expect(await t.sync.checkPlayed()).toBeNull();
    t.f.owned = [1, 2].map((appid) => ({ appid, minutes: 99 }));
    t.later(10 * MIN);
    expect(await t.sync.checkPlayed()).toBeNull();
    for (const w of writes) expect(w).not.toHaveBeenCalled();
    expect(t.asked()).toEqual([]);
    expect(await t.sync.status()).toEqual(before);
  });

  it("reads a game once when Steam's clock is ahead of the server's", async () => {
    const t = await setup();
    await t.game(1, { read: DAY });
    t.f.owned = [{ appid: 1, minutes: 5, lastPlayed: new Date(t.clock.now.getTime() + DAY) }];
    expect(await t.sync.checkPlayed()).toMatchObject({ games: 1 });
    t.later(10 * MIN);
    expect(await t.sync.checkPlayed()).toBeNull();
  });

  it("backs off 15 minutes when Steam is busy, without forgetting what was played", async () => {
    const t = await setup();
    await t.game(1, { read: DAY });
    t.f.owned = [{ appid: 1, minutes: 100 }];
    await t.sync.checkPlayed();
    t.f.owned = [{ appid: 1, minutes: 120 }];

    // Busy on the library read.
    t.f.status = 429;
    t.later(10 * MIN);
    t.forget();
    expect(await t.sync.checkPlayed()).toBeNull();
    expect(t.logs.at(-1)).toMatch(/busy/i);
    t.later(10 * MIN);
    expect(await t.sync.checkPlayed()).toBeNull();
    expect(t.f.requests).toHaveLength(1);

    // Busy on the achievement read: nothing was read, so "Last run" stays.
    t.f.status = undefined;
    t.f.listStatus = 429;
    t.later(10 * MIN);
    const lastRunAt = (await t.sync.status()).lastRunAt;
    expect((await t.sync.checkPlayed())!.stoppedBecause).toMatch(/busy/);
    expect(await t.sync.status()).toMatchObject({ lastRun: null, lastRunAt });

    // Still remembered after the pause.
    t.f.listStatus = undefined;
    t.later(16 * MIN);
    expect(await t.sync.checkPlayed()).toMatchObject({ games: 1, stoppedBecause: null });
  });

  it("leaves a game whose read failed alone for 6 hours", async () => {
    const t = await setup();
    await t.game(1, { read: DAY });
    t.f.owned = [{ appid: 1, minutes: 5, lastPlayed: t.ago(MIN) }];
    t.f.broken = [1];
    // Its own refusal: the game is skipped and logged, and nothing stops.
    expect(await t.sync.checkPlayed()).toMatchObject({ games: 0, skipped: 1, stoppedBecause: null });
    expect(t.logs.at(-1)).toBe("Achievement sync failed for Game 1: Steam answered 400. Try again later.");
    t.forget();
    for (let i = 0; i < 6; i++) {
      t.later(30 * MIN);
      expect(await t.sync.checkPlayed()).toBeNull();
    }
    expect(t.asked()).toEqual([]);
    t.f.broken = [];
    t.later(3 * HOUR + MIN);
    expect(await t.sync.checkPlayed()).toMatchObject({ games: 1 });
  });

  it("skips a game Steam refuses and reads the rest, but stops after three in a row", async () => {
    const t = await setup();
    for (let i = 1; i <= 6; i++) await t.game(i, { json: { status: "playing" }, read: (10 - i) * DAY });

    // Refusals with good reads between them never add up.
    t.f.broken = [1, 2, 4, 5];
    expect(await t.sync.run()).toMatchObject({ games: 2, skipped: 4, stoppedBecause: null });
    expect(t.asked()).toEqual([1, 2, 3, 4, 5, 6]);

    // Three in a row stop the run. The refused ones went to the back, so the two good ones were read first.
    t.forget();
    t.later(7 * HOUR);
    expect(await t.sync.run()).toMatchObject({ games: 2, skipped: 2, stoppedBecause: "Steam answered 400. Try again later." });
    expect(t.asked()).toEqual([3, 6, 1, 2, 4]);
  });

  it("a refused game that was never read is left alone for 6 hours, not asked about every minute", async () => {
    const t = await setup();
    await t.game(1);
    await t.game(2);
    t.f.broken = [1];
    expect(await t.sync.runPending()).toMatchObject({ games: 1, skipped: 1, stoppedBecause: null });
    t.forget();
    t.later(MIN);
    expect(await t.sync.runPending()).toBeNull();
    expect(t.asked()).toEqual([]);
    t.f.broken = [];
    t.later(6 * HOUR);
    expect(await t.sync.runPending()).toMatchObject({ games: 1, skipped: 0 });
    expect(t.asked()).toEqual([1]);
  });

  it("a rejected key still stops the run at once", async () => {
    const t = await setup();
    await t.game(1, { json: { status: "playing" }, read: DAY });
    await t.game(2, { json: { status: "playing" }, read: DAY });
    t.f.listStatus = 403;
    expect((await t.sync.run()).stoppedBecause).toMatch(/rejected the API key/);
    expect(t.asked()).toEqual([1]);
  });

  it("never throws or logs the API key", async () => {
    const t = await setup();
    await t.game(1, { read: DAY });
    t.f.down = true;
    await expect(t.sync.checkPlayed()).resolves.toBeNull();
    expect(t.logs).toHaveLength(1);
    expect(t.logs[0]).toContain("***");
    expect(t.logs.join(" ")).not.toContain(KEY);
  });

  it("runs about 3 minutes after start, then every 10 minutes, until stopped", async () => {
    vi.useFakeTimers();
    const sync = new AchievementSync({} as Db, { apiKey: KEY, steamId: "76561190000000001", timeZone: "Europe/London" });
    vi.spyOn(sync, "run").mockResolvedValue(undefined as never);
    vi.spyOn(sync, "runPending").mockResolvedValue(null);
    const check = vi.spyOn(sync, "checkPlayed").mockResolvedValue(null);
    sync.start();
    await vi.advanceTimersByTimeAsync(3 * MIN - 1);
    expect(check).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20 * MIN);
    expect(check).toHaveBeenCalledTimes(3);
    sync.stop();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(check).toHaveBeenCalledTimes(3);
  });
});

it("the achievements table is what a re-read fills", async () => {
  const t = await setup();
  const id = await t.game(1, { read: 60 * DAY });
  await t.sync.run();
  expect((await t.db.select().from(achievements).where(eq(achievements.gameId, id))).map((a) => a.name)).toEqual(["First", "Second"]);
});
