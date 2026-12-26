import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { achievements } from "../src/db/schema.ts";
import { createGame, deleteGame } from "../src/services/index.ts";
import { testApp } from "./app-helpers.ts";

type T = Awaited<ReturnType<typeof testApp>>;
type Err = { error: { code: string; message: string } };
let t: T;

beforeEach(async () => {
  t = await testApp();
});
afterEach(async () => {
  await t.close();
});

const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("achievements API", () => {
  it("refuses an unlock date in the future, and still edits an older row that has one", async () => {
    const g = (await createGame(t.db, { title: "Zz Early Bird" }, "ui")).result;
    const future = { status: "Unlocked", unlockedOn: "2026-12-13" };
    const message = "An achievement can't be unlocked in the future.";

    const created = await t.api("/api/achievements", { method: "POST", json: { gameId: g.id, name: "Zz Soon", ...future } });
    expect(created.status).toBe(400);
    expect((await body<Err>(created)).error.message).toBe(message);

    const made = await body(await t.api("/api/achievements", { method: "POST", json: { gameId: g.id, name: "Zz Today", status: "Unlocked", unlockedOn: "2026-12-12" } }));
    const patched = await t.api(`/api/achievements/${made.result.id}`, { method: "PATCH", json: future });
    expect(patched.status).toBe(400);
    expect((await body<Err>(patched)).error.message).toBe(message);

    const listed = await t.api(`/api/games/${g.id}/achievements/import`, {
      method: "POST",
      json: { rows: [{ name: "Zz Fine", unlockedOn: "2026-12-12" }, { name: "Zz Later", unlockedOn: "2026-12-13" }] },
    });
    expect(listed.status).toBe(400);
    expect((await body<Err>(listed)).error.message).toBe(`${message} Check "Zz Later".`);
    expect(await body(await t.api(`/api/achievements?gameId=${g.id}`))).toHaveLength(1); // nothing of the list was added

    // A row that already carries a later date (from a restore, say) can still be edited, the date sent along unchanged.
    await t.db.update(achievements).set({ unlockedOn: "2027-01-01" }).where(eq(achievements.id, made.result.id));
    const noted = await t.api(`/api/achievements/${made.result.id}`, { method: "PATCH", json: { notes: "Zz", unlockedOn: "2027-01-01" } });
    expect(noted.status).toBe(200);
    expect((await body(noted)).result).toMatchObject({ notes: "Zz", unlockedOn: "2027-01-01" });
  });

  it("creates, lists, edits and deletes achievements", async () => {
    const g = (await createGame(t.db, { title: "Hollow Knight" }, "ui")).result;

    const created = await t.api("/api/achievements", {
      method: "POST",
      json: { gameId: g.id, name: "  Steel Soul ", rarityPct: 2.5, description: "Beat Steel Soul mode" },
    });
    expect(created.status).toBe(201);
    const c = await body(created);
    expect(c.activityId).toEqual(expect.any(Number));
    expect(c.result).toMatchObject({ gameId: g.id, name: "Steel Soul", type: "Base", status: "Locked", rarityPct: 2.5, unlockedOn: null });

    const list = await body(await t.api(`/api/achievements?gameId=${g.id}`));
    expect(list).toHaveLength(1);
    expect(await body(await t.api("/api/achievements"))).toHaveLength(1);

    const patched = await t.api(`/api/achievements/${c.result.id}`, {
      method: "PATCH",
      json: { status: "Unlocked", unlockedOn: "2026-12-10", notes: "finally" },
    });
    expect(patched.status).toBe(200);
    expect((await body(patched)).result).toMatchObject({ status: "Unlocked", unlockedOn: "2026-12-10", notes: "finally" });

    const del = await t.api(`/api/achievements/${c.result.id}`, { method: "DELETE" });
    expect(del.status).toBe(200);
    expect(await body(await t.api(`/api/achievements?gameId=${g.id}`))).toEqual([]);
  });

  it("validates input with plain messages", async () => {
    const g = (await createGame(t.db, { title: "Celeste" }, "ui")).result;
    const cases: [unknown, RegExp][] = [
      [{ gameId: g.id }, /name is missing/i],
      [{ gameId: g.id, name: "   " }, /Name can't be empty/],
      [{ gameId: g.id, name: "A", status: "Done" }, /status must be one of: Unlocked, Locked/],
      [{ gameId: g.id, name: "A", unlockedOn: "12/10/2026" }, /yyyy-mm-dd/],
      [{ gameId: g.id, name: "A", rarityPct: 150 }, /at most 100/],
    ];
    for (const [json, msg] of cases) {
      const r = await t.api("/api/achievements", { method: "POST", json });
      expect(r.status, JSON.stringify(json)).toBe(400);
      const e = await body<Err>(r);
      expect(e.error.code).toBe("validation");
      expect(e.error.message).toMatch(msg);
    }
    const badPatch = await t.api("/api/achievements/1", { method: "PATCH", json: { type: "Platinum" } });
    expect(badPatch.status).toBe(400);
  });

  it("returns 404 for missing games and achievements", async () => {
    const r1 = await t.api("/api/achievements", { method: "POST", json: { gameId: 999, name: "X" } });
    expect(r1.status).toBe(404);
    expect((await body<Err>(r1)).error.message).toMatch(/game doesn't exist/);
    expect((await t.api("/api/achievements?gameId=999")).status).toBe(404);
    expect((await t.api("/api/achievements/999", { method: "PATCH", json: { name: "Y" } })).status).toBe(404);
    expect((await t.api("/api/achievements/999", { method: "DELETE" })).status).toBe(404);
  });

  it("summarises progress per game, sorted by title, with rare counts", async () => {
    const z = (await createGame(t.db, { title: "Zelda" }, "ui")).result;
    const a = (await createGame(t.db, { title: "Alan Wake 2" }, "ui")).result;
    const gone = (await createGame(t.db, { title: "Deleted Game" }, "ui")).result;
    const add = (gameId: number, name: string, extra: object = {}) =>
      t.api("/api/achievements", { method: "POST", json: { gameId, name, ...extra } });
    await add(z.id, "One", { status: "Unlocked", rarityPct: 3 });
    await add(z.id, "Two", { rarityPct: 4.9 });
    await add(z.id, "Three", { rarityPct: 50 });
    await add(a.id, "Only", { status: "Unlocked" });
    await add(gone.id, "Ghost");
    await deleteGame(t.db, gone.id, "ui");

    const r = await t.api("/api/achievements/summary");
    expect(r.status).toBe(200);
    expect(await body(r)).toEqual([
      { gameId: a.id, title: "Alan Wake 2", total: 1, unlocked: 1, pct: 1, complete: true, rareCount: 0 },
      { gameId: z.id, title: "Zelda", total: 3, unlocked: 1, pct: 1 / 3, complete: false, rareCount: 2 },
    ]);
  });
});
