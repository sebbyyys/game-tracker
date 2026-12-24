/**
 * `addedOn` is the day you got a game; on the wishlist, the day you wanted it. Made-up games only; "today" is 2026-12-12.
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listActivity, undo } from "../src/activity.ts";
import { type Db, type DbHandle } from "../src/db/client.ts";
import { activity, games } from "../src/db/schema.ts";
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

  it("leaves the date alone on the way back, and for games that aren't on the wishlist", async () => {
    const g = await game("Zz Shelf", { addedOn: "2025-02-02" });
    await updateGame(db, g.id, { owned: false }, "ui", today);
    expect(await now(g.id)).toEqual({ owned: false, addedOn: "2025-02-02" });

    // Started before it was marked as owned: it has left the wishlist, so its date stays.
    const w = await wish("Zz Borrowed");
    await startPlaying(db, w.id, { target: "Main", today }, "ui");
    expect(await now(w.id)).toEqual({ owned: false, addedOn: "2026-01-03" });
    await updateGame(db, w.id, { owned: true }, "ui", today);
    expect(await now(w.id)).toEqual({ owned: true, addedOn: "2026-01-03" });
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

  it("takes the owned copy's date in a merge, else today; never a wishlist date for an owned game", async () => {
    const keep = await wish("Zz Twin");
    const drop = await game("Zz Twin copy", { addedOn: "2025-11-01" });
    const m = await mergeGames(db, keep.id, drop.id, "ui", { today });
    expect(await now(keep.id)).toEqual({ owned: true, addedOn: "2025-11-01" });
    expect(await summaryOf(m.activityId)).toBe("Merged Zz Twin copy into Zz Twin (on the wishlist since 3 Jan 2026)");
    await undo(db, m.activityId, "ui");
    expect(await now(keep.id)).toEqual({ owned: false, addedOn: "2026-01-03" });

    const undated = await game("Zz Twin other");
    await mergeGames(db, keep.id, undated.id, "ui", { today });
    expect(await now(keep.id)).toEqual({ owned: true, addedOn: today });

    const owned = await game("Zz Pair");
    const wanted = await wish("Zz Pair copy");
    await mergeGames(db, owned.id, wanted.id, "ui", { today });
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
});
