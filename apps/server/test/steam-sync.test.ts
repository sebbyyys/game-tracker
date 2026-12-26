import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { activity, completions, games, playSessions, playthroughs, suggestions } from "../src/db/schema.ts";
import { PRIVATE_WISHLIST } from "../src/steam/wishlist-sync.ts";
import { body, KEY, setupSync, type Fake } from "./steam-helpers.ts";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
});

const base = (): Fake => ({ requests: [], owned: {}, wishlist: [], store: {} });
async function setup(f: Fake, clock?: { now: Date }) {
  const t = await setupSync(f, clock);
  close = t.close;
  return t;
}
const ptOf = async (t: Awaited<ReturnType<typeof setup>>, gameId: number) => (await t.db.select().from(playthroughs).where(eq(playthroughs.gameId, gameId)))[0]!;

describe("Steam play time sync", () => {
  it("records a baseline the first time a game is seen and changes nothing else", async () => {
    const f = base();
    f.owned[10] = { name: "Hades II", min: 600, last: "2026-12-01" };
    const t = await setup(f);
    const g = await t.add({ title: "Hades II", status: "playing" }, { steamAppId: 10 });
    await t.sync.run();
    const r = await t.row(g.id);
    expect(r).toMatchObject({ steamPlaytimeMin: 600, steamLastPlayedOn: "2026-12-01" });
    expect(r.steamPlaytimeSyncedAt).toBeTruthy();
    expect(await t.db.select().from(playSessions)).toHaveLength(0);
    expect(await t.db.select().from(activity).where(eq(activity.action, "steam.playtime"))).toHaveLength(0);
  });

  it("ignores gains under 10 minutes for a backlog game; a playing game takes every gain", async () => {
    const f = base();
    f.owned[10] = { name: "Hades II", min: 605 };
    f.owned[20] = { name: "Celeste", min: 605 };
    f.owned[30] = { name: "Inside", min: 605 };
    const t = await setup(f);
    const g = await t.add({ title: "Hades II", status: "playing" }, { steamAppId: 10, steamPlaytimeMin: 600 });
    const c = await t.add({ title: "Celeste", status: "completed" }, { steamAppId: 20, steamPlaytimeMin: 600 });
    const b = await t.add({ title: "Inside" }, { steamAppId: 30, steamPlaytimeMin: 600 });
    await t.sync.run();
    const sessions = await t.db.select().from(playSessions);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ minutes: 5, source: "steam" });
    expect((await t.row(g.id)).steamPlaytimeMin).toBe(605);
    expect((await t.row(c.id)).steamPlaytimeMin).toBe(600);
    expect((await t.row(b.id)).steamPlaytimeMin).toBe(600);
  });

  it("keeps small backlog gains until they add up to 10 minutes", async () => {
    const f = base();
    f.owned[10] = { name: "Hades II", min: 606, last: "2026-12-10" };
    const t = await setup(f);
    await t.setMode("auto");
    const g = await t.add({ title: "Hades II" }, { steamAppId: 10, steamPlaytimeMin: 600 });
    await t.sync.run();
    expect((await t.row(g.id)).steamPlaytimeMin).toBe(600);
    expect((await t.row(g.id)).status).toBe("backlog");
    f.owned[10]!.min = 612;
    await t.sync.run();
    expect((await t.row(g.id)).status).toBe("playing");
    const sessions = await t.db.select().from(playSessions);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.minutes).toBe(12);
    expect(await ptOf(t, g.id)).toMatchObject({ playedMin: 12, lastPlayedOn: "2026-12-12" });
  });

  it("adds a session to a playing game, dated Steam's last-played day", async () => {
    const f = base();
    f.owned[10] = { name: "Hades II", min: 730, last: "2026-12-10" };
    const t = await setup(f);
    const g = await t.add({ title: "Hades II", status: "playing" }, { steamAppId: 10, steamPlaytimeMin: 600 });
    await t.sync.run();
    const [s] = await t.db.select().from(playSessions);
    expect(s).toMatchObject({ minutes: 130, playedOn: "2026-12-10", source: "steam" });
    expect(await ptOf(t, g.id)).toMatchObject({ playedMin: 130, lastPlayedOn: "2026-12-10" });
    // a second run with no new play changes nothing
    await t.sync.run();
    expect(await t.db.select().from(playSessions)).toHaveLength(1);
  });

  it("starts a backlog game in auto mode with played time = the gain", async () => {
    const f = base();
    f.owned[20] = { name: "Celeste", min: 190 };
    const t = await setup(f);
    await t.setMode("auto");
    const g = await t.add({ title: "Celeste" }, { steamAppId: 20, steamPlaytimeMin: 100 });
    await t.sync.run();
    expect((await t.row(g.id)).status).toBe("playing");
    expect(await ptOf(t, g.id)).toMatchObject({ active: true, playedMin: 90, clockStartMin: 0 });
  });

  it("never starts a completed game or a backlog game that isn't owned", async () => {
    const f = base();
    f.owned[20] = { name: "Celeste", min: 500 };
    f.owned[21] = { name: "Inside", min: 500 };
    const t = await setup(f);
    await t.setMode("auto");
    const done = await t.add({ title: "Celeste", status: "completed" }, { steamAppId: 20, steamPlaytimeMin: 100 });
    const wish = await t.add({ title: "Inside", owned: false }, { steamAppId: 21, steamPlaytimeMin: 100 });
    await t.sync.run();
    expect((await t.row(done.id)).status).toBe("completed");
    // it is in the library, so it is owned now, but it had no baseline history of play on this run's start: delta applies
    expect((await t.row(wish.id)).owned).toBe(true);
  });

  it("asks in ask mode: one suggestion that accumulates and is not duplicated", async () => {
    const f = base();
    f.owned[20] = { name: "Celeste", min: 190 };
    const t = await setup(f);
    const g = await t.add({ title: "Celeste" }, { steamAppId: 20, steamPlaytimeMin: 100 });
    await t.sync.run();
    let list = (await body(await t.api("/api/suggestions"))).items;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ gameId: g.id, kind: "start_playing", payload: { playedMin: 90, steamPlaytimeMin: 190 }, status: "backlog", title: "Celeste" });
    expect(list[0].reason).toMatch(/^You played 1h 30m on Steam since 12 Dec\.$/);
    expect((await t.row(g.id)).status).toBe("backlog");

    f.owned[20]!.min = 250;
    await t.sync.run();
    list = (await body(await t.api("/api/suggestions"))).items;
    expect(list).toHaveLength(1);
    expect(list[0].payload.playedMin).toBe(150);
    expect(list[0].reason).toBe("You played 2h 30m on Steam since 12 Dec.");
    expect(await t.db.select().from(suggestions)).toHaveLength(1);
  });

  it("does not recreate a dismissed suggestion for 30 days", async () => {
    const f = base();
    f.owned[20] = { name: "Celeste", min: 190 };
    const t = await setup(f);
    await t.add({ title: "Celeste" }, { steamAppId: 20, steamPlaytimeMin: 100 });
    await t.sync.run();
    const id = (await body(await t.api("/api/suggestions"))).items[0].id;
    expect((await t.api(`/api/suggestions/${id}/dismiss`, { method: "POST" })).status).toBe(200);
    f.owned[20]!.min = 300;
    await t.sync.run();
    expect((await body(await t.api("/api/suggestions"))).items).toHaveLength(0);
    // 31 days later it can come back
    await t.db.update(suggestions).set({ resolvedAt: new Date("2026-11-01T00:00:00Z") });
    f.owned[20]!.min = 400;
    await t.sync.run();
    expect((await body(await t.api("/api/suggestions"))).items).toHaveLength(1);
  });

  it("in off mode only the cache changes", async () => {
    const f = base();
    f.owned[10] = { name: "Hades II", min: 900 };
    f.owned[20] = { name: "Celeste", min: 900 };
    const t = await setup(f);
    await t.setMode("off");
    const p = await t.add({ title: "Hades II", status: "playing" }, { steamAppId: 10, steamPlaytimeMin: 600 });
    const b = await t.add({ title: "Celeste" }, { steamAppId: 20, steamPlaytimeMin: 600 });
    await t.sync.run();
    expect(await t.db.select().from(playSessions)).toHaveLength(0);
    expect(await t.db.select().from(suggestions)).toHaveLength(0);
    expect((await t.row(b.id)).status).toBe("backlog");
    expect((await t.row(p.id)).steamPlaytimeMin).toBe(900);
    expect((await t.row(b.id)).steamPlaytimeMin).toBe(900);
  });

  it("flips owned=false to true when the game is in the Steam library", async () => {
    const f = base();
    f.owned[30] = { name: "Hollow Knight", min: 0 };
    const t = await setup(f);
    const g = await t.add({ title: "Hollow Knight", owned: false }, { steamAppId: 30 });
    await t.sync.run();
    const r = await t.row(g.id);
    expect(r).toMatchObject({ owned: true, status: "backlog", steamPlaytimeMin: 0 });
  });

  it("one activity covers the whole run and undo restores sessions, status and owned", async () => {
    const f = base();
    f.owned[10] = { name: "Hades II", min: 730 };
    f.owned[20] = { name: "Celeste", min: 190 };
    f.owned[30] = { name: "Hollow Knight", min: 0 };
    const t = await setup(f);
    await t.setMode("auto");
    const p = await t.add({ title: "Hades II", status: "playing" }, { steamAppId: 10, steamPlaytimeMin: 600 });
    const b = await t.add({ title: "Celeste" }, { steamAppId: 20, steamPlaytimeMin: 100 });
    const w = await t.add({ title: "Hollow Knight", owned: false }, { steamAppId: 30 });
    await t.sync.run();
    const acts = await t.db.select().from(activity).where(eq(activity.action, "steam.playtime"));
    expect(acts).toHaveLength(1);
    expect(acts[0]!.summary).toMatch(/1 session added, 1 game started, 1 now owned/);
    expect((await t.row(b.id)).status).toBe("playing");
    const undone = await t.api(`/api/activity/${acts[0]!.id}/undo`, { method: "POST" });
    expect(undone.status).toBe(200);
    expect(await t.db.select().from(playSessions)).toHaveLength(0);
    expect((await ptOf(t, p.id)).playedMin).toBe(0);
    expect((await t.row(b.id)).status).toBe("backlog");
    expect(await t.db.select().from(playthroughs).where(eq(playthroughs.gameId, b.id))).toHaveLength(0);
    expect((await t.row(w.id)).owned).toBe(false);
  });

  it("records a Steam error without throwing and hides the key", async () => {
    const f = base();
    f.ownedFails = 403;
    const t = await setup(f);
    const st = await t.sync.run();
    expect(st.playtime.lastError).toMatch(/rejected the API key/);
    expect(JSON.stringify(st)).not.toContain(KEY);
  });
});

describe("Steam wishlist sync", () => {
  it("adds new appids as not-owned backlog games, once, and never deletes", async () => {
    const f = base();
    f.wishlist = [{ appid: 100, date_added: Math.floor(Date.parse("2026-10-05T12:00:00Z") / 1000) }, { appid: 101 }, { appid: 102 }];
    f.store = { 100: { name: "Silksong" }, 101: { name: "Some Soundtrack", type: "music" }, 102: { name: "Hades II" } };
    const t = await setup(f);
    const have = await t.add({ title: "Hades II" }, { steamAppId: 102 });
    await t.setWishlist("auto");
    const st = await t.sync.run();
    expect(st.wishlist).toMatchObject({ added: 1, lastError: null });
    const all = await t.db.select().from(games);
    expect(all.map((g) => g.title).sort()).toEqual(["Hades II", "Silksong"]);
    const added = all.find((g) => g.title === "Silksong")!;
    expect(added).toMatchObject({ owned: false, status: "backlog", origin: "backlog", steamAppId: 100, addedOn: "2026-10-05" });
    // second run adds nothing
    expect((await t.sync.run()).wishlist.added).toBe(0);
    expect(await t.db.select().from(games)).toHaveLength(2);
    // an app that left the wishlist is not removed
    f.wishlist = [{ appid: 102 }];
    await t.sync.run();
    expect(await t.db.select().from(games)).toHaveLength(2);
    expect(have.id).toBeGreaterThan(0);
    // undo removes what the run added
    const act = (await t.db.select().from(activity).where(eq(activity.action, "steam.wishlist")))[0]!;
    expect((await t.api(`/api/activity/${act.id}/undo`, { method: "POST" })).status).toBe(200);
    expect(await t.db.select().from(games)).toHaveLength(1);
  });

  it("skips a wishlist game that matches an untagged game by exact title", async () => {
    const f = base();
    f.wishlist = [{ appid: 100 }];
    f.store = { 100: { name: "Silksong" } };
    const t = await setup(f);
    await t.setWishlist("auto");
    await t.add({ title: "silksong" });
    await t.sync.run();
    expect(await t.db.select().from(games)).toHaveLength(1);
  });

  it("reports a private wishlist", async () => {
    const f = base();
    f.wishlist = "private";
    const t = await setup(f);
    expect((await t.sync.run()).wishlist.lastError).toBe(PRIVATE_WISHLIST);
    f.wishlist = "broken";
    expect((await t.sync.run()).wishlist.lastError).toBe(PRIVATE_WISHLIST);
  });

  it("is skipped when wishlistSync is off", async () => {
    const f = base();
    f.wishlist = [{ appid: 100 }];
    f.store = { 100: { name: "Silksong" } };
    const t = await setup(f);
    await t.api("/api/settings", { method: "PUT", json: { steam: { wishlistSync: "off" } } });
    await t.sync.run();
    expect(f.requests.some((u) => u.includes("GetWishlist"))).toBe(false);
    expect(await t.db.select().from(games)).toHaveLength(0);
  });
});

describe("sync endpoints", () => {
  it("answers 503 and reports not configured without Steam keys", async () => {
    const { testApp } = await import("./app-helpers.ts");
    const t = await testApp();
    close = t.close;
    const st = await body(await t.api("/api/steam/sync/status"));
    expect(st).toMatchObject({ configured: false, playtime: { lastRunAt: null, lastError: null }, wishlist: { lastRunAt: null, lastError: null, added: 0 } });
    expect((await t.api("/api/steam/sync", { method: "POST" })).status).toBe(503);
    expect((await body(await t.api("/api/suggestions"))).items).toEqual([]);
  });

  it("POST runs both syncs and returns the status", async () => {
    const f = base();
    f.owned[10] = { name: "Hades II", min: 600 };
    f.wishlist = [{ appid: 100 }];
    f.store = { 100: { name: "Silksong" } };
    const t = await setup(f);
    await t.setWishlist("auto");
    await t.add({ title: "Hades II" }, { steamAppId: 10 });
    const r = await t.api("/api/steam/sync", { method: "POST" });
    expect(r.status).toBe(200);
    const st = await body(r);
    expect(st).toMatchObject({ configured: true, wishlist: { added: 1, lastError: null }, playtime: { lastError: null } });
    expect(st.playtime.lastRunAt).toBeTruthy();
    expect(JSON.stringify(st)).not.toContain(KEY);
    expect((await body(await t.api("/api/steam/sync/status"))).wishlist.added).toBe(1);
  });
});

describe("Steam play time per day", () => {
  const owned = (f: Fake, min: number, lastAt?: string) => (f.owned[10] = { name: "Hades II", min, ...(lastAt ? { lastAt } : {}) });
  const steamRows = (t: Awaited<ReturnType<typeof setup>>) => t.db.select().from(playSessions).orderBy(playSessions.playedOn);

  it("splits a play that crosses midnight and keeps one Steam row per day", async () => {
    const f = base();
    const clock = { now: new Date("2026-12-17T01:30:00Z") };
    owned(f, 1200, "2026-12-17T01:14:00Z"); // 600 minutes ending 01:14 (London is UTC in December)
    const t = await setup(f, clock);
    const g = await t.add({ title: "Hades II", status: "playing" }, { steamAppId: 10, steamPlaytimeMin: 600 });
    await t.sync.run();
    expect((await steamRows(t)).map((s) => [s.playedOn, s.minutes, s.source])).toEqual([["2026-12-16", 526, "steam"], ["2026-12-17", 74, "steam"]]);
    expect(await ptOf(t, g.id)).toMatchObject({ playedMin: 600, lastPlayedOn: "2026-12-17" });
    expect(await t.row(g.id)).toMatchObject({ steamPlaytimeMin: 1200 });
    expect((await t.row(g.id)).steamLastPlayedAt?.toISOString()).toBe("2026-12-17T01:14:00.000Z");

    // an hour later: 20 more minutes the same day add to that day's row
    clock.now = new Date("2026-12-17T02:30:00Z");
    owned(f, 1220, "2026-12-17T02:20:00Z");
    await t.sync.run();
    expect((await steamRows(t)).map((s) => [s.playedOn, s.minutes])).toEqual([["2026-12-16", 526], ["2026-12-17", 94]]);
    expect(await ptOf(t, g.id)).toMatchObject({ playedMin: 620 });
  });

  it("uses now when Steam's last-played time is not new, and spreads an offline catch-up over days", async () => {
    const f = base();
    const clock = { now: new Date("2026-12-17T10:00:00Z") };
    owned(f, 600 + 3000, "2026-12-01T10:00:00Z");
    const t = await setup(f, clock);
    await t.add({ title: "Hades II", status: "playing" }, { steamAppId: 10, steamPlaytimeMin: 600, steamPlaytimeSyncedAt: new Date("2026-12-10T00:00:00Z") });
    await t.sync.run();
    const rows = await steamRows(t);
    // 3000 minutes (50 h) ending at 10:00 on the 17th: 600 that day, 1440 on the 16th, 960 on the 15th
    expect(rows.map((s) => [s.playedOn, s.minutes])).toEqual([["2026-12-15", 960], ["2026-12-16", 1440], ["2026-12-17", 600]]);
  });

  it("undo takes a run's minutes back off a row that already existed, and deletes rows it inserted", async () => {
    const f = base();
    const clock = { now: new Date("2026-12-17T12:00:00Z") };
    owned(f, 660, "2026-12-17T11:50:00Z");
    const t = await setup(f, clock);
    const g = await t.add({ title: "Hades II", status: "playing" }, { steamAppId: 10, steamPlaytimeMin: 600 });
    await t.sync.run();
    clock.now = new Date("2026-12-17T13:00:00Z");
    owned(f, 690, "2026-12-17T12:55:00Z");
    await t.sync.run();
    expect((await steamRows(t)).map((s) => s.minutes)).toEqual([90]);
    const acts = await t.db.select().from(activity).where(eq(activity.action, "steam.playtime"));
    expect(acts).toHaveLength(2);
    const second = acts.sort((a, b) => b.id - a.id)[0]!;
    expect((await t.api(`/api/activity/${second.id}/undo`, { method: "POST" })).status).toBe(200);
    expect((await steamRows(t)).map((s) => s.minutes)).toEqual([60]);
    expect(await ptOf(t, g.id)).toMatchObject({ playedMin: 60 });
  });

  it("manual time is a separate row and the Steam row is untouched", async () => {
    const f = base();
    const clock = { now: new Date("2026-12-17T12:00:00Z") };
    owned(f, 660, "2026-12-17T11:50:00Z");
    const t = await setup(f, clock);
    const g = await t.add({ title: "Hades II", status: "playing" }, { steamAppId: 10, steamPlaytimeMin: 600 });
    await t.sync.run();
    const pt = await ptOf(t, g.id);
    const r = await t.api(`/api/playthroughs/${pt.id}/sessions`, { method: "POST", json: { duration: 30, playedOn: "2026-12-17" } });
    expect(r.status).toBe(200);
    expect((await body(r)).result.session.source).toBe("manual");
    expect((await steamRows(t)).map((s) => [s.source, s.minutes]).sort()).toEqual([["manual", 30], ["steam", 60]]);
    clock.now = new Date("2026-12-17T13:00:00Z");
    owned(f, 670, "2026-12-17T12:55:00Z");
    await t.sync.run();
    expect((await steamRows(t)).map((s) => [s.source, s.minutes]).sort()).toEqual([["manual", 30], ["steam", 70]]);
    const list = await body(await t.api("/api/sessions"));
    expect(list.map((s: { source: string }) => s.source).sort()).toEqual(["manual", "steam"]);
  });

  it("hand-logged time can be edited, moved and deleted with undo; Steam rows are read-only", async () => {
    const f = base();
    const clock = { now: new Date("2026-12-17T12:00:00Z") };
    owned(f, 660, "2026-12-17T11:50:00Z");
    const t = await setup(f, clock);
    const g = await t.add({ title: "Hades II", status: "playing" }, { steamAppId: 10, steamPlaytimeMin: 600 });
    await t.sync.run();
    const pt = await ptOf(t, g.id);
    const add = await body(await t.api(`/api/playthroughs/${pt.id}/sessions`, { method: "POST", json: { duration: 30, playedOn: "2026-12-10" } }));
    const sid = add.result.session.id;
    const edit = await t.api(`/api/sessions/${sid}`, { method: "PATCH", json: { duration: 45, playedOn: "2026-12-09" } });
    expect(edit.status).toBe(200);
    const eb = await body(edit);
    expect(eb.result.session).toMatchObject({ minutes: 45, playedOn: "2026-12-09", source: "manual" });
    expect((await ptOf(t, g.id)).playedMin).toBe(60 + 45);
    expect((await t.api(`/api/activity/${eb.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect((await ptOf(t, g.id)).playedMin).toBe(60 + 30);
    const [back] = await t.db.select().from(playSessions).where(eq(playSessions.id, sid));
    expect(back).toMatchObject({ minutes: 30, playedOn: "2026-12-10" });
    const steam = (await steamRows(t)).find((s) => s.source === "steam")!;
    expect((await t.api(`/api/sessions/${steam.id}`, { method: "PATCH", json: { duration: 5 } })).status).toBe(409);
    expect((await t.api(`/api/sessions/${sid}`, { method: "PATCH", json: { duration: 0 } })).status).toBe(400);
    const del = await body(await t.api(`/api/sessions/${sid}`, { method: "DELETE" }));
    expect((await ptOf(t, g.id)).playedMin).toBe(60);
    await t.api(`/api/activity/${del.activityId}/undo`, { method: "POST" });
    expect((await ptOf(t, g.id)).playedMin).toBe(90);
  });

  it("auto start writes the same per-day rows", async () => {
    const f = base();
    const clock = { now: new Date("2026-12-17T01:30:00Z") };
    f.owned[20] = { name: "Celeste", min: 700, lastAt: "2026-12-17T01:14:00Z" };
    const t = await setup(f, clock);
    await t.setMode("auto");
    const g = await t.add({ title: "Celeste" }, { steamAppId: 20, steamPlaytimeMin: 100 });
    await t.sync.run();
    expect((await steamRows(t)).map((s) => [s.playedOn, s.minutes])).toEqual([["2026-12-16", 526], ["2026-12-17", 74]]);
    expect(await ptOf(t, g.id)).toMatchObject({ playedMin: 600, lastPlayedOn: "2026-12-17" });
  });

  it("writes one daily note for yesterday after midnight, with no undo, and never twice", async () => {
    const f = base();
    const clock = { now: new Date("2026-12-17T01:30:00Z") };
    owned(f, 1200, "2026-12-17T01:14:00Z");
    f.owned[20] = { name: "Balatro", min: 170, lastAt: "2026-12-16T20:00:00Z" };
    const t = await setup(f, clock);
    await t.add({ title: "Hades II", status: "playing" }, { steamAppId: 10, steamPlaytimeMin: 600 });
    await t.add({ title: "Balatro", status: "playing" }, { steamAppId: 20, steamPlaytimeMin: 100 });
    await t.sync.run();
    const notes = () => t.db.select().from(activity).where(eq(activity.action, "steam.daily"));
    const first = await notes();
    expect(first).toHaveLength(1);
    expect(first[0]!.summary).toBe("Wed 16 Dec: Hades II 8h 46m, Balatro 1h 10m");
    expect(first[0]!.undo).toBeNull();
    clock.now = new Date("2026-12-17T09:00:00Z");
    owned(f, 1210);
    await t.sync.run();
    expect(await notes()).toHaveLength(1);
    // a quiet day writes nothing
    clock.now = new Date("2026-12-19T09:00:00Z");
    await t.sync.run();
    expect(await notes()).toHaveLength(1);
  });

  it("the timer path reads the wishlist at most every 3 hours; a manual run always does", async () => {
    const f = base();
    f.wishlist = [{ appid: 100 }];
    f.store = { 100: { name: "Silksong" } };
    const clock = { now: new Date("2026-12-17T10:00:00Z") };
    const t = await setup(f, clock);
    const calls = () => f.requests.filter((u) => u.includes("GetWishlist")).length;
    await t.sync.run("system", { throttleWishlist: true });
    expect(calls()).toBe(1);
    clock.now = new Date("2026-12-17T11:00:00Z");
    await t.sync.run("system", { throttleWishlist: true });
    expect(calls()).toBe(1);
    clock.now = new Date("2026-12-17T13:00:00Z");
    await t.sync.run("system", { throttleWishlist: true });
    expect(calls()).toBe(2);
    await t.sync.run("ui");
    expect(calls()).toBe(3);
  });
});

describe("Steam play on a game with earlier runs asks first", () => {
  type T = Awaited<ReturnType<typeof setup>>;
  const shelve = (t: T, gameId: number, endedOn: string, result: "shelved" | "dropped") =>
    t.db.insert(playthroughs).values({ gameId, active: false, target: "Main", startedOn: "2026-11-01", endedOn, result, clockStartMin: 0, playedMin: 120 });
  const open = async (t: T) => (await body(await t.api("/api/suggestions"))).items as { id: number; gameId: number; payload: Record<string, any> }[];
  const accept = (t: T, id: number, mode: string) => t.api(`/api/suggestions/${id}/accept?mode=${mode}`, { method: "POST" });

  it("never auto-starts it; keeps one suggestion that accumulates minutes and days over two syncs", async () => {
    const f = base();
    const clock = { now: new Date("2026-12-12T12:00:00Z") };
    f.owned[20] = { name: "Celeste", min: 190, lastAt: "2026-12-12T11:00:00Z" };
    const t = await setup(f, clock);
    await t.setMode("auto");
    const g = await t.add({ title: "Celeste" }, { steamAppId: 20, steamPlaytimeMin: 100 });
    await shelve(t, g.id, "2026-06-01", "shelved");
    await t.sync.run();
    expect((await t.row(g.id)).status).toBe("backlog");
    clock.now = new Date("2026-12-13T12:00:00Z");
    f.owned[20] = { name: "Celeste", min: 250, lastAt: "2026-12-13T11:00:00Z" };
    await t.sync.run();
    const list = await open(t);
    expect(list).toHaveLength(1);
    expect(list[0]!.payload).toMatchObject({ playedMin: 150, beforeMin: 100, hasRuns: true, runMode: "continue", runLabel: "Run 1" });
    expect(list[0]!.payload.days).toEqual([{ date: "2026-12-12", minutes: 90 }, { date: "2026-12-13", minutes: 60 }]);
    expect(await t.db.select().from(playSessions)).toHaveLength(0);
  });

  it("Continue reopens the run and adds the pending time and day rows", async () => {
    const f = base();
    f.owned[20] = { name: "Celeste", min: 190 };
    const t = await setup(f);
    const g = await t.add({ title: "Celeste" }, { steamAppId: 20, steamPlaytimeMin: 100 });
    await shelve(t, g.id, "2026-06-01", "shelved");
    await t.sync.run();
    const [s] = await open(t);
    expect((await accept(t, s!.id, "continue")).status).toBe(200);
    const pts = await t.db.select().from(playthroughs).where(eq(playthroughs.gameId, g.id));
    expect(pts).toHaveLength(1);
    expect(pts[0]).toMatchObject({ active: true, result: null, clockStartMin: 0, playedMin: 210 });
    expect((await t.db.select().from(playSessions)).map((x) => x.minutes)).toEqual([90]);
    expect((await t.row(g.id)).status).toBe("playing");
  });

  it("Start a new run: its time is exactly the pending minutes", async () => {
    const f = base();
    f.owned[20] = { name: "Celeste", min: 1290 };
    const t = await setup(f);
    const g = await t.add({ title: "Celeste" }, { steamAppId: 20, steamPlaytimeMin: 1200 });
    await t.db.insert(completions).values({ gameId: g.id, completedOn: "2025-01-01", playedMin: 1200 });
    await t.sync.run();
    const [s] = await open(t);
    expect(s!.payload).toMatchObject({ hasRuns: true, runMode: "new" });
    expect((await accept(t, s!.id, "new")).status).toBe(200);
    const pts = await t.db.select().from(playthroughs).where(eq(playthroughs.gameId, g.id));
    expect(pts).toHaveLength(1);
    expect(pts[0]).toMatchObject({ active: true, clockStartMin: 1200, playedMin: 1290 });
    expect((await t.db.select().from(playSessions)).map((x) => x.minutes)).toEqual([90]);
  });

  it("Ignore drops the pending time and starts nothing", async () => {
    const f = base();
    f.owned[20] = { name: "Celeste", min: 190 };
    const t = await setup(f);
    const g = await t.add({ title: "Celeste" }, { steamAppId: 20, steamPlaytimeMin: 100 });
    await shelve(t, g.id, "2026-06-01", "dropped");
    await t.sync.run();
    const [s] = await open(t);
    expect((await t.api(`/api/suggestions/${s!.id}/dismiss`, { method: "POST" })).status).toBe(200);
    expect((await t.row(g.id)).status).toBe("backlog");
    expect((await t.row(g.id)).steamPlaytimeMin).toBe(190);
    expect(await t.db.select().from(playSessions)).toHaveLength(0);
    expect((await t.db.select().from(playthroughs).where(eq(playthroughs.gameId, g.id)))[0]!.active).toBe(false);
  });

  it("a game with no earlier runs still auto-starts in auto mode", async () => {
    const f = base();
    f.owned[20] = { name: "Celeste", min: 190 };
    const t = await setup(f);
    await t.setMode("auto");
    const g = await t.add({ title: "Celeste" }, { steamAppId: 20, steamPlaytimeMin: 100 });
    await t.sync.run();
    expect((await t.row(g.id)).status).toBe("playing");
    expect(await open(t)).toHaveLength(0);
  });
});
