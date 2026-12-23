import { afterEach, describe, expect, it } from "vitest";
import { AchievementSync, registerSync } from "../src/achievements/steam-sync.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { testApp } from "./app-helpers.ts";

const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any
const ts = (iso: string) => Math.floor(Date.parse(`${iso}T12:00:00Z`) / 1000);

interface Fake {
  requests: string[];
  unlocked: Record<string, string>;
  status?: number;
  noSchema?: boolean;
  /** The player's stats answer: 'none' = never launched (no stats), 'private' = hidden profile. */
  stats?: "none" | "private";
}
function fakeSteam(f: Fake): FetchLike {
  return async (url) => {
    f.requests.push(url);
    const u = new URL(url);
    if (f.status) return new Response("x", { status: f.status });
    switch (u.pathname) {
      case "/ISteamUserStats/GetSchemaForGame/v2/":
        return Response.json({ game: f.noSchema ? {} : { availableGameStats: { achievements: [
          { name: "A1", displayName: "Escaped Tartarus", description: "Beat the first boss." },
          { name: "A2", displayName: "Night Owl" },
          { name: "A3", displayName: "Locked One" },
        ] } } });
      case "/ISteamUserStats/GetPlayerAchievements/v1/":
        if (f.stats === "none") return Response.json({ playerstats: { error: "Requested app has no stats", success: false } }, { status: 400 });
        if (f.stats === "private") return Response.json({ playerstats: { error: "Profile is not public", success: false } });
        return Response.json({ playerstats: { success: true, achievements: ["A1", "A2", "A3"].map((n) => ({ apiname: n, achieved: f.unlocked[n] ? 1 : 0, unlocktime: f.unlocked[n] ? ts(f.unlocked[n]!) : 0 })) } });
      case "/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/":
        return Response.json({ achievementpercentages: { achievements: [{ name: "A1", percent: "61.234" }, { name: "A3", percent: 3.2 }] } });
      default:
        return new Response("?", { status: 404 });
    }
  };
}

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
});

async function setup(f: Fake) {
  const t = await testApp();
  close = t.close;
  const sync = new AchievementSync(t.db, { apiKey: "KEY", steamId: "76561190000000001", timeZone: "Europe/London", fetch: fakeSteam(f), gaps: { "*": 0 } });
  registerSync(t.db, sync);
  const game = async (json: object) => (await body(await t.api("/api/games", { method: "POST", json }))).result;
  const list = async (gameId: number) => (await body(await t.api(`/api/achievements?gameId=${gameId}`))) as { id: number; name: string; status: string; unlockedOn: string | null; steamApiName: string | null; rarityPct: number | null }[];
  return { ...t, sync, game, list };
}

describe("Steam achievement sync", () => {
  it("first sync adds the full list, locked ones included; a re-sync updates unlocks without duplicates", async () => {
    const f: Fake = { requests: [], unlocked: { A1: "2026-11-02" } };
    const t = await setup(f);
    const g = await t.game({ title: "Hades II", status: "playing" });
    const { db } = t;
    const { games } = await import("../src/db/schema.ts");
    const { eq } = await import("drizzle-orm");
    await db.update(games).set({ steamAppId: 1145350 }).where(eq(games.id, g.id));

    const r1 = await body(await t.api(`/api/games/${g.id}/achievements/sync`, { method: "POST" }));
    expect(r1.result).toMatchObject({ added: 3, unlocked: 1, total: 3, unlockedTotal: 1, skipped: null });
    expect(r1.activityId).toBeGreaterThan(0);
    let rows = await t.list(g.id);
    expect(rows.map((r) => [r.name, r.status, r.unlockedOn, r.steamApiName, r.rarityPct])).toEqual([
      ["Escaped Tartarus", "Unlocked", "2026-11-02", "A1", 61.2],
      ["Night Owl", "Locked", null, "A2", null],
      ["Locked One", "Locked", null, "A3", 3.2],
    ]);

    f.unlocked.A2 = "2026-12-01";
    const r2 = await body(await t.api(`/api/games/${g.id}/achievements/sync`, { method: "POST" }));
    expect(r2.result).toMatchObject({ added: 0, unlocked: 1, total: 3, unlockedTotal: 2 });
    rows = await t.list(g.id);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toMatchObject({ status: "Unlocked", unlockedOn: "2026-12-01" });

    const r3 = await body(await t.api(`/api/games/${g.id}/achievements/sync`, { method: "POST" }));
    expect(r3.activityId).toBeNull();

    // undo the second sync only
    expect((await t.api(`/api/activity/${r2.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect((await t.list(g.id))[1]).toMatchObject({ status: "Locked", unlockedOn: null });
    // undo the first: the list is removed again
    expect((await t.api(`/api/activity/${r1.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect(await t.list(g.id)).toHaveLength(0);
  });

  it("adopts older hand-entered rows by name and never locks a manually unlocked one", async () => {
    const f: Fake = { requests: [], unlocked: {} };
    const t = await setup(f);
    const g = await t.game({ title: "Hades II", status: "completed" });
    const { games } = await import("../src/db/schema.ts");
    const { eq } = await import("drizzle-orm");
    await t.db.update(games).set({ steamAppId: 1145350 }).where(eq(games.id, g.id));
    await t.api("/api/achievements", { method: "POST", json: { gameId: g.id, name: "night owl", status: "Unlocked", unlockedOn: "2026-10-10" } });
    await t.api("/api/achievements", { method: "POST", json: { gameId: g.id, name: "My own goal", status: "Locked" } });

    await t.api(`/api/games/${g.id}/achievements/sync`, { method: "POST" });
    const rows = await t.list(g.id);
    expect(rows).toHaveLength(4); // 3 from Steam (one adopted, not duplicated) plus one of mine
    const owl = rows.find((r) => r.name === "night owl")!;
    expect(owl).toMatchObject({ status: "Unlocked", unlockedOn: "2026-10-10", steamApiName: "A2" });
    expect(rows.find((r) => r.name === "My own goal")!.steamApiName).toBeNull();
  });

  it("run() syncs tracked games only: automatic = playing/completed, switch on = always, switch off = never; skips recent syncs", async () => {
    const f: Fake = { requests: [], unlocked: {} };
    const t = await setup(f);
    const { games } = await import("../src/db/schema.ts");
    const { eq } = await import("drizzle-orm");
    const mk = async (title: string, json: object, appId: number | null) => {
      const g = await t.game({ title, ...json });
      if (appId) await t.db.update(games).set({ steamAppId: appId }).where(eq(games.id, g.id));
      return g;
    };
    const playing = await mk("P", { status: "playing" }, 1);
    const backlog = await mk("B", {}, 2);
    const forced = await mk("F", { trackAchievements: true }, 3);
    const never = await mk("N", { status: "completed", trackAchievements: false }, 4);
    const noApp = await mk("X", { status: "completed" }, null);

    expect((await t.sync.status()).tracked).toBe(2);
    const run = await t.sync.run();
    expect(run).toMatchObject({ games: 2, added: 6, stoppedBecause: null });
    expect(await t.list(playing.id)).toHaveLength(3);
    expect(await t.list(forced.id)).toHaveLength(3);
    for (const g of [backlog, never, noApp]) expect(await t.list(g.id)).toHaveLength(0);

    const before = f.requests.length;
    expect((await t.sync.run()).games).toBe(0); // synced within the last 6 hours
    expect(f.requests.length).toBe(before);
    const st = await body(await t.api("/api/achievements/sync/status"));
    expect(st).toMatchObject({ configured: true, enabled: true, tracked: 2 });
    expect(st.lastRunAt).toBeTruthy();
  });

  it("POST /api/achievements/sync always reads games being played, and others at most every 6 hours", async () => {
    const f: Fake = { requests: [], unlocked: {} };
    const t = await setup(f);
    const { games } = await import("../src/db/schema.ts");
    const { eq } = await import("drizzle-orm");
    const g = await t.game({ title: "P", status: "playing" });
    await t.db.update(games).set({ steamAppId: 1 }).where(eq(games.id, g.id));
    const r1 = await t.api("/api/achievements/sync", { method: "POST" });
    expect(r1.status).toBe(200);
    expect(await body(r1)).toMatchObject({ games: 1, added: 3, stoppedBecause: null });
    f.unlocked.A1 = "2026-11-02";
    expect((await t.sync.run()).games).toBe(0); // the scheduler still waits
    expect(await body(await t.api("/api/achievements/sync", { method: "POST" }))).toMatchObject({ games: 1, unlocked: 1 });
    await t.db.update(games).set({ status: "completed" }).where(eq(games.id, g.id));
    expect(await body(await t.api("/api/achievements/sync", { method: "POST" }))).toMatchObject({ games: 0 });
  });

  it("stops the run when Steam is busy and answers clearly when it can't sync", async () => {
    const f: Fake = { requests: [], unlocked: {}, status: 429 };
    const t = await setup(f);
    const { games } = await import("../src/db/schema.ts");
    const { eq } = await import("drizzle-orm");
    const a = await t.game({ title: "A", status: "playing" });
    const b = await t.game({ title: "B", status: "playing" });
    for (const g of [a, b]) await t.db.update(games).set({ steamAppId: 10 + g.id }).where(eq(games.id, g.id));
    const run = await t.sync.run();
    expect(run.games).toBe(0);
    expect(run.stoppedBecause).toMatch(/busy/);
    expect(f.requests).toHaveLength(1); // stopped at the first failure
    expect((await t.api(`/api/games/${a.id}/achievements/sync`, { method: "POST" })).status).toBe(503);
    const none = await t.game({ title: "No app" });
    expect((await t.api(`/api/games/${none.id}/achievements/sync`, { method: "POST" })).status).toBe(409);
  });

  it("a game never launched (Steam has no stats yet) still gets its full list, all locked; a private profile stores nothing", async () => {
    const f: Fake = { requests: [], unlocked: {}, stats: "none" };
    const t = await setup(f);
    const { games } = await import("../src/db/schema.ts");
    const { eq } = await import("drizzle-orm");
    const g = await t.game({ title: "Unplayed" });
    await t.db.update(games).set({ steamAppId: 5 }).where(eq(games.id, g.id));
    const r = await body(await t.api(`/api/games/${g.id}/achievements/sync`, { method: "POST" }));
    expect(r.result).toMatchObject({ added: 3, unlocked: 0, total: 3, skipped: null });
    expect((await t.list(g.id)).map((x) => x.status)).toEqual(["Locked", "Locked", "Locked"]);
    f.stats = undefined;
    f.unlocked.A3 = "2026-12-10";
    await t.api(`/api/games/${g.id}/achievements/sync`, { method: "POST" });
    const rows = await t.list(g.id);
    expect(rows).toHaveLength(3);
    expect(rows[2]).toMatchObject({ status: "Unlocked", unlockedOn: "2026-12-10" });

    const h = await t.game({ title: "Hidden" });
    await t.db.update(games).set({ steamAppId: 6 }).where(eq(games.id, h.id));
    f.stats = "private";
    const hr = await body(await t.api(`/api/games/${h.id}/achievements/sync`, { method: "POST" }));
    expect(hr.result.skipped).toBeTruthy();
    expect(await t.list(h.id)).toHaveLength(0);
  });

  it("counts the rare ones among the newly unlocked, and marks a run that only read old history", async () => {
    const f: Fake = { requests: [], unlocked: { A3: "2026-11-02" } }; // A3 is at 3.2%, A1 at 61.2%
    const t = await setup(f);
    const { games } = await import("../src/db/schema.ts");
    const { eq } = await import("drizzle-orm");
    const g = await t.game({ title: "Hades II", status: "playing" });
    await t.db.update(games).set({ steamAppId: 1145350 }).where(eq(games.id, g.id));
    const due = () => t.db.update(games).set({ achievementsSyncedAt: new Date("2026-01-01") }).where(eq(games.id, g.id));
    const lastRun = async () => (await body(await t.api("/api/achievements/sync/status"))).lastRun;

    // The game's first read: what was already unlocked is history.
    expect(await t.sync.run()).toMatchObject({ unlocked: 1, unlockedRare: 1, firstRead: true });
    expect(await lastRun()).toMatchObject({ unlockedRare: 1, firstRead: true });

    f.unlocked.A1 = "2026-12-01";
    await due();
    await t.sync.run();
    expect(await lastRun()).toMatchObject({ unlocked: 1, unlockedRare: 0, firstRead: false });

    // Nothing new is not "history" either.
    await due();
    expect(await t.sync.run()).toMatchObject({ unlocked: 0, unlockedRare: 0, firstRead: false });

    // One game synced by hand reports its rare ones too.
    f.unlocked.A2 = "2026-12-02";
    const one = await body(await t.api(`/api/games/${g.id}/achievements/sync`, { method: "POST" }));
    expect(one.result).toMatchObject({ unlocked: 1, unlockedRare: 0 });
  });

  it("runPending() pulls the full list for new Steam-linked games of any status, once, and leaves switched-off ones alone", async () => {
    const f: Fake = { requests: [], unlocked: { A1: "2026-11-02" } };
    const t = await setup(f);
    const { games } = await import("../src/db/schema.ts");
    const { eq } = await import("drizzle-orm");
    const mk = async (title: string, json: object, appId: number | null) => {
      const g = await t.game({ title, ...json });
      if (appId) await t.db.update(games).set({ steamAppId: appId }).where(eq(games.id, g.id));
      return g;
    };
    const backlog = await mk("B", {}, 2);
    const off = await mk("Off", { trackAchievements: false }, 3);
    const noApp = await mk("X", {}, null);
    const out = await t.sync.runPending();
    expect(out).toMatchObject({ games: 1, added: 3, unlocked: 1, unlockedRare: 0, firstRead: true });
    const rows = await t.list(backlog.id);
    expect(rows.map((r) => r.status)).toEqual(["Unlocked", "Locked", "Locked"]);
    for (const g of [off, noApp]) expect(await t.list(g.id)).toHaveLength(0);
    // nothing pending now: no more Steam calls, no duplicates
    const before = f.requests.length;
    expect(await t.sync.runPending()).toBeNull();
    expect(f.requests.length).toBe(before);
    expect(await t.list(backlog.id)).toHaveLength(3);
  });

  it("answers 503 when Steam isn't configured", async () => {
    const t = await testApp();
    close = t.close;
    const g = (await body(await t.api("/api/games", { method: "POST", json: { title: "Z" } }))).result;
    const r = await t.api(`/api/games/${g.id}/achievements/sync`, { method: "POST" });
    expect(r.status).toBe(503);
    expect((await body(r)).error.message).toMatch(/STEAM_API_KEY/);
    expect(await body(await t.api("/api/achievements/sync/status"))).toMatchObject({ configured: false, tracked: 0 });
  });
});
