import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { AchievementSync, registerSync } from "../src/achievements/steam-sync.ts";
import { achievements, games } from "../src/db/schema.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { testApp } from "./app-helpers.ts";

const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A game with one hidden achievement whose description only the player's own list (GetPlayerAchievements, English) has. */
function fakeSteam(requests: string[]): FetchLike {
  return async (url) => {
    requests.push(url);
    const u = new URL(url);
    switch (u.pathname) {
      case "/ISteamUserStats/GetSchemaForGame/v2/":
        return Response.json({ game: { availableGameStats: { achievements: [
          { name: "H1", displayName: "Secret Door", hidden: 1 },
          { name: "H2", displayName: "Plain One", description: "Do the thing.", hidden: 0 },
          { name: "H3", displayName: "Typed By You", hidden: 1 },
        ] } } });
      case "/ISteamUserStats/GetPlayerAchievements/v1/":
        return Response.json({ playerstats: { success: true, achievements: [
          { apiname: "H1", achieved: 0, unlocktime: 0, name: "Secret Door", description: "Open the door behind the waterfall." },
          { apiname: "H2", achieved: 0, unlocktime: 0 },
          { apiname: "H3", achieved: 0, unlocktime: 0, description: "Steam's text" },
        ] } });
      case "/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/":
        return Response.json({ achievementpercentages: { achievements: [] } });
      default:
        return new Response("?", { status: 404 });
    }
  };
}

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

describe("hidden Steam achievements", () => {
  it("stores the hidden flag, fills a missing description from the player's list and never overwrites typed text", async () => {
    const t = await testApp();
    close = t.close;
    const requests: string[] = [];
    registerSync(t.db, new AchievementSync(t.db, { apiKey: "KEY", steamId: "76561190000000001", timeZone: "Europe/London", fetch: fakeSteam(requests), gaps: { "*": 0 } }));
    const g = (await body(await t.api("/api/games", { method: "POST", json: { title: "Hidden Game", status: "playing" } }))).result;
    await t.db.update(games).set({ steamAppId: 4242 }).where(eq(games.id, g.id));
    // The user typed a description for H3 by hand before the first sync.
    await t.api("/api/achievements", { method: "POST", json: { gameId: g.id, name: "Typed By You", description: "My own words" } });

    await t.api(`/api/games/${g.id}/achievements/sync`, { method: "POST" });
    const rows = (await body(await t.api(`/api/achievements?gameId=${g.id}`))) as { name: string; description: string | null; hidden: boolean }[];
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(by["Secret Door"]).toMatchObject({ hidden: true, description: "Open the door behind the waterfall." });
    expect(by["Plain One"]).toMatchObject({ hidden: false, description: "Do the thing." });
    expect(by["Typed By You"]).toMatchObject({ hidden: true, description: "My own words" });
    // Names come from the English list.
    expect(requests.filter((u) => u.includes("GetPlayerAchievements")).every((u) => new URL(u).searchParams.get("l") === "english")).toBe(true);

    // A hand-added achievement is not hidden, and the column defaults to false.
    const [row] = await t.db.select().from(achievements).where(eq(achievements.name, "Plain One"));
    expect(row?.hidden).toBe(false);
  });

  it("migration 0018 adds the column additively (default false)", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync(new URL("../drizzle/0018_achievement_hidden.sql", import.meta.url), "utf8");
    expect(sql.trim()).toBe('ALTER TABLE "achievements" ADD COLUMN "hidden" boolean DEFAULT false NOT NULL;');
  });
});
