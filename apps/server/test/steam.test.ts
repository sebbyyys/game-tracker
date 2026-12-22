import { afterEach, describe, expect, it } from "vitest";
import { SteamImporter } from "../src/import/steam.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { testApp } from "./app-helpers.ts";

const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any
const KEY = "TESTKEY0123456789";
const ts = (iso: string) => Math.floor(Date.parse(`${iso}T12:00:00Z`) / 1000);

interface Fake {
  private?: boolean;
  badKey?: boolean;
  requests: string[];
}
function fakeSteam(f: Fake): FetchLike {
  return async (url) => {
    f.requests.push(url);
    const u = new URL(url);
    if (f.badKey) return new Response("Forbidden", { status: 403 });
    const p = u.pathname;
    if (p === "/ISteamUser/ResolveVanityURL/v1/") {
      return Response.json({ response: u.searchParams.get("vanityurl") === "me" ? { success: 1, steamid: "76561190000000001" } : { success: 42 } });
    }
    if (p === "/IPlayerService/GetOwnedGames/v1/") {
      if (f.private) return Response.json({ response: {} });
      return Response.json({
        response: {
          game_count: 4,
          games: [
            { appid: 367520, name: "Hollow Knight", playtime_forever: 1500, rtime_last_played: ts("2026-12-01") },
            { appid: 504230, name: "Celeste", playtime_forever: 0 },
            { appid: 1145350, name: "Hades II", playtime_forever: 600 },
            { appid: 620, name: "Portal 2", playtime_forever: 10 },
          ],
        },
      });
    }
    if (p === "/ISteamUserStats/GetPlayerAchievements/v1/") {
      const app = u.searchParams.get("appid");
      if (app === "1145350") {
        return Response.json({
          playerstats: {
            success: true,
            achievements: [
              { apiname: "A1", achieved: 1, unlocktime: ts("2026-11-02"), name: "Escaped Tartarus", description: "Beat the first boss." },
              { apiname: "A2", achieved: 1, unlocktime: ts("2026-11-20"), name: "Night Owl", description: null },
              { apiname: "A3", achieved: 0, unlocktime: 0, name: "Locked One" },
            ],
          },
        });
      }
      return Response.json({ playerstats: { error: "Requested app has no stats", success: false } }, { status: 400 });
    }
    if (p === "/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/") {
      return Response.json({ achievementpercentages: { achievements: [{ name: "A1", percent: "61.234" }, { name: "A2", percent: 4.56 }] } });
    }
    return new Response("?", { status: 404 });
  };
}

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
});

async function setup(f: Fake, steamId = "me") {
  const t = await testApp({}, { steam: (db) => new SteamImporter(db, { apiKey: KEY, steamId, timeZone: "Europe/London", fetch: fakeSteam(f), gaps: { "*": 0 } }) });
  close = t.close;
  return t;
}

describe("Steam import", () => {
  it("gives added games your default platform unless the import names one", async () => {
    const t = await setup({ requests: [] });
    await t.api("/api/settings", { method: "PUT", json: { defaultPlatform: "Linux" } });
    const apply = async (add: number[], extra: object) => {
      const job = await t.steam!.previewNow();
      expect((await t.api("/api/import/steam/apply", { method: "POST", json: { previewId: job.id, add, ...extra } })).status).toBe(200);
    };
    await apply([504230], {});
    await apply([620], { platform: "Windows" });
    const list: { title: string; platform: string | null }[] = await body(await t.api("/api/games"));
    expect(Object.fromEntries(list.map((g) => [g.title, g.platform]))).toEqual({ Celeste: "Linux", "Portal 2": "Windows" });
  });

  it("previews library and achievements, then applies what you pick as one undoable change", async () => {
    const f: Fake = { requests: [] };
    const t = await setup(f);
    const hk = (await body(await t.api("/api/games", { method: "POST", json: { title: "Hollow Knight", status: "completed" } }))).result;
    const hades = (await body(await t.api("/api/games", { method: "POST", json: { title: "Hades II" } }))).result;
    await t.api("/api/achievements", { method: "POST", json: { gameId: hades.id, name: "Night Owl", status: "Locked" } });

    expect(await body(await t.api("/api/import/steam"))).toEqual({ configured: true });
    const job = await t.steam!.previewNow();
    expect(job.error).toBeNull();
    const p = job.result!;
    expect(p.owned).toBe(4);
    expect(p.add.map((g) => [g.name, g.playedBefore])).toEqual([["Celeste", false], ["Portal 2", false]]);
    expect(p.tracked.map((g) => [g.name, g.gameId === hades.id || g.gameId === hk.id])).toEqual([["Hades II", true], ["Hollow Knight", true]]);
    expect(p.link.map((l) => [l.title, l.appId])).toEqual([["Hades II", 1145350], ["Hollow Knight", 367520]]);
    expect(p.achievements).toHaveLength(1);
    expect(p.achievements[0]).toMatchObject({ title: "Hades II", tracked: 1 });
    expect(p.achievements[0]!.updates).toEqual([{ achievementId: expect.any(Number), name: "Night Owl", unlockedOn: "2026-11-20", rarityPct: 4.6 }]);
    expect(p.achievements[0]!.unlocked.map((a) => [a.name, a.unlockedOn, a.rarityPct])).toEqual([["Escaped Tartarus", "2026-11-02", 61.2]]);
    expect(p.skipped.map((s) => s.title)).toEqual(["Hollow Knight"]);
    // The key only goes to Steam's API host.
    expect(f.requests.every((u) => new URL(u).hostname === "api.steampowered.com")).toBe(true);

    const polled = await body(await t.api(`/api/import/steam/preview/${job.id}`));
    expect(polled.state).toBe("done");

    const applied = await t.api("/api/import/steam/apply", {
      method: "POST",
      json: { previewId: job.id, add: [504230], platform: "Linux", link: [hades.id, hk.id], achievements: [{ gameId: hades.id, updates: true, addUnlocked: true }] },
    });
    expect(applied.status).toBe(200);
    const r = await body(applied);
    expect(r.result).toEqual({ added: 1, linked: 2, achievementsAdded: 1, achievementsUpdated: 1 });

    const list = await body(await t.api("/api/games"));
    const celeste = list.find((g: { title: string }) => g.title === "Celeste");
    expect(celeste).toMatchObject({ owned: true, platform: "Linux", steamAppId: 504230, status: "backlog", addedOn: "2026-12-12" });
    expect(list.find((g: { id: number }) => g.id === hades.id).steamAppId).toBe(1145350);
    const ach = (await body(await t.api(`/api/games/${hades.id}`))).achievements;
    expect(ach.map((a: { name: string; status: string; unlockedOn: string }) => [a.name, a.status, a.unlockedOn]).sort()).toEqual([
      ["Escaped Tartarus", "Unlocked", "2026-11-02"],
      ["Night Owl", "Unlocked", "2026-11-20"],
    ]);

    // Applied once; undo reverts all of it.
    expect((await t.api("/api/import/steam/apply", { method: "POST", json: { previewId: job.id, add: [504230] } })).status).toBe(404);
    expect((await t.api(`/api/activity/${r.activityId}/undo`, { method: "POST" })).status).toBe(200);
    const after = await body(await t.api("/api/games"));
    expect(after.map((g: { title: string }) => g.title).sort()).toEqual(["Hades II", "Hollow Knight"]);
    expect(after.every((g: { steamAppId: number | null }) => g.steamAppId === null)).toBe(true);
    const achAfter = (await body(await t.api(`/api/games/${hades.id}`))).achievements;
    expect(achAfter.map((a: { name: string; status: string }) => [a.name, a.status])).toEqual([["Night Owl", "Locked"]]);
  });

  it("refuses an apply that would change nothing", async () => {
    const t = await setup({ requests: [] });
    const hades = (await body(await t.api("/api/games", { method: "POST", json: { title: "Hades II" } }))).result;
    const job = await t.steam!.previewNow();
    // Hades II has only new unlocks, no tracked achievements to update: asking for updates alone changes nothing.
    const r = await t.api("/api/import/steam/apply", { method: "POST", json: { previewId: job.id, achievements: [{ gameId: hades.id, updates: true, addUnlocked: false }] } });
    expect(r.status).toBe(400);
    expect((await body(r)).error.message).toMatch(/Tick at least one/);
  });

  it("explains a private profile, a bad key and an unknown profile name", async () => {
    let t = await setup({ requests: [], private: true });
    expect((await t.steam!.previewNow()).error).toMatch(/Game details to Public/);
    await t.close();
    t = await setup({ requests: [], badKey: true });
    expect((await t.steam!.previewNow()).error).toMatch(/rejected the API key/);
    await t.close();
    t = await setup({ requests: [] }, "https://steamcommunity.com/id/nobody/");
    expect((await t.steam!.previewNow()).error).toMatch(/No Steam profile called "nobody"/);
  });

  it("says how to set it up when the key is missing", async () => {
    const t = await testApp();
    close = t.close;
    expect(await body(await t.api("/api/import/steam"))).toEqual({ configured: false });
    const r = await t.api("/api/import/steam/preview", { method: "POST" });
    expect(r.status).toBe(409);
    expect((await body(r)).error.message).toMatch(/STEAM_API_KEY/);
  });
});
