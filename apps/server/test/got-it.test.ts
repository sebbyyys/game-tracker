/**
 * `addedOn` is the day you got a game; on the wishlist, the day you wanted it. Made-up games only; "today" is 2026-12-12.
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listActivity, undo } from "../src/activity.ts";
import { type Db, type DbHandle } from "../src/db/client.ts";
import { activity, completions, games, playthroughs } from "../src/db/schema.ts";
import { mergeGames } from "../src/services/merge.ts";
import { bulkUpdateGames, createGame, getGame, startPlaying, updateGame } from "../src/services/index.ts";
import { testDb } from "./helpers.ts";
import { setupSync } from "./steam-helpers.ts";

const today = "2026-12-12";
let h: DbHandle;
let db: Db;

beforeEach(async () => {
  h = await testDb();
  db = h.db;
});
afterEach(async () => {
  await h.close();
});

const game = async (title: string, more: Record<string, unknown> = {}) => (await createGame(db, { title, ...more }, "ui")).result;
const wish = (title: string, addedOn: string | null = "2026-01-03") => game(title, { owned: false, addedOn });
const now = async (id: number) => {
  const g = (await getGame(db, id)).game;
  return { owned: g.owned, addedOn: g.addedOn };
};
/** A play-through begun on `startedOn` that was shelved, leaving the game in the backlog. */
const run = async (gameId: number, startedOn: string) => db.insert(playthroughs).values({ gameId, startedOn, active: false });
const complete = async (gameId: number, completedOn: string) => {
  await db.insert(completions).values({ gameId, completedOn });
  await db.update(games).set({ status: "completed" }).where(eq(games.id, gameId));
};
const summaryOf = async (id: number) => (await listActivity(db, {})).find((i) => i.id === id)!.summary;
const back = async (id: number) => (await undo(db, id, "ui")).result.message;

describe("a wishlist game that becomes owned", () => {
  it("is got today, with the wished-for day in the log, and Undo puts both back", async () => {
    const g = await wish("Zz Lantern");
    const { activityId, result } = await updateGame(db, g.id, { owned: true }, "ui", today);
    expect(result).toMatchObject({ owned: true, addedOn: today });
    expect(await summaryOf(activityId)).toBe("Marked Zz Lantern as owned (on the wishlist since 3 Jan 2026)");
    expect(await back(activityId)).toBe("Undone. Zz Lantern is marked as not owned again.");
    expect(await now(g.id)).toEqual({ owned: false, addedOn: "2026-01-03" });
  });

  it("says nothing about the wishlist when there was no date, or it was today", async () => {
    for (const [title, date] of [["Zz Undated", null], ["Zz Today", today]] as const) {
      const g = await wish(title, date);
      const { activityId } = await updateGame(db, g.id, { owned: true }, "ui", today);
      expect(await now(g.id)).toEqual({ owned: true, addedOn: today });
      expect(await summaryOf(activityId)).toBe(`Marked ${title} as owned`);
      expect(await back(activityId)).toBe(`Undone. ${title} is marked as not owned again.`);
      expect(await now(g.id)).toEqual({ owned: false, addedOn: date });
    }
  });

  it("keeps a date sent with the same change", async () => {
    const g = await wish("Zz Kept");
    const { activityId } = await updateGame(db, g.id, { owned: true, addedOn: "2026-06-06" }, "ui", today);
    expect(await now(g.id)).toEqual({ owned: true, addedOn: "2026-06-06" });
    await back(activityId);
    const same = await updateGame(db, g.id, { owned: true, addedOn: "2026-01-03" }, "ui", today);
    expect(await now(g.id)).toEqual({ owned: true, addedOn: "2026-01-03" });
    expect(await summaryOf(same.activityId)).toBe("Marked Zz Kept as owned");
  });

  it("leaves the date alone on the way back", async () => {
    const g = await game("Zz Shelf", { addedOn: "2025-02-02" });
    await updateGame(db, g.id, { owned: false }, "ui", today);
    expect(await now(g.id)).toEqual({ owned: false, addedOn: "2025-02-02" });
  });

  it("takes the first play of a backlog game, when it was played before", async () => {
    const g = await wish("Zz Tried", "2026-03-03");
    await run(g.id, "2026-02-02");
    const { activityId } = await updateGame(db, g.id, { owned: true }, "ui", today);
    expect(await now(g.id)).toEqual({ owned: true, addedOn: "2026-02-02" });
    expect(await summaryOf(activityId)).toBe("Marked Zz Tried as owned (on the wishlist since 3 Mar 2026)");
  });

  it("works in bulk, keeping the count in the log", async () => {
    const a = await wish("Zz First");
    const b = await wish("Zz Second", null);
    const c = await game("Zz Third", { addedOn: "2025-02-02" });
    const many = await bulkUpdateGames(db, [a.id, b.id, c.id], { owned: true }, "ui", today);
    expect([await now(a.id), await now(b.id), await now(c.id)].map((x) => x.addedOn)).toEqual([today, today, "2025-02-02"]);
    expect(await summaryOf(many.activityId)).toBe("Marked 3 games as owned");
    await back(many.activityId);
    expect([await now(a.id), await now(b.id), await now(c.id)]).toEqual([
      { owned: false, addedOn: "2026-01-03" },
      { owned: false, addedOn: null },
      { owned: true, addedOn: "2025-02-02" },
    ]);

    const one = await bulkUpdateGames(db, [a.id], { owned: true }, "ui", today);
    expect(await summaryOf(one.activityId)).toBe("Marked Zz First as owned (on the wishlist since 3 Jan 2026)");
    expect(await back(one.activityId)).toBe("Undone. Zz First is marked as not owned again.");
    expect(await now(a.id)).toEqual({ owned: false, addedOn: "2026-01-03" });
  });

  /**
   * Wishlisted, then started or finished before it was owned. `empty` had no date and `early` one from before the first
   * play: both take that day. `late` was wanted after it, so its date is not pulled about.
   */
  const startedThenOwned = async (status: "playing" | "completed", title: string) => {
    const of = async (name: string, addedOn: string | null) => {
      const g = await wish(`Zz ${title} ${name}`, addedOn);
      if (status === "playing") await startPlaying(db, g.id, { target: "Main", today: "2026-03-10" }, "ui");
      else await complete(g.id, "2026-03-10");
      return g.id;
    };
    return { empty: await of("empty", null), early: await of("early", "2026-01-03"), late: await of("late", "2026-05-05") };
  };
  const before = { empty: { owned: false, addedOn: null }, early: { owned: false, addedOn: "2026-01-03" }, late: { owned: false, addedOn: "2026-05-05" } };
  const after = { empty: { owned: true, addedOn: "2026-03-10" }, early: { owned: true, addedOn: "2026-03-10" }, late: { owned: true, addedOn: "2026-05-05" } };
  const all = async (ids: Record<keyof typeof before, number>) => ({ empty: await now(ids.empty), early: await now(ids.early), late: await now(ids.late) });

  for (const status of ["playing", "completed"] as const) {
    it(`dates a ${status} game from its first play, never pulling a later date back, one at a time`, async () => {
      const ids = await startedThenOwned(status, "One");
      expect(await all(ids)).toEqual(before);
      const done = [];
      for (const id of [ids.empty, ids.early, ids.late]) done.push((await updateGame(db, id, { owned: true }, "ui", today)).activityId);
      expect(await all(ids)).toEqual(after);
      expect(await summaryOf(done[1]!)).toBe("Marked Zz One early as owned (on the wishlist since 3 Jan 2026)");
      expect(await summaryOf(done[2]!)).toBe("Marked Zz One late as owned");
      expect(await back(done[1]!)).toBe("Undone. Zz One early is marked as not owned again.");
      expect(await now(ids.early)).toEqual(before.early);
    });

    it(`does the same for ${status} games in bulk, with one Undo`, async () => {
      const ids = await startedThenOwned(status, "Many");
      const many = await bulkUpdateGames(db, Object.values(ids), { owned: true }, "ui", today);
      expect(await all(ids)).toEqual(after);
      expect(await summaryOf(many.activityId)).toBe("Marked 3 games as owned");
      await back(many.activityId);
      expect(await all(ids)).toEqual(before);
      const one = await bulkUpdateGames(db, [ids.early], { owned: true }, "ui", today);
      expect(await summaryOf(one.activityId)).toBe("Marked Zz Many early as owned (on the wishlist since 3 Jan 2026)");
    });
  }

  it("uses today for a finished game with no dates at all", async () => {
    const g = await wish("Zz Somewhen");
    await db.update(games).set({ status: "completed" }).where(eq(games.id, g.id));
    await updateGame(db, g.id, { owned: true }, "ui", today);
    expect(await now(g.id)).toEqual({ owned: true, addedOn: today });
  });

  it("takes the owned copy's date in a merge, even an empty one; never a wishlist date for an owned game", async () => {
    const keep = await wish("Zz Twin");
    const drop = await game("Zz Twin copy", { addedOn: "2025-11-01" });
    const m = await mergeGames(db, keep.id, drop.id, "ui");
    expect(await now(keep.id)).toEqual({ owned: true, addedOn: "2025-11-01" });
    expect(await summaryOf(m.activityId)).toBe("Merged Zz Twin copy into Zz Twin (on the wishlist since 3 Jan 2026)");
    await undo(db, m.activityId, "ui");
    expect(await now(keep.id)).toEqual({ owned: false, addedOn: "2026-01-03" });

    // The owned copy has no date: unknown, not today.
    const undated = await game("Zz Twin other");
    const n = await mergeGames(db, keep.id, undated.id, "ui");
    expect(await now(keep.id)).toEqual({ owned: true, addedOn: null });
    expect(await summaryOf(n.activityId)).toBe("Merged Zz Twin other into Zz Twin (on the wishlist since 3 Jan 2026)");
    await undo(db, n.activityId, "ui");
    expect(await now(keep.id)).toEqual({ owned: false, addedOn: "2026-01-03" });

    const owned = await game("Zz Pair");
    const wanted = await wish("Zz Pair copy");
    await mergeGames(db, owned.id, wanted.id, "ui");
    expect(await now(owned.id)).toEqual({ owned: true, addedOn: null });
  });
});

describe("over the API", () => {
  it("leaves a game created without a date without one", async () => {
    const t = await setupSync({ requests: [], owned: {}, wishlist: [], store: {} });
    const g = await t.add({ title: "Zz Plain" });
    expect((await t.row(g.id)).addedOn).toBeNull();
    const w = await t.add({ title: "Zz Wanted", owned: false, addedOn: "2026-02-02" });
    await t.api(`/api/games/${w.id}`, { method: "PATCH", json: { owned: true } });
    expect((await t.row(w.id)).addedOn).toBe(today);
    await t.close();
  });

  it("dates a wishlist game that turns up in your Steam library, in the same Undo", async () => {
    const t = await setupSync({ requests: [], owned: { 30: { name: "Zz Found", min: 0 }, 31: { name: "Zz Had", min: 0 } }, wishlist: [], store: {} });
    const w = await t.add({ title: "Zz Found", owned: false, addedOn: "2026-01-03" }, { steamAppId: 30 });
    const o = await t.add({ title: "Zz Had", addedOn: "2025-05-05" }, { steamAppId: 31 });
    await t.sync.run();
    expect(await t.row(w.id)).toMatchObject({ owned: true, addedOn: today });
    expect((await t.row(o.id)).addedOn).toBe("2025-05-05");
    const [act] = await t.db.select().from(activity).where(eq(activity.action, "steam.playtime"));
    expect(act!.summary).toContain("1 now owned (Zz Found, on the wishlist since 3 Jan 2026)");
    expect((await t.api(`/api/activity/${act!.id}/undo`, { method: "POST" })).status).toBe(200);
    expect(await t.db.select().from(games).where(eq(games.id, w.id))).toMatchObject([{ owned: false, addedOn: "2026-01-03" }]);
    await t.close();
  });

  it("dates the started and finished ones from their first play in the sync, in the same Undo", async () => {
    const names = ["Zz Playing early", "Zz Playing late", "Zz Done early", "Zz Done late"];
    const owned = Object.fromEntries(names.map((name, i) => [40 + i, { name, min: 0 }]));
    const t = await setupSync({ requests: [], owned, wishlist: [], store: {} });
    const ids: number[] = [];
    for (const [i, title] of names.entries()) {
      const g = await t.add({ title, owned: false, addedOn: i % 2 ? "2026-05-05" : "2026-01-03" }, { steamAppId: 40 + i });
      if (i < 2) await startPlaying(t.db, g.id, { target: "Main", today: "2026-03-10" }, "ui");
      else {
        await t.db.insert(completions).values({ gameId: g.id, completedOn: "2026-03-10" });
        await t.db.update(games).set({ status: "completed" }).where(eq(games.id, g.id));
      }
      ids.push(g.id);
    }
    const dates = async () => Promise.all(ids.map(async (id) => (await t.row(id)).addedOn));
    await t.sync.run();
    expect(await dates()).toEqual(["2026-03-10", "2026-05-05", "2026-03-10", "2026-05-05"]);
    const [act] = await t.db.select().from(activity).where(eq(activity.action, "steam.playtime"));
    expect(act!.summary).toContain("4 now owned (Zz Playing early, on the wishlist since 3 Jan 2026; Zz Done early, on the wishlist since 3 Jan 2026)");
    expect((await t.api(`/api/activity/${act!.id}/undo`, { method: "POST" })).status).toBe(200);
    expect(await dates()).toEqual(["2026-01-03", "2026-05-05", "2026-01-03", "2026-05-05"]);
    await t.close();
  });
});
