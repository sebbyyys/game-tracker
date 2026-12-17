import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { AchievementSync, registerSync } from "../src/achievements/steam-sync.ts";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import { games } from "../src/db/schema.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";

const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function setup() {
  const t = await testApp();
  close = t.close;
  const game = async (json: object) => (await body(await t.api("/api/games", { method: "POST", json }))).result;
  const ach = async (gameId: number, name: string, extra: object = {}) =>
    (await body(await t.api("/api/achievements", { method: "POST", json: { gameId, name, ...extra } }))).result;
  const patch = (id: number, json: object) => t.api(`/api/achievements/${id}`, { method: "PATCH", json });
  const list = async (gameId: number) => body<{ id: number; name: string; status: string; target: boolean; targetedAt: string | null }[]>(await t.api(`/api/achievements?gameId=${gameId}`));
  return { ...t, game, ach, patch, list };
}

describe("achievement targets", () => {
  it("defaults to not a target and exposes target and targetedAt", async () => {
    const t = await setup();
    const g = await t.game({ title: "Celeste" });
    expect(await t.ach(g.id, "Summit")).toMatchObject({ target: false, targetedAt: null });
    const b = await t.ach(g.id, "Core", { target: true });
    expect(b.target).toBe(true);
    expect(b.targetedAt).toEqual(expect.any(String));
  });

  it("PATCH sets and clears a target, and undo restores it", async () => {
    const t = await setup();
    const g = await t.game({ title: "Celeste" });
    const a = await t.ach(g.id, "Summit");
    const on = await body(await t.patch(a.id, { target: true }));
    expect(on.result).toMatchObject({ target: true });
    expect(on.result.targetedAt).toEqual(expect.any(String));
    const log = await body(await t.api("/api/activity?limit=1"));
    expect(log.items[0].summary).toBe(`Going for "Summit" in Celeste`);

    const off = await body(await t.patch(a.id, { target: false }));
    expect(off.result).toMatchObject({ target: false, targetedAt: null });

    expect((await t.api(`/api/activity/${off.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect((await t.list(g.id))[0]).toMatchObject({ target: true });
    expect((await t.api(`/api/activity/${on.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect((await t.list(g.id))[0]).toMatchObject({ target: false, targetedAt: null });
  });

  it("a target stays a target when it unlocks", async () => {
    const t = await setup();
    const g = await t.game({ title: "Celeste" });
    const a = await t.ach(g.id, "Summit", { target: true });
    await t.patch(a.id, { status: "Unlocked", unlockedOn: "2026-12-12" });
    expect((await t.list(g.id))[0]).toMatchObject({ status: "Unlocked", target: true });
  });

  it("bulk set and clear for a game, limited by ids and onlyLocked, one undo each", async () => {
    const t = await setup();
    const g = await t.game({ title: "Celeste" });
    const other = await t.game({ title: "Tunic" });
    const a = await t.ach(g.id, "A");
    const b = await t.ach(g.id, "B", { status: "Unlocked", unlockedOn: "2026-12-01" });
    const c = await t.ach(g.id, "C");
    const o = await t.ach(other.id, "O");
    const post = async (id: number, json: object) => body(await t.api(`/api/games/${id}/achievements/targets`, { method: "POST", json }));

    const r1 = await post(g.id, { target: true, onlyLocked: true });
    expect(r1.result).toEqual({ count: 2 });
    expect((await t.list(g.id)).map((x) => x.target)).toEqual([true, false, true]);
    expect((await t.list(other.id))[0]!.target).toBe(false);

    const r2 = await post(g.id, { target: true, ids: [b.id] });
    expect(r2.result).toEqual({ count: 1 });
    const r3 = await post(g.id, { target: false, ids: [a.id, c.id] });
    expect(r3.result).toEqual({ count: 2 });
    expect((await t.list(g.id)).map((x) => x.target)).toEqual([false, true, false]);

    await t.api(`/api/activity/${r3.activityId}/undo`, { method: "POST" });
    expect((await t.list(g.id)).map((x) => x.target)).toEqual([true, true, true]);
    const r4 = await post(g.id, { target: false });
    expect(r4.result.count).toBe(3);
    await t.api(`/api/activity/${r4.activityId}/undo`, { method: "POST" });
    expect((await t.list(g.id)).map((x) => x.target)).toEqual([true, true, true]);
    expect(o.id).toBeGreaterThan(0);
    expect((await t.api("/api/games/999999/achievements/targets", { method: "POST", json: { target: true } })).status).toBe(404);
  });

  it("a Steam sync keeps targets", async () => {
    const t = await setup();
    const unlocked: Record<string, boolean> = {};
    const fetch: FetchLike = async (url) => {
      const u = new URL(url);
      if (u.pathname === "/ISteamUserStats/GetSchemaForGame/v2/")
        return Response.json({ game: { availableGameStats: { achievements: [{ name: "A1", displayName: "One" }, { name: "A2", displayName: "Two" }] } } });
      if (u.pathname === "/ISteamUserStats/GetPlayerAchievements/v1/")
        return Response.json({ playerstats: { success: true, achievements: ["A1", "A2"].map((n) => ({ apiname: n, achieved: unlocked[n] ? 1 : 0, unlocktime: unlocked[n] ? 1764590400 : 0 })) } });
      return Response.json({ achievementpercentages: { achievements: [] } });
    };
    registerSync(t.db, new AchievementSync(t.db, { apiKey: "KEY", steamId: "76561190000000001", timeZone: "Europe/London", fetch, gaps: { "*": 0 } }));
    const g = await t.game({ title: "Hades II", status: "playing" });
    await t.db.update(games).set({ steamAppId: 1145350 }).where(eq(games.id, g.id));
    await t.api(`/api/games/${g.id}/achievements/sync`, { method: "POST" });
    const [one] = await t.list(g.id);
    await t.patch(one!.id, { target: true });
    unlocked.A1 = true;
    await t.api(`/api/games/${g.id}/achievements/sync`, { method: "POST" });
    expect((await t.list(g.id))[0]).toMatchObject({ name: "One", status: "Unlocked", target: true });
  });

  it("backup and restore round-trip targets", async () => {
    const t = await setup();
    const g = await t.game({ title: "Celeste" });
    const a = await t.ach(g.id, "Summit", { target: true });
    await t.ach(g.id, "Core");
    const first = await exportBackup(t.db);
    expect(first.achievements[0]).toMatchObject({ target: true, targetedAt: a.targetedAt });
    const h = await testDb();
    try {
      await restoreBackup(h.db, JSON.parse(JSON.stringify(first)), "ui");
      const second = await exportBackup(h.db);
      expect(second.achievements.map((x) => [x.target, x.targetedAt])).toEqual(first.achievements.map((x) => [x.target, x.targetedAt]));
      expect(second.achievements[0]!.target).toBe(true);
    } finally {
      await h.close();
    }
  });
});
