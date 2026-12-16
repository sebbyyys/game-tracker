import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import { games } from "../src/db/schema.ts";
import { testApp } from "./app-helpers.ts";

const opened: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const o of opened.splice(0)) await o.close();
});
const j = async (r: Response) => (await r.json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any

async function setup() {
  const t = await testApp();
  opened.push(t);
  const mk = async (title: string, extra: Record<string, unknown> = {}) => (await j(await t.api("/api/games", { method: "POST", json: { title, ...extra } }))).result;
  return { ...t, mk };
}

describe("ongoing fields in the API", () => {
  it("new games default to not ongoing with no hint, and PATCH sets ongoing and ongoingReviewed (undoable)", async () => {
    const { api, mk } = await setup();
    const g = await mk("Overwatch");
    expect(g).toMatchObject({ ongoing: false, ongoingHint: null, ongoingReviewed: false, earlyAccess: null, releaseNote: null });
    const r = await j(await api(`/api/games/${g.id}`, { method: "PATCH", json: { ongoing: true, ongoingReviewed: true } }));
    expect(r.result).toMatchObject({ ongoing: true, ongoingReviewed: true });
    const detail = await j(await api(`/api/games/${g.id}`));
    expect(detail.game ?? detail).toMatchObject({ ongoing: true });
    await api(`/api/activity/${r.activityId}/undo`, { method: "POST" });
    expect((await j(await api(`/api/games/${g.id}`))).game).toMatchObject({ ongoing: false, ongoingReviewed: false });
  });

  it("bulk edit accepts ongoing", async () => {
    const { api, mk } = await setup();
    const a = await mk("A");
    const b = await mk("B");
    const r = await j(await api("/api/games/bulk", { method: "POST", json: { ids: [a.id, b.id], patch: { ongoing: true } } }));
    expect(r.result.map((g: { ongoing: boolean }) => g.ongoing)).toEqual([true, true]);
    await api(`/api/activity/${r.activityId}/undo`, { method: "POST" });
    expect((await j(await api("/api/games"))).every((g: { ongoing: boolean }) => !g.ongoing)).toBe(true);
  });

  it("suggestOngoing=1 lists games with an unreviewed hint that are not ongoing", async () => {
    const { api, db, mk } = await setup();
    const a = await mk("Hinted");
    const b = await mk("Reviewed");
    const c = await mk("Marked");
    await mk("Plain");
    await db.update(games).set({ ongoingHint: "Online PvP" }).where(eq(games.id, a.id));
    await db.update(games).set({ ongoingHint: "Online PvP", ongoingReviewed: true }).where(eq(games.id, b.id));
    await db.update(games).set({ ongoingHint: "Online PvP", ongoing: true }).where(eq(games.id, c.id));
    const list = await j(await api("/api/games?suggestOngoing=1"));
    expect(list.map((g: { title: string }) => g.title)).toEqual(["Hinted"]);
    expect(list[0].ongoingHint).toBe("Online PvP");
  });

  it("wishlist items and table rows carry the new fields", async () => {
    const { api, db, mk } = await setup();
    const w = await mk("Soon", { owned: false });
    await db.update(games).set({ releaseNote: "Q2 2027", earlyAccess: true }).where(eq(games.id, w.id));
    const items = (await j(await api("/api/wishlist"))).items;
    expect(items[0]).toMatchObject({ releaseNote: "Q2 2027", earlyAccess: true, ongoing: false, ongoingHint: null, ongoingReviewed: false });
    const backlog = await j(await api("/api/views/backlog"));
    expect(backlog.rows[0].game).toMatchObject({ ongoing: false, ongoingHint: null, earlyAccess: true, releaseNote: "Q2 2027" });
  });

  it("backups round-trip the new columns and older backups restore with defaults", async () => {
    const { db, mk } = await setup();
    const g = await mk("Marvel Rivals");
    await db.update(games).set({ ongoing: true, ongoingHint: "Free to play, Online PvP", ongoingReviewed: true, earlyAccess: false, releaseNote: "2027", steamExtrasCheckedAt: new Date("2026-12-01T00:00:00Z") }).where(eq(games.id, g.id));
    const b = await exportBackup(db);
    expect(b.games[0]).toMatchObject({ ongoing: true, ongoingHint: "Free to play, Online PvP", ongoingReviewed: true, earlyAccess: false, releaseNote: "2027" });
    const old = JSON.parse(JSON.stringify(b)) as { games: Record<string, unknown>[] };
    for (const row of old.games) for (const k of ["ongoing", "ongoingHint", "ongoingReviewed", "earlyAccess", "releaseNote", "steamExtrasCheckedAt"]) delete row[k];
    await restoreBackup(db, old, "ui");
    const [row] = await db.select().from(games);
    expect(row).toMatchObject({ ongoing: false, ongoingHint: null, ongoingReviewed: false, earlyAccess: null, releaseNote: null, steamExtrasCheckedAt: null });
  });
});
