/** A Steam import's achievements: the full lists are read at once, and the import can still be undone afterwards. */
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AchievementSync, registerSync } from "../src/achievements/steam-sync.ts";
import { achievements, activity, games } from "../src/db/schema.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { SteamImporter } from "../src/import/steam.ts";
import { testApp } from "./app-helpers.ts";

const HADES = 1145350;
const CELESTE = 504230;
const ts = (iso: string) => Math.floor(Date.parse(`${iso}T12:00:00Z`) / 1000);
const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Fake {
  requests: string[];
  /** Per app: achievement api name → when it was unlocked (0: Steam has no time for it). Left out: locked. */
  unlocked: Record<number, Record<string, number>>;
}
const NAMES: Record<string, string> = { A1: "Escaped Tartarus", A2: "Night Owl", A3: "Locked One" };

function fakeSteam(f: Fake): FetchLike {
  return async (url) => {
    f.requests.push(url);
    const u = new URL(url);
    const got = f.unlocked[Number(u.searchParams.get("appid"))] ?? {};
    switch (u.pathname) {
      case "/IPlayerService/GetOwnedGames/v1/":
        return Response.json({ response: { games: [{ appid: HADES, name: "Hades II", playtime_forever: 600 }, { appid: CELESTE, name: "Celeste", playtime_forever: 0 }] } });
      case "/ISteamUserStats/GetSchemaForGame/v2/":
        return Response.json({ game: { availableGameStats: { achievements: Object.entries(NAMES).map(([name, displayName]) => ({ name, displayName })) } } });
      case "/ISteamUserStats/GetPlayerAchievements/v1/":
        return Response.json({ playerstats: { success: true, achievements: Object.entries(NAMES).map(([apiname, name]) => ({ apiname, name, achieved: apiname in got ? 1 : 0, unlocktime: got[apiname] ?? 0 })) } });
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

async function setup(env: Record<string, string> = {}) {
  const f: Fake = { requests: [], unlocked: { [HADES]: { A1: ts("2026-11-02"), A2: ts("2026-11-20") } } };
  const cfg = { apiKey: "KEY", steamId: "76561190000000001", timeZone: "Europe/London", fetch: fakeSteam(f), gaps: { "*": 0 } };
  const t = await testApp(env, { steam: (db) => new SteamImporter(db, cfg) });
  close = t.close;
  const sync = new AchievementSync(t.db, cfg, { enabled: t.env.ENRICH });
  registerSync(t.db, sync);
  const hades = (await body(await t.api("/api/games", { method: "POST", json: { title: "Hades II" } }))).result as { id: number };
  await t.api("/api/achievements", { method: "POST", json: { gameId: hades.id, name: "Night Owl", status: "Locked" } });
  /** Preview (or take one made earlier), then add Celeste, link Hades II and take its achievements. */
  const apply = async (link: number[] = [hades.id], made?: { id: string }) => {
    const job = made ?? (await t.steam!.previewNow());
    const res = await t.api("/api/import/steam/apply", { method: "POST", json: { previewId: job.id, add: [CELESTE], link, achievements: [{ gameId: hades.id, updates: true, addUnlocked: true }] } });
    expect(res.status).toBe(200);
    return (await body(res)).activityId as number;
  };
  const rows = async () =>
    (await t.db.select({ title: games.title, name: achievements.name, status: achievements.status, on: achievements.unlockedOn, api: achievements.steamApiName }).from(achievements).innerJoin(games, eq(games.id, achievements.gameId)))
      .map((r) => `${r.title}: ${r.name} ${r.status} ${r.on ?? "-"} ${r.api ?? "-"}`)
      .sort();
  /** Both games have been read and their changes logged. */
  const bothRead = () =>
    vi.waitFor(async () => expect((await t.db.select().from(activity)).filter((a) => a.action === "steam.achievements")).toHaveLength(2));
  const undo = (id: number) => t.api(`/api/activity/${id}/undo`, { method: "POST" });
  /** Every game has been read, so nothing is left running. */
  const allRead = () => vi.waitFor(async () => expect((await t.db.select().from(games)).every((g) => g.achievementsSyncedAt)).toBe(true));
  return { ...t, f, sync, hades, apply, rows, bothRead, allRead, undo };
}

const FULL = [
  "Celeste: Escaped Tartarus Locked - A1",
  "Celeste: Locked One Locked - A3",
  "Celeste: Night Owl Locked - A2",
  "Hades II: Escaped Tartarus Unlocked 2026-11-02 A1",
  "Hades II: Locked One Locked - A3",
  "Hades II: Night Owl Unlocked 2026-11-20 A2",
];

describe("after a Steam import", () => {
  it("reads the full lists without waiting for the next poll", async () => {
    const t = await setup();
    await t.apply();
    await t.bothRead();
    expect(await t.rows()).toEqual(FULL);
  });

  it("can still be undone, taking the reads it set off with it", async () => {
    const t = await setup();
    const id = await t.apply();
    await t.bothRead();
    expect((await t.undo(id)).status).toBe(200);
    expect(await t.rows()).toEqual(["Hades II: Night Owl Locked - -"]);
    expect((await t.db.select().from(games)).filter((g) => !g.deletedAt).map((g) => [g.title, g.steamAppId])).toEqual([["Hades II", null]]);
    const reads = (await t.db.select().from(activity)).filter((a) => a.action === "steam.achievements");
    expect(reads.every((a) => a.undoneAt)).toBe(true);
  });

  it("undone for a game that was linked already, leaves it to be read again", async () => {
    const t = await setup();
    await t.db.update(games).set({ steamAppId: HADES }).where(eq(games.id, t.hades.id));
    const id = await t.apply([]);
    await t.bothRead();
    expect((await t.undo(id)).status).toBe(200);
    expect(await t.rows()).toEqual(["Hades II: Night Owl Locked - -"]);
    expect((await t.db.select().from(games).where(eq(games.id, t.hades.id)))[0]).toMatchObject({ steamAppId: HADES, achievementsSyncedAt: null });
  });

  it("is not undone over a later change of your own", async () => {
    const t = await setup();
    const id = await t.apply();
    await t.bothRead();
    const [added] = await t.db.select().from(achievements).where(eq(achievements.name, "Locked One"));
    await t.api(`/api/achievements/${added!.id}`, { method: "PATCH", json: { notes: "next" } });
    const res = await t.undo(id);
    expect(res.status).toBe(409);
    expect(await t.rows()).toEqual(FULL);
  });

  it("doesn't take along a read made long afterwards", async () => {
    const t = await setup();
    const id = await t.apply();
    await t.bothRead();
    await t.db.update(activity).set({ at: new Date(Date.now() - 2 * 3600_000) }).where(eq(activity.id, id));
    expect((await t.undo(id)).status).toBe(409);
  });

  it("reads nothing with ENRICH=off", async () => {
    const t = await setup({ ENRICH: "off" });
    await t.apply();
    expect(t.f.requests.some((r) => r.includes("GetSchemaForGame"))).toBe(false);
  });
});

describe("an unlock Steam has no time for", () => {
  it("is unlocked with no date, from the import and from the full read", async () => {
    const t = await setup();
    t.f.unlocked = { [HADES]: { A1: 0, A2: 0 }, [CELESTE]: { A3: 0 } };
    // A date of your own stays.
    const [owl] = await t.db.select().from(achievements);
    await t.api(`/api/achievements/${owl!.id}`, { method: "PATCH", json: { status: "Unlocked", unlockedOn: "2026-10-10" } });
    const preview = (await t.steam!.previewNow()).result!;
    expect(preview.achievements[0]!.unlocked.map((a) => [a.name, a.unlockedOn])).toEqual([["Escaped Tartarus", null]]);
    expect(preview.achievements[0]!.updates).toEqual([]);
    await t.apply();
    await t.bothRead();
    expect(await t.rows()).toEqual([
      "Celeste: Escaped Tartarus Locked - A1",
      "Celeste: Locked One Unlocked - A3",
      "Celeste: Night Owl Locked - A2",
      "Hades II: Escaped Tartarus Unlocked - A1",
      "Hades II: Locked One Locked - A3",
      "Hades II: Night Owl Unlocked 2026-10-10 A2",
    ]);
  });

  it("marks a locked row you had unlocked", async () => {
    const t = await setup();
    t.f.unlocked = { [HADES]: { A2: 0 } };
    const preview = (await t.steam!.previewNow()).result!;
    expect(preview.achievements[0]!.updates).toMatchObject([{ name: "Night Owl", unlockedOn: null }]);
    await t.apply();
    await t.bothRead();
    expect(await t.rows()).toContain("Hades II: Night Owl Unlocked - A2");
  });
});

describe("rows the game got between the preview and the apply", () => {
  it("are not added again: a locked one is unlocked, an unlocked one left as it is", async () => {
    const t = await setup();
    await t.db.update(games).set({ steamAppId: HADES }).where(eq(games.id, t.hades.id));
    t.f.unlocked = { [HADES]: { A1: ts("2026-11-02"), A3: ts("2026-11-25") } };
    const job = await t.steam!.previewNow();
    // The full list is read meanwhile, before Steam reports A3.
    t.f.unlocked = { [HADES]: { A1: ts("2026-11-02") } };
    await t.sync.runPending();
    t.f.unlocked = { [HADES]: { A1: ts("2026-11-02"), A3: ts("2026-11-25") } };
    const id = await t.apply([], job);
    await t.allRead();
    const hades = async () => (await t.rows()).filter((r) => r.startsWith("Hades"));
    expect(await hades()).toEqual(["Hades II: Escaped Tartarus Unlocked 2026-11-02 A1", "Hades II: Locked One Unlocked 2026-11-25 A3", "Hades II: Night Owl Locked - A2"]);
    expect((await t.undo(id)).status).toBe(200);
    expect(await hades()).toEqual(["Hades II: Escaped Tartarus Unlocked 2026-11-02 A1", "Hades II: Locked One Locked - A3", "Hades II: Night Owl Locked - A2"]);
  });

  it("are matched by name when they have no Steam name yet", async () => {
    const t = await setup();
    const job = await t.steam!.previewNow();
    await t.api("/api/achievements", { method: "POST", json: { gameId: t.hades.id, name: "escaped tartarus" } });
    await t.apply(undefined, job);
    await t.allRead();
    expect((await t.rows()).filter((r) => r.startsWith("Hades"))).toEqual([
      "Hades II: Locked One Locked - A3",
      "Hades II: Night Owl Unlocked 2026-11-20 A2",
      "Hades II: escaped tartarus Unlocked 2026-11-02 A1",
    ]);
  });
});

describe("a row dated 1970-01-01", () => {
  it("loses the date when the full list says unlocked with no time, and only then", async () => {
    const t = await setup();
    await t.db.update(games).set({ steamAppId: HADES }).where(eq(games.id, t.hades.id));
    t.f.unlocked = { [HADES]: { A1: 0, A2: ts("2026-11-20"), A3: 0 } };
    const add = (name: string, unlockedOn: string) => t.api("/api/achievements", { method: "POST", json: { gameId: t.hades.id, name, status: "Unlocked", unlockedOn } });
    const [owl] = await t.db.select().from(achievements);
    await t.api(`/api/achievements/${owl!.id}`, { method: "PATCH", json: { status: "Unlocked", unlockedOn: "1970-01-01" } });
    await add("Escaped Tartarus", "1970-01-01");
    await add("Locked One", "2026-10-10");
    await add("My own goal", "1970-01-01");
    const run = await body(await t.api(`/api/games/${t.hades.id}/achievements/sync`, { method: "POST" }));
    const others = ["Hades II: Locked One Unlocked 2026-10-10 A3", "Hades II: My own goal Unlocked 1970-01-01 -", "Hades II: Night Owl Unlocked 1970-01-01 A2"];
    expect(await t.rows()).toEqual(["Hades II: Escaped Tartarus Unlocked - A1", ...others]);
    expect((await t.undo(run.activityId)).status).toBe(200);
    expect(await t.rows()).toContain("Hades II: Escaped Tartarus Unlocked 1970-01-01 -");

    // Also for a row that already carries Steam's name, when that is the only thing to change.
    await t.sync.syncGame(t.hades.id);
    await t.db.update(achievements).set({ unlockedOn: "1970-01-01" }).where(eq(achievements.name, "Escaped Tartarus"));
    const again = await t.sync.syncGame(t.hades.id);
    expect(again.result.updated).toBe(1);
    expect(again.activityId).toBeGreaterThan(0);
    expect(await t.rows()).toEqual(["Hades II: Escaped Tartarus Unlocked - A1", ...others]);
  });
});
