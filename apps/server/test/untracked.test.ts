/** Steam play time on games that aren't in the tracker: offered, never added by itself. */
import { afterEach, describe, expect, it } from "vitest";
import { asc, eq, sql } from "drizzle-orm";
import { splitPlayByDay } from "@gt/core";
import { activity, games, meta, playSessions, playthroughs, steamWishlistItems } from "../src/db/schema.ts";
import { resetAllData } from "../src/services/data.ts";
import { dismissUntracked, UNTRACKED_KEY } from "../src/steam/untracked.ts";
import { body, KEY, setupSync, type Fake } from "./steam-helpers.ts";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  const c = close;
  close = undefined;
  await c?.();
});

const APP = 30;
/** The library as Steam gives it: the made-up game, at `min` minutes in total, last played at `lastAt`. */
const orchard = (min: number, lastAt?: string): Fake["owned"] => ({ [APP]: { name: "Quiet Orchard", min, lastAt }, 40: { name: "Lantern Keep", min: 90 } });

async function setup() {
  const clock = { now: new Date("2026-12-10T12:00:00Z") };
  const f: Fake = { requests: [], owned: orchard(500), store: {} };
  const logged: string[] = [];
  const t = await setupSync(f, clock, (m) => logged.push(m));
  close = t.close;
  /** Steam answers with `owned` at `iso`, and the sync runs. */
  const seen = async (iso: string, owned: Fake["owned"]) => {
    clock.now = new Date(iso);
    f.owned = owned;
    return t.sync.run();
  };
  /** First sight at 500, then an hour on the 10th and one on the 11th. */
  const played = async () => {
    await seen("2026-12-10T12:00:00Z", orchard(500));
    await seen("2026-12-10T14:00:00Z", orchard(560, "2026-12-10T13:55:00Z"));
    await seen("2026-12-11T20:00:00Z", orchard(620, "2026-12-11T19:00:00Z"));
  };
  const offers = async () => (await body(await t.api("/api/steam/untracked"))).items as { appId: number; name: string; minutes: number; days: { date: string; minutes: number }[] }[];
  const press = (what: "add" | "dismiss" | "ignore", app = APP) => t.api(`/api/steam/untracked/${app}/${what}`, { method: "POST" });
  const allGames = () => t.db.select().from(games).orderBy(asc(games.id));
  const sessions = async () => (await t.db.select().from(playSessions).orderBy(asc(playSessions.playedOn), asc(playSessions.id))).map((r) => [r.playedOn, r.minutes]);
  const kept = async () => (await t.db.select().from(meta).where(eq(meta.key, UNTRACKED_KEY)))[0]?.value as { totals: Record<string, number>; waiting: Record<string, unknown> } | undefined;
  return { ...t, f, clock, logged, seen, played, offers, press, allGames, sessions, kept };
}

describe("what gets offered", () => {
  it("starts from what it first sees, then offers 10 minutes or more on the days they were played", async () => {
    const t = await setup();
    await t.seen("2026-12-10T12:00:00Z", orchard(500));
    expect(await t.offers()).toEqual([]);
    await t.seen("2026-12-10T13:00:00Z", orchard(506, "2026-12-10T12:50:00Z"));
    expect(await t.offers()).toEqual([]);
    await t.seen("2026-12-10T14:00:00Z", orchard(560, "2026-12-10T13:55:00Z"));
    expect(await t.offers()).toEqual([{ appId: APP, name: "Quiet Orchard", minutes: 60, days: [{ date: "2026-12-10", minutes: 60 }] }]);
    await t.seen("2026-12-11T20:00:00Z", orchard(620, "2026-12-11T19:00:00Z"));
    expect(await t.offers()).toMatchObject([{ minutes: 120, days: [{ date: "2026-12-10", minutes: 60 }, { date: "2026-12-11", minutes: 60 }] }]);
    // A game that turns up later with more than there was time for: only where it starts from.
    await t.seen("2026-12-11T21:00:00Z", { ...orchard(620), 50: { name: "Tin Comet", min: 300, lastAt: "2026-12-11T20:30:00Z" } });
    expect((await t.offers()).map((o) => o.appId)).toEqual([APP]);
    expect(await t.allGames()).toEqual([]);
  });

  it("counts all of a game bought and played between two reads", async () => {
    const t = await setup();
    await t.seen("2026-12-10T12:00:00Z", orchard(500));
    // Only in the list from now on, as a free game is once it has been played.
    await t.seen("2026-12-10T13:00:00Z", { ...orchard(500), 50: { name: "Tin Comet", min: 45, lastAt: "2026-12-10T12:50:00Z" } });
    expect(await t.offers()).toEqual([{ appId: 50, name: "Tin Comet", minutes: 45, days: [{ date: "2026-12-10", minutes: 45 }] }]);
    expect(t.f.requests.some((u) => u.includes("include_played_free_games=1"))).toBe(true);
    expect((await t.press("add", 50)).status).toBe(200);
    expect(await t.sessions()).toEqual([["2026-12-10", 45]]);
    expect(await t.allGames()).toMatchObject([{ title: "Tin Comet", playedBefore: false, steamAppId: 50, steamPlaytimeMin: 45, addedOn: "2026-12-10" }]);
  });

  it("takes a game that shows up with old time for old, and adds up short first sittings", async () => {
    const t = await setup();
    await t.seen("2026-12-10T12:00:00Z", orchard(500));
    await t.seen("2026-12-10T13:00:00Z", {
      ...orchard(500),
      50: { name: "Tin Comet", min: 3000, lastAt: "2026-12-10T12:50:00Z" },
      51: { name: "Brass Atlas", min: 45, lastAt: "2026-12-10T11:00:00Z" },
      52: { name: "Salt Meadow", min: 5, lastAt: "2026-12-10T12:55:00Z" },
      // An hour passed, with 5 minutes to spare.
      53: { name: "Old Ferry", min: 65, lastAt: "2026-12-10T12:55:00Z" },
      54: { name: "Paper Harbor", min: 66, lastAt: "2026-12-10T12:55:00Z" },
    });
    expect((await t.offers()).map((o) => [o.appId, o.minutes])).toEqual([[53, 65]]);
    expect((await t.kept())!.totals).toMatchObject({ 50: 3000, 51: 45, 52: 0, 54: 66 });
    await t.seen("2026-12-10T14:00:00Z", { ...orchard(500), 52: { name: "Salt Meadow", min: 15, lastAt: "2026-12-10T13:50:00Z" } });
    expect((await t.offers()).find((o) => o.appId === 52)).toMatchObject({ minutes: 15 });
  });

  it("never counts a total that dropped, or a read that says nothing", async () => {
    const t = await setup();
    await t.seen("2026-12-10T12:00:00Z", orchard(500));
    await t.seen("2026-12-10T13:00:00Z", orchard(100));
    await t.seen("2026-12-10T14:00:00Z", orchard(500));
    await t.seen("2026-12-10T15:00:00Z", {});
    // A hidden profile: every total is 0.
    await t.seen("2026-12-10T16:00:00Z", { [APP]: { name: "Quiet Orchard", min: 0 } });
    t.f.ownedFails = 500;
    expect((await t.seen("2026-12-10T17:00:00Z", orchard(900))).playtime.lastError).toBeTruthy();
    t.f.ownedFails = undefined;
    await t.seen("2026-12-10T18:00:00Z", orchard(500));
    expect(await t.offers()).toEqual([]);
    expect((await t.kept())!.totals[APP]).toBe(500);
  });

  it("keeps nothing from a first read without any play time", async () => {
    const t = await setup();
    await t.seen("2026-12-10T12:00:00Z", { [APP]: { name: "Quiet Orchard", min: 0 } });
    expect(await t.kept()).toBeUndefined();
    await t.seen("2026-12-10T13:00:00Z", orchard(4000, "2026-12-09T13:00:00Z"));
    expect(await t.offers()).toEqual([]);
  });

  it("doesn't take old play that shows up late for new play", async () => {
    const t = await setup();
    await t.seen("2026-12-10T12:00:00Z", orchard(0));
    await t.seen("2026-12-10T13:00:00Z", orchard(900, "2025-03-01T20:00:00Z"));
    expect(await t.offers()).toEqual([]);
    await t.seen("2026-12-10T14:00:00Z", orchard(930, "2026-12-10T13:50:00Z"));
    expect(await t.offers()).toMatchObject([{ minutes: 30 }]);
  });

  it("spreads what was played while the server was away over its days, as the sync does", async () => {
    const t = await setup();
    await t.seen("2026-12-05T12:00:00Z", orchard(500));
    await t.seen("2026-12-09T12:00:00Z", orchard(500 + 26 * 60, "2026-12-09T01:00:00Z"));
    const days = splitPlayByDay(new Date("2026-12-09T01:00:00Z"), 26 * 60, "Europe/London").map((d) => ({ date: d.date, minutes: d.minutes }));
    expect(days.length).toBeGreaterThan(1);
    expect(await t.offers()).toEqual([{ appId: APP, name: "Quiet Orchard", minutes: 26 * 60, days }]);
  });

  it("leaves out games the tracker has (deleted ones too) and ignored wishlist items", async () => {
    const t = await setup();
    const library = (min: number): Fake["owned"] => ({ 31: { name: "Brass Atlas", min }, 32: { name: "Old Ferry", min }, 33: { name: "Paper Harbor: Deluxe Edition", min }, 34: { name: "Tin Comet", min }, 35: { name: "Salt Meadow", min } });
    await t.seen("2026-12-10T12:00:00Z", library(100));
    await t.add({ title: "Brass Atlas" }, { steamAppId: 31, steamPlaytimeMin: 100 });
    await t.add({ title: "Old Ferry" }, { steamAppId: 32, deletedAt: new Date() });
    await t.add({ title: "Paper Harbor" });
    await t.db.insert(steamWishlistItems).values([{ appId: 34, title: "Tin Comet", state: "ignored" }, { appId: 35, title: "Salt Meadow", state: "pending" }]);
    await t.seen("2026-12-10T14:00:00Z", library(160));
    expect((await t.offers()).map((o) => o.appId)).toEqual([35]);
    expect(Object.keys((await t.kept())!.totals).sort()).toEqual(["33", "35"]);
    const wished = async () => (await t.db.select().from(steamWishlistItems).where(eq(steamWishlistItems.appId, 35)))[0]!;
    const added = await t.press("add", 35);
    expect(added.status).toBe(200);
    expect((await wished()).state).toBe("added");
    // Undo of the add leaves it waiting again.
    expect((await t.api(`/api/activity/${(await body(added)).activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect(await wished()).toMatchObject({ state: "pending", resolvedAt: null });
  });

  it("drops an offer as soon as the game is added some other way", async () => {
    const t = await setup();
    await t.played();
    await t.add({ title: "Quiet Orchard" });
    expect(await t.offers()).toEqual([]);
    expect((await t.press("add")).status).toBe(409);
    expect(await t.allGames()).toHaveLength(1);
  });

  it("forgets the offer a day after the game is found in the tracker", async () => {
    const t = await setup();
    await t.played();
    await t.add({ title: "Quiet Orchard" });
    await t.seen("2026-12-11T22:00:00Z", orchard(620));
    expect((await t.kept())!.totals[APP]).toBeUndefined();
    expect((await t.kept())!.waiting[APP]).toBeDefined();
    await t.seen("2026-12-13T12:00:00Z", orchard(620));
    expect((await t.kept())!.waiting[APP]).toBeUndefined();
  });

  it("is updated by a one-game sync too", async () => {
    const t = await setup();
    const g = await t.add({ title: "Brass Atlas" }, { steamAppId: 31, steamPlaytimeMin: 100 });
    await t.seen("2026-12-10T12:00:00Z", orchard(500));
    t.clock.now = new Date("2026-12-10T13:00:00Z");
    t.f.owned = orchard(540, "2026-12-10T12:55:00Z");
    await t.sync.syncGame(g.id);
    expect(await t.offers()).toMatchObject([{ minutes: 40 }]);
  });

  it("leaves a sync that worked as it was when noting them fails, for all games and for one", async () => {
    const t = await setup();
    await t.setMode("auto");
    const g = await t.add({ title: "Brass Atlas" }, { steamAppId: 31, steamPlaytimeMin: 100 });
    // Nothing can be written for the games that aren't tracked.
    await t.db.execute(sql`alter table meta add constraint no_untracked check (key <> 'steam_untracked')`);
    const library = (min: number, lastAt: string): Fake["owned"] => ({ ...orchard(500), 31: { name: "Brass Atlas", min, lastAt } });
    const status = await t.seen("2026-12-10T12:00:00Z", library(130, "2026-12-10T11:50:00Z"));
    expect(status.playtime).toMatchObject({ lastError: null, addedMin: 30 });
    t.clock.now = new Date("2026-12-10T13:00:00Z");
    t.f.owned = library(160, "2026-12-10T12:55:00Z");
    const one = await t.sync.syncGame(g.id);
    expect(one).toMatchObject({ state: "added", addedMin: 30, message: null, activityId: expect.any(Number) });
    // Said once each time, by the database's reason rather than with what was being written.
    const mine = t.logged.filter((line) => line.includes("games that aren't tracked"));
    expect(mine).toHaveLength(2);
    for (const line of mine) expect(line).toContain("no_untracked");
    expect(mine.join()).not.toContain("totals");
    expect(t.logged.join()).not.toContain(KEY);
  });

  it("counts the same play once when syncs run at the same time", async () => {
    const t = await setup();
    const g = await t.add({ title: "Brass Atlas" }, { steamAppId: 31, steamPlaytimeMin: 100 });
    await t.seen("2026-12-10T12:00:00Z", orchard(500));
    t.clock.now = new Date("2026-12-10T13:00:00Z");
    t.f.owned = orchard(540, "2026-12-10T12:55:00Z");
    await Promise.all([t.sync.run(), t.sync.run(), t.sync.syncGame(g.id), t.sync.syncGame(g.id)]);
    expect(await t.offers()).toMatchObject([{ minutes: 40, days: [{ minutes: 40 }] }]);
  });
});

describe("Add it", () => {
  it("adds the game, starts it and puts the time on its days, with one Undo that brings the offer back", async () => {
    const t = await setup();
    await t.played();
    const offer = await t.offers();
    const res = await t.press("add");
    expect(res.status).toBe(200);
    const { result, activityId } = await body(res);
    expect(result).toMatchObject({ title: "Quiet Orchard", status: "playing", owned: true, playedBefore: true, steamAppId: APP, steamPlaytimeMin: 620, addedOn: "2026-12-10" });
    // It was played before, so the 500 minutes from then are on the clock and the run is the 2 hours added since.
    expect(await t.db.select().from(playthroughs)).toMatchObject([{ active: true, startedOn: "2026-12-10", clockStartMin: 500, playedMin: 620, lastPlayedOn: "2026-12-11" }]);
    expect(await t.sessions()).toEqual([["2026-12-10", 60], ["2026-12-11", 60]]);
    expect((await t.db.select().from(activity).where(eq(activity.id, activityId)))[0]!.summary).toBe("Added Quiet Orchard and started playing it, with 2h 00m from Steam");
    expect(await t.offers()).toEqual([]);

    expect((await t.api(`/api/activity/${activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect(await t.allGames()).toEqual([]);
    expect(await t.sessions()).toEqual([]);
    expect(await t.offers()).toEqual(offer);
    // A sync in between keeps it on offer.
    await t.seen("2026-12-11T21:00:00Z", orchard(620, "2026-12-11T19:00:00Z"));
    expect(await t.offers()).toEqual(offer);
  });

  it("then syncs like any tracked game: only what was played since", async () => {
    const t = await setup();
    await t.played();
    await t.press("add");
    await t.seen("2026-12-11T22:00:00Z", orchard(650, "2026-12-11T21:50:00Z"));
    expect(await t.sessions()).toEqual([["2026-12-10", 60], ["2026-12-11", 90]]);
    expect((await t.db.select().from(playthroughs))[0]).toMatchObject({ clockStartMin: 500, playedMin: 650 });
    expect(await t.offers()).toEqual([]);
  });

  it("makes one game when pressed twice", async () => {
    const t = await setup();
    await t.played();
    const both = await Promise.all([t.press("add"), t.press("add")]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await t.press("add")).status).toBe(409);
    expect(await t.allGames()).toHaveLength(1);
    expect(await t.db.select().from(playthroughs)).toHaveLength(1);
  });

  it("says so when there is nothing to add", async () => {
    const t = await setup();
    for (const what of ["add", "dismiss", "ignore"] as const) expect((await t.press(what, 999)).status).toBe(409);
    expect(await t.allGames()).toEqual([]);
  });
});

describe("Not now and Never", () => {
  it("Not now is quiet for 30 days, and that time is never offered", async () => {
    const t = await setup();
    await t.played();
    await dismissUntracked(t.db, APP, new Date("2026-12-11T21:00:00Z"));
    expect(await t.offers()).toEqual([]);
    await t.seen("2026-12-20T12:00:00Z", orchard(700, "2026-12-20T11:00:00Z"));
    expect(await t.offers()).toEqual([]);
    await t.seen("2027-01-15T12:00:00Z", orchard(745, "2027-01-15T11:00:00Z"));
    expect(await t.offers()).toMatchObject([{ minutes: 45 }]);
  });

  it("Never for this game joins the ignored list", async () => {
    const t = await setup();
    await t.played();
    expect((await t.press("ignore")).status).toBe(200);
    expect(await t.offers()).toEqual([]);
    expect(await t.db.select().from(steamWishlistItems)).toMatchObject([{ appId: APP, title: "Quiet Orchard", state: "ignored" }]);
    for (const what of ["add", "dismiss", "ignore"] as const) expect((await t.press(what)).status).toBe(409);
    await t.seen("2026-12-20T12:00:00Z", orchard(900, "2026-12-20T11:00:00Z"));
    expect(await t.offers()).toEqual([]);
    expect((await t.kept())!.waiting[APP]).toBeDefined();
    await t.seen("2026-12-21T13:00:00Z", orchard(930, "2026-12-21T12:00:00Z"));
    expect((await t.kept())!.waiting[APP]).toBeUndefined();
    expect(await t.offers()).toEqual([]);
  });

  it("Never has Undo, which brings the offer back, also after a sync", async () => {
    const t = await setup();
    await t.played();
    const offer = await t.offers();
    const { result, activityId } = await body(await t.press("ignore"));
    expect(result).toEqual({ appId: APP });
    expect((await t.db.select().from(activity).where(eq(activity.id, activityId)))[0]!.summary).toBe("Stopped offering Quiet Orchard");
    await t.seen("2026-12-11T21:00:00Z", orchard(620, "2026-12-11T19:00:00Z"));
    expect((await t.api(`/api/activity/${activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect(await t.db.select().from(steamWishlistItems)).toEqual([]);
    expect(await t.offers()).toEqual(offer);
    await t.seen("2026-12-11T22:00:00Z", orchard(640, "2026-12-11T21:50:00Z"));
    expect(await t.offers()).toMatchObject([{ minutes: 140 }]);
    expect((await t.press("add")).status).toBe(200);
  });

  it("Undo of Never leaves a waiting wishlist item waiting", async () => {
    const t = await setup();
    await t.played();
    await t.db.insert(steamWishlistItems).values({ appId: APP, title: "Quiet Orchard", addedOn: "2026-10-01" });
    const before = await t.db.select().from(steamWishlistItems);
    const { activityId } = await body(await t.press("ignore"));
    expect((await t.api(`/api/activity/${activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect(await t.db.select().from(steamWishlistItems)).toEqual(before);
    expect(await t.offers()).toHaveLength(1);
  });

  it("Not now through the API", async () => {
    const t = await setup();
    await t.played();
    expect((await t.press("dismiss")).status).toBe(204);
    expect(await t.offers()).toEqual([]);
  });
});

describe("the totals that are kept", () => {
  it("are dropped while Steam play time is off, and nothing from then is offered", async () => {
    const t = await setup();
    await t.played();
    await t.setMode("off");
    expect(await t.offers()).toEqual([]);
    await t.seen("2026-12-11T22:00:00Z", orchard(700, "2026-12-11T21:50:00Z"));
    expect(await t.kept()).toBeUndefined();
    await t.setMode("ask");
    await t.seen("2026-12-11T23:00:00Z", orchard(750, "2026-12-11T22:50:00Z"));
    expect(await t.offers()).toEqual([]);
  });

  it.each([{ v: 0, totals: { [APP]: 1 } }, "broken", { v: 1, readAt: "yesterday", totals: {}, waiting: {}, quiet: {} }])("read as first sight when damaged: %j", async (value) => {
    const t = await setup();
    await t.db.insert(meta).values({ key: UNTRACKED_KEY, value });
    const status = await t.seen("2026-12-10T12:00:00Z", orchard(500));
    expect(status.playtime.lastError).toBeNull();
    expect(await t.offers()).toEqual([]);
    expect((await t.kept())!.totals[APP]).toBe(500);
  });

  it("aren't in a backup, and a restore or Start fresh forgets them", async () => {
    const t = await setup();
    await t.played();
    const backup = await (await t.api("/api/backup")).text();
    expect(backup).not.toContain("Quiet Orchard");

    expect((await t.api("/api/restore", { method: "POST", json: JSON.parse(backup) })).status).toBe(200);
    expect(await t.kept()).toBeUndefined();
    // The first read again, so even a game that would fit "bought since the last read" is only noted.
    await t.seen("2026-12-12T11:00:00Z", { ...orchard(2000, "2026-12-12T10:00:00Z"), 50: { name: "Tin Comet", min: 45, lastAt: "2026-12-12T10:50:00Z" } });
    expect(await t.offers()).toEqual([]);

    await t.seen("2026-12-12T12:00:00Z", orchard(2030, "2026-12-12T11:55:00Z"));
    expect(await t.offers()).toHaveLength(1);
    await resetAllData(t.db, "ui");
    expect(await t.kept()).toBeUndefined();
    expect(await t.offers()).toEqual([]);
  });
});
