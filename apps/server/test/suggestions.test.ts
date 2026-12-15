import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { AchievementSync, registerSync } from "../src/achievements/steam-sync.ts";
import { activity, games, playthroughs, suggestions } from "../src/db/schema.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { body, setupSync, STEAM_ID, ts } from "./steam-helpers.ts";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
});

interface Ach {
  name: string;
  displayName: string;
  description?: string;
  unlocked?: string;
}
function fakeAchievements(list: () => Ach[]): FetchLike {
  return async (url) => {
    const u = new URL(url);
    switch (u.pathname) {
      case "/ISteamUserStats/GetSchemaForGame/v2/":
        return Response.json({ game: { availableGameStats: { achievements: list().map((a) => ({ name: a.name, displayName: a.displayName, description: a.description })) } } });
      case "/ISteamUserStats/GetPlayerAchievements/v1/":
        return Response.json({ playerstats: { success: true, achievements: list().map((a) => ({ apiname: a.name, achieved: a.unlocked ? 1 : 0, unlocktime: a.unlocked ? ts(a.unlocked) : 0 })) } });
      default:
        return Response.json({ achievementpercentages: { achievements: [] } });
    }
  };
}

async function setup(initial: Ach[], status: "playing" | "backlog" | "completed" = "playing") {
  const t = await setupSync({ requests: [], owned: {}, store: {} });
  close = t.close;
  let current = initial;
  const ach = new AchievementSync(t.db, { apiKey: "K", steamId: STEAM_ID, timeZone: "Europe/London", fetch: fakeAchievements(() => current), gaps: { "*": 0 } });
  registerSync(t.db, ach);
  const g = await t.add({ title: "Hades II", status }, { steamAppId: 10 });
  const list = async () => (await body(await t.api("/api/suggestions"))).items as { id: number; kind: string; reason: string; payload: Record<string, unknown> }[];
  return { ...t, ach, g, list, set: (a: Ach[]) => void (current = a) };
}

const A = (n: string, displayName: string, extra: Partial<Ach> = {}): Ach => ({ name: n, displayName, ...extra });

describe("completion suggestions", () => {
  it("suggests marking complete when every achievement is unlocked", async () => {
    const t = await setup([A("a1", "One", { unlocked: "2026-11-01" }), A("a2", "Two", { unlocked: "2026-11-02" })]);
    await t.ach.syncGame(t.g.id);
    const l = await t.list();
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ kind: "mark_complete", reason: "You've unlocked every achievement." });
    // syncing again doesn't duplicate it
    await t.ach.syncGame(t.g.id);
    expect(await t.list()).toHaveLength(1);
  });

  it("suggests it when a story achievement unlocks, with the achievement and played time", async () => {
    const t = await setup([A("a1", "Early bird", { unlocked: "2026-11-01" }), A("a2", "Credits"), A("a3", "Hoarder")]);
    await t.db.update(playthroughs).set({ playedMin: 1500 }).where(eq(playthroughs.gameId, t.g.id));
    await t.ach.syncGame(t.g.id);
    expect(await t.list()).toHaveLength(0);
    t.set([A("a1", "Early bird", { unlocked: "2026-11-01" }), A("a2", "Credits", { unlocked: "2026-12-10" }), A("a3", "Hoarder")]);
    await t.ach.syncGame(t.g.id);
    const l = await t.list();
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ reason: "You unlocked “Credits” on Steam.", payload: { achievement: "Credits", playedMin: 1500 } });
  });

  it("matches the story pattern in the description too", async () => {
    const t = await setup([A("a1", "Done", { description: "Finish the story.", unlocked: "2026-12-10" }), A("a2", "Locked")]);
    await t.ach.syncGame(t.g.id);
    expect((await t.list())[0]?.reason).toBe("You unlocked “Done” on Steam.");
  });

  it("does not suggest for unrelated achievements, completed games, or a dismissed achievement", async () => {
    const t = await setup([A("a1", "Night Owl", { unlocked: "2026-12-01" }), A("a2", "Hoarder")]);
    await t.ach.syncGame(t.g.id);
    expect(await t.list()).toHaveLength(0);

    t.set([A("a1", "Night Owl", { unlocked: "2026-12-01" }), A("a2", "The End", { unlocked: "2026-12-02" })]);
    await t.ach.syncGame(t.g.id);
    const [s] = await t.list();
    expect(s).toBeTruthy();
    await t.api(`/api/suggestions/${s!.id}/dismiss`, { method: "POST" });
    await t.ach.syncGame(t.g.id);
    expect(await t.list()).toHaveLength(0);

    await t.db.update(games).set({ status: "completed" }).where(eq(games.id, t.g.id));
    t.set([A("a1", "Night Owl", { unlocked: "2026-12-01" }), A("a2", "The End", { unlocked: "2026-12-02" })]);
    await t.db.delete(suggestions);
    await t.ach.syncGame(t.g.id);
    expect(await t.list()).toHaveLength(0);
  });

  it("works for backlog games too", async () => {
    const t = await setup([A("a1", "One", { unlocked: "2026-11-01" })], "backlog");
    await t.ach.syncGame(t.g.id);
    expect(await t.list()).toHaveLength(1);
  });
});

describe("suggestion endpoints", () => {
  async function withStartSuggestion() {
    const f = { requests: [], owned: { 20: { name: "Celeste", min: 190 } }, store: {} };
    const t = await setupSync(f);
    close = t.close;
    const g = await t.add({ title: "Celeste" }, { steamAppId: 20, steamPlaytimeMin: 100 });
    await t.sync.run();
    const [s] = (await body(await t.api("/api/suggestions"))).items;
    return { ...t, g, s };
  }

  it("accepting start_playing starts the game with the gained minutes, and is undoable", async () => {
    const t = await withStartSuggestion();
    const r = await t.api(`/api/suggestions/${t.s.id}/accept`, { method: "POST" });
    expect(r.status).toBe(200);
    const b = await body(r);
    expect(b.result).toMatchObject({ id: t.g.id, status: "playing" });
    expect(b.activityId).toBeGreaterThan(0);
    const [pt] = await t.db.select().from(playthroughs).where(eq(playthroughs.gameId, t.g.id));
    expect(pt).toMatchObject({ active: true, playedMin: 90, clockStartMin: 90, target: "Main" });
    expect((await body(await t.api("/api/suggestions"))).items).toHaveLength(0);
    // second accept is a conflict
    expect((await t.api(`/api/suggestions/${t.s.id}/accept`, { method: "POST" })).status).toBe(409);
    // undo puts the game back in the backlog
    expect((await t.api(`/api/activity/${b.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect((await t.row(t.g.id)).status).toBe("backlog");
    expect(await t.db.select().from(activity).where(eq(activity.action, "game.startPlaying"))).toHaveLength(1);
  });

  it("accepting mark_complete only resolves it", async () => {
    const t = await setupSync({ requests: [], owned: {}, store: {} });
    close = t.close;
    const g = await t.add({ title: "Celeste", status: "playing" });
    const [row] = await t.db.insert(suggestions).values({ gameId: g.id, kind: "mark_complete", reason: "x", payload: {} }).returning();
    const r = await body(await t.api(`/api/suggestions/${row!.id}/accept`, { method: "POST" }));
    expect(r).toEqual({ result: { id: row!.id }, activityId: null });
    expect((await t.row(g.id)).status).toBe("playing");
    expect((await t.db.select().from(suggestions))[0]).toMatchObject({ resolution: "accepted" });
  });

  it("dismiss returns activityId null; unknown ids are 404; deleted games' suggestions are hidden", async () => {
    const t = await withStartSuggestion();
    expect((await t.api("/api/suggestions/9999/dismiss", { method: "POST" })).status).toBe(404);
    expect((await t.api(`/api/games/${t.g.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await body(await t.api("/api/suggestions"))).items).toHaveLength(0);
    await t.api(`/api/activity/${(await t.db.select().from(activity).orderBy(activity.id)).at(-1)!.id}/undo`, { method: "POST" });
    const items = (await body(await t.api("/api/suggestions"))).items;
    expect(items).toHaveLength(1);
    const d = await body(await t.api(`/api/suggestions/${items[0].id}/dismiss`, { method: "POST" }));
    expect(d).toEqual({ result: { id: items[0].id }, activityId: null });
  });

  it("a suggestion goes stale once the game was started another way", async () => {
    const t = await withStartSuggestion();
    await t.db.update(games).set({ status: "playing" }).where(eq(games.id, t.g.id));
    expect((await body(await t.api("/api/suggestions"))).items).toHaveLength(0);
  });
});
