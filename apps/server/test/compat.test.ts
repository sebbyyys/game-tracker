import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { titleKey } from "@gt/core";
import type { Db, DbHandle } from "../src/db/client.ts";
import { games } from "../src/db/schema.ts";
import { CompatBusyError, CompatChecker, CompatOffError, parseDeck, parseTier, registerCompat } from "../src/enrich/compat.ts";
import { HttpClient, type FetchLike } from "../src/enrich/sources.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";

interface Web {
  proton: Record<number, unknown | 404 | 500>;
  deck: Record<number, number | 500>;
  requests: string[];
}
const fetcher =
  (w: Web): FetchLike =>
  async (url) => {
    w.requests.push(url);
    const u = new URL(url);
    if (u.hostname === "www.protondb.com") {
      const id = Number(/summaries\/(\d+)\.json/.exec(u.pathname)![1]);
      const v = w.proton[id] ?? 404;
      return typeof v === "number" ? new Response("x", { status: v }) : Response.json(v);
    }
    if (u.hostname === "store.steampowered.com") {
      const id = Number(u.searchParams.get("nAppID"));
      const v = w.deck[id] ?? 0;
      return v === 500 ? new Response("x", { status: 500 }) : Response.json({ success: 1, results: { appid: id, resolved_category: v } });
    }
    return new Response("?", { status: 404 });
  };

const handles: DbHandle[] = [];
afterEach(async () => {
  for (const h of handles.splice(0)) await h.close();
});
async function setup(w: Partial<Web> = {}, o: { enabled?: boolean; now?: Date } = {}) {
  const h = await testDb();
  handles.push(h);
  const web: Web = { proton: {}, deck: {}, requests: [], ...w };
  const checker = new CompatChecker(h.db, { enabled: o.enabled, fetch: fetcher(web), gaps: { "*": 0 }, now: o.now ? () => o.now! : undefined });
  return { db: h.db, checker, web };
}
const add = async (db: Db, g: Partial<typeof games.$inferInsert> & { title: string }) => (await db.insert(games).values({ titleKey: titleKey(g.title), ...g }).returning())[0]!;
const get = async (db: Db, id: number) => (await db.select().from(games).where(eq(games.id, id)))[0]!;

describe("parsing", () => {
  it("reads tiers", () => {
    expect(parseTier({ tier: "platinum", total: 10 })).toBe("platinum");
    expect(parseTier({ tier: "Gold" })).toBe("gold");
    expect(parseTier({ tier: "weird" })).toBeNull();
    expect(parseTier(null)).toBeNull();
  });
  it("reads Deck categories", () => {
    expect(parseDeck({ results: { resolved_category: 3 } })).toBe("verified");
    expect(parseDeck({ results: { resolved_category: 2 } })).toBe("playable");
    expect(parseDeck({ results: { resolved_category: 1 } })).toBe("unsupported");
    expect(parseDeck({ results: { resolved_category: 0 } })).toBe("unknown");
    expect(parseDeck({})).toBe("unknown");
  });
});

describe("CompatChecker", () => {
  it("stores tier and Deck status, and sends only the app id", async () => {
    const { db, checker, web } = await setup({ proton: { 10: { tier: "gold", trendingTier: "platinum", total: 5 } }, deck: { 10: 3 } });
    const g = await add(db, { title: "A", steamAppId: 10 });
    const r = await checker.checkOne(g.id);
    expect(r).toMatchObject({ protondbTier: "gold", deckStatus: "verified" });
    expect(r.compatCheckedAt).not.toBeNull();
    expect(web.requests).toEqual(["https://www.protondb.com/api/v1/reports/summaries/10.json", "https://store.steampowered.com/saleaction/ajaxgetdeckappcompatibilityreport?nAppID=10"]);
  });
  it("a 404 means no tier but the game counts as checked", async () => {
    const { db, checker } = await setup({ deck: { 11: 1 } });
    const g = await add(db, { title: "B", steamAppId: 11 });
    await checker.checkOne(g.id);
    const row = await get(db, g.id);
    expect(row.protondbTier).toBeNull();
    expect(row.deckStatus).toBe("unsupported");
    expect(row.compatCheckedAt).not.toBeNull();
  });
  it("leaves the game untouched when a source is down", async () => {
    const { db, checker } = await setup({ proton: { 12: 500 } });
    const g = await add(db, { title: "C", steamAppId: 12 });
    await expect(checker.checkOne(g.id)).rejects.toBeInstanceOf(CompatBusyError);
    expect((await get(db, g.id)).compatCheckedAt).toBeNull();
  });
  it("keeps at least the configured gap between calls to a host", async () => {
    const sleeps: number[] = [];
    const http = new HttpClient(async () => new Response("{}"), { "www.protondb.com": 2000 }, async (ms) => void sleeps.push(ms));
    await http.get("https://www.protondb.com/a", "application/json");
    await http.get("https://www.protondb.com/b", "application/json");
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeGreaterThan(1500);
  });
  it("picks due games: never checked, older than 14 days (60 when completed), Steam games only", async () => {
    const now = new Date("2026-12-15T12:00:00Z");
    const { db, checker } = await setup({}, { now });
    const day = (n: number) => new Date(now.getTime() - n * 86_400_000);
    const never = await add(db, { title: "never", steamAppId: 1 });
    const old = await add(db, { title: "old", steamAppId: 2, compatCheckedAt: day(15) });
    const fresh = await add(db, { title: "fresh", steamAppId: 3, compatCheckedAt: day(13) });
    const doneRecent = await add(db, { title: "done recent", steamAppId: 4, status: "completed", compatCheckedAt: day(30) });
    const doneOld = await add(db, { title: "done old", steamAppId: 5, status: "completed", compatCheckedAt: day(61) });
    await add(db, { title: "no steam", compatCheckedAt: null });
    await add(db, { title: "deleted", steamAppId: 6, deletedAt: now });
    const due = await checker.due();
    expect(due).toEqual([never.id, doneOld.id, old.id]);
    expect(due).not.toContain(fresh.id);
    expect(due).not.toContain(doneRecent.id);
  });
  it("caps a run at 40 games", async () => {
    const { db, checker } = await setup();
    for (let i = 0; i < 45; i++) await add(db, { title: `G${i}`, steamAppId: 100 + i });
    expect(await checker.due()).toHaveLength(40);
  });
  it("a run checks the due games and stops on a busy source", async () => {
    const { db, checker } = await setup({ proton: { 21: { tier: "silver" } }, deck: { 21: 2, 22: 500 } });
    const b = await add(db, { title: "b", steamAppId: 22 });
    const a = await add(db, { title: "a", steamAppId: 21 }); // the newest goes first
    const out = await checker.run();
    expect(out.checked).toBe(1);
    expect(out.stoppedBecause).toMatch(/busy/);
    expect((await get(db, a.id)).protondbTier).toBe("silver");
    expect((await get(db, b.id)).compatCheckedAt).toBeNull();
  });
  it("does nothing with ENRICH off", async () => {
    const { db, checker, web } = await setup({}, { enabled: false });
    const g = await add(db, { title: "x", steamAppId: 30 });
    await expect(checker.checkOne(g.id)).rejects.toBeInstanceOf(CompatOffError);
    expect((await checker.run()).stoppedBecause).toMatch(/off/);
    checker.start();
    checker.stop();
    expect(web.requests).toEqual([]);
  });
});

describe("POST /api/games/{id}/compat", () => {
  it("refreshes now and returns the game without an activity", async () => {
    const t = await testApp();
    const web: Web = { proton: { 40: { tier: "platinum" } }, deck: { 40: 3 }, requests: [] };
    registerCompat(t.db, new CompatChecker(t.db, { fetch: fetcher(web), gaps: { "*": 0 } }));
    const g = await add(t.db, { title: "r", steamAppId: 40 });
    const res = await t.api(`/api/games/${g.id}/compat`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { protondbTier: string; deckStatus: string }; activityId: null };
    expect(body.activityId).toBeNull();
    expect(body.result).toMatchObject({ protondbTier: "platinum", deckStatus: "verified" });
    await t.close();
  });
  it("answers 409 when lookups are off", async () => {
    const t = await testApp();
    registerCompat(t.db, new CompatChecker(t.db, { enabled: false }));
    const g = await add(t.db, { title: "r", steamAppId: 41 });
    expect((await t.api(`/api/games/${g.id}/compat`, { method: "POST" })).status).toBe(409);
    await t.close();
  });
});
