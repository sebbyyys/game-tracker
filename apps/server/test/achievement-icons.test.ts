import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { AchievementSync, registerSync } from "../src/achievements/steam-sync.ts";
import { iconKey } from "../src/achievements/icons.ts";
import { games, achievements } from "../src/db/schema.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { isSteamCdnUrl } from "../src/import/steam.ts";
import { testApp } from "./app-helpers.ts";

const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any
const H1 = "a".repeat(40);
const H2 = "b".repeat(40);
const CDN = "https://cdn.akamai.steamstatic.com/steamcommunity/public/images/apps/1145350";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]);

const dirs: string[] = [];
let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

function steam(withIcons: boolean): FetchLike {
  return async (url) => {
    const u = new URL(url);
    switch (u.pathname) {
      case "/ISteamUserStats/GetSchemaForGame/v2/":
        return Response.json({
          game: { availableGameStats: { achievements: [
            { name: "A1", displayName: "First", ...(withIcons ? { icon: `${CDN}/${H1}.jpg`, icongray: `${CDN}/${H2}.jpg` } : {}) },
            { name: "A2", displayName: "Evil", icon: "https://evil.example.com/x.jpg", icongray: "http://cdn.akamai.steamstatic.com/a.jpg" },
          ] } },
        });
      case "/ISteamUserStats/GetPlayerAchievements/v1/":
        return Response.json({ playerstats: { success: true, achievements: [{ apiname: "A1", achieved: 1, unlocktime: 1_760_000_000 }, { apiname: "A2", achieved: 0, unlocktime: 0 }] } });
      case "/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/":
        return Response.json({ achievementpercentages: { achievements: [] } });
      default:
        return new Response("?", { status: 404 });
    }
  };
}

async function setup(overrides: Record<string, string> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "gt-icons-"));
  dirs.push(dir);
  const cdn: string[] = [];
  const iconFetch: FetchLike = async (url) => {
    cdn.push(url);
    return url.includes(H1) || url.includes(H2) ? new Response(JPEG, { headers: { "content-type": "image/jpeg" } }) : new Response("no", { status: 404 });
  };
  const t = await testApp({ DATA_DIR: dir, ...overrides }, { iconFetch });
  close = t.close;
  const sync = (withIcons: boolean) => {
    const s = new AchievementSync(t.db, { apiKey: "KEY", steamId: "76561190000000001", timeZone: "Europe/London", fetch: steam(withIcons), gaps: { "*": 0 } });
    registerSync(t.db, s);
    return s;
  };
  const g = (await body(await t.api("/api/games", { method: "POST", json: { title: "Hades II", status: "playing" } }))).result;
  await t.db.update(games).set({ steamAppId: 1145350 }).where(eq(games.id, g.id));
  return { ...t, cdn, sync, gameId: g.id as number };
}

describe("Steam CDN host allow-list", () => {
  it("accepts Steam hosts over https only", () => {
    expect(isSteamCdnUrl(`${CDN}/${H1}.jpg`)).toBe(true);
    expect(isSteamCdnUrl("https://steamcdn-a.akamaihd.net/steamcommunity/public/images/apps/1/x.jpg")).toBe(true);
    expect(isSteamCdnUrl("https://cdn.cloudflare.steamstatic.com/a.jpg")).toBe(true);
    for (const bad of ["https://evil.example.com/a.jpg", "http://cdn.akamai.steamstatic.com/a.jpg", "https://steamstatic.com.evil.com/a.jpg", "https://notsteamstatic.com/a.jpg", "", null]) expect(isSteamCdnUrl(bad)).toBe(false);
    expect(iconKey(`${CDN}/${H1}.jpg`)).toEqual({ appId: "1145350", hash: H1 });
    expect(iconKey("https://cdn.akamai.steamstatic.com/other.jpg")).toBeNull();
  });
});

describe("achievement icons", () => {
  it("sync keeps icon urls from the schema, drops non-Steam ones, and serves from a cache", async () => {
    const t = await setup();
    await t.sync(true).syncGame(t.gameId);
    const rows = await body(await t.api(`/api/achievements?gameId=${t.gameId}`));
    const a1 = rows.find((r: { name: string }) => r.name === "First");
    const a2 = rows.find((r: { name: string }) => r.name === "Evil");
    expect(a1.hasIcon).toBe(true);
    expect(a2.hasIcon).toBe(false);
    expect(JSON.stringify(rows)).not.toContain("steamstatic");

    const r1 = await t.api(`/api/achievements/${a1.id}/icon`);
    expect(r1.status).toBe(200);
    expect(r1.headers.get("content-type")).toBe("image/jpeg");
    expect(r1.headers.get("cache-control")).toContain("max-age=31536000");
    expect(Buffer.from(await r1.arrayBuffer())).toEqual(JPEG);
    expect(t.cdn).toEqual([`${CDN}/${H1}.jpg`]);

    const gray = await t.api(`/api/achievements/${a1.id}/icon?gray=1`);
    expect(gray.status).toBe(200);
    expect(t.cdn).toHaveLength(2);

    const again = await t.api(`/api/achievements/${a1.id}/icon`, { headers: { "if-none-match": `"${H1}"` } });
    expect(again.status).toBe(304);
    expect(t.cdn).toHaveLength(2); // second colour request came from disk

    expect((await t.api(`/api/achievements/${a2.id}/icon`)).status).toBe(404);
    expect((await t.api(`/api/achievements/99999/icon`)).status).toBe(404);
  });

  it("never fetches a non-Steam url even if one is in the database", async () => {
    const t = await setup();
    await t.sync(true).syncGame(t.gameId);
    const [row] = await t.db.select().from(achievements).where(eq(achievements.name, "Evil"));
    await t.db.update(achievements).set({ iconUrl: "https://evil.example.com/apps/1/" + H1 + ".jpg" }).where(eq(achievements.id, row!.id));
    expect((await t.api(`/api/achievements/${row!.id}/icon`)).status).toBe(404);
    expect(t.cdn).toHaveLength(0);
  });

  it("backfills icons on a later sync for rows that lack them", async () => {
    const t = await setup();
    await t.sync(false).syncGame(t.gameId);
    const before = await body(await t.api(`/api/achievements?gameId=${t.gameId}`));
    expect(before.every((r: { hasIcon: boolean }) => !r.hasIcon)).toBe(true);
    const { result } = await t.sync(true).syncGame(t.gameId);
    expect(result.updated).toBe(1);
    const after = await body(await t.api(`/api/achievements?gameId=${t.gameId}`));
    expect(after.find((r: { name: string }) => r.name === "First").hasIcon).toBe(true);
    // the periodic run re-reads a game with icon-less rows even though it was just synced
    const later = new AchievementSync(t.db, { apiKey: "KEY", steamId: "76561190000000001", timeZone: "Europe/London", fetch: steam(true), gaps: { "*": 0 } }, { now: () => new Date(Date.now() + 2 * 3600_000) });
    expect((await later.run()).games).toBe(1); // "Evil" still has none, so the game is due again after an hour (not after 6)
    const soon = new AchievementSync(t.db, { apiKey: "KEY", steamId: "76561190000000001", timeZone: "Europe/London", fetch: steam(true), gaps: { "*": 0 } }, { now: () => new Date(Date.now() + 60_000) });
    expect((await soon.run()).games).toBe(0);
  });

  it("serves only what is cached when ENRICH=off", async () => {
    const t = await setup();
    await t.sync(true).syncGame(t.gameId);
    const rows = await body(await t.api(`/api/achievements?gameId=${t.gameId}`));
    const id = rows.find((r: { name: string }) => r.name === "First").id;
    const off = await testApp({ DATA_DIR: t.env.DATA_DIR, ENRICH: "off" }, { iconFetch: async () => { throw new Error("must not fetch"); } });
    const g = (await body(await off.api("/api/games", { method: "POST", json: { title: "x", status: "playing" } }))).result;
    await off.db.insert(achievements).values({ gameId: g.id as number, name: "First", steamApiName: "A1", iconUrl: `${CDN}/${H1}.jpg`, iconGrayUrl: `${CDN}/${H2}.jpg` });
    const [a] = await off.db.select().from(achievements);
    expect((await t.api(`/api/achievements/${id}/icon`)).status).toBe(200); // caches it on disk
    const cached = await off.api(`/api/achievements/${a!.id}/icon`); // written to DATA_DIR by the first app
    expect(cached.status).toBe(200);
    await rm(join(t.env.DATA_DIR, "art"), { recursive: true, force: true });
    expect((await off.api(`/api/achievements/${a!.id}/icon`)).status).toBe(404);
    await off.close();
  });
});
