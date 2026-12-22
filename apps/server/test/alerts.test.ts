import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import type { DbHandle } from "../src/db/client.ts";
import { games, notifications } from "../src/db/schema.ts";
import { loadEnv } from "../src/env.ts";
import { checkPriceAlert, formatMoney } from "../src/notify/alerts.ts";
import { Notifier } from "../src/notify/notifier.ts";
import { notifyReleases, startReleaseScheduler, listRecent, listUpcoming } from "../src/notify/releases.ts";
import { createWishlist } from "../src/wishlist/index.ts";
import { KEYSHOPS_STORE, type PriceQuote, type StoreEntry } from "../src/wishlist/prices.ts";
import { savePriceCheck } from "../src/wishlist/service.ts";
import { testDb } from "./helpers.ts";

const TOKEN = "test-token-0123456789abcdef";
const handles: DbHandle[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const h of handles.splice(0)) await h.close();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

const entry = (store: string, priceMinor: number, kind: StoreEntry["kind"] = "retail"): StoreEntry => ({
  store,
  kind,
  priceMinor,
  regularMinor: null,
  cutPct: null,
  url: `https://shop.example/${encodeURIComponent(store)}`,
  source: kind === "keyshop" ? "ggdeals" : "itad",
});
const quote = (...stores: StoreEntry[]): PriceQuote => {
  const retail = stores.filter((s) => s.kind === "retail").sort((a, b) => a.priceMinor - b.priceMinor)[0];
  return { currency: "GBP", currentMinor: retail?.priceMinor ?? null, regularMinor: null, lowestMinor: null, cutPct: null, store: retail?.store ?? null, url: retail?.url ?? null, source: "itad", stores };
};

async function setup() {
  const handle = await testDb();
  handles.push(handle);
  const sent: { url: string; body: string }[] = [];
  const notifier = new Notifier({
    db: handle.db,
    ntfyUrl: "https://ntfy.example/topic",
    fetch: async (url, init) => {
      sent.push({ url, body: String(init?.body) });
      return new Response("ok");
    },
  });
  const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none" } as NodeJS.ProcessEnv);
  const app = createApp({ db: handle.db, env, ping: handle.ping, today: () => "2026-12-12", version: "t", notifier });
  const api = (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${TOKEN}`);
    headers.set("x-gt-client", "1");
    let body = init.body;
    if (init.json !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(init.json);
    }
    return app.request(path, { ...init, headers, body }) as Promise<Omit<Response, "json"> & { json(): Promise<any> }>; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const addGame = async (json: object) => (await (await api("/api/games", { method: "POST", json })).json()).result as { id: number };
  const row = async (id: number) => (await handle.db.select().from(games).where(eq(games.id, id)))[0]!;
  const inbox = () => handle.db.select().from(notifications).orderBy(notifications.id);
  /** Save a price check and run the alert, like the refresher does. */
  const check = async (id: number, ...stores: StoreEntry[]) => checkPriceAlert(handle.db, notifier, id, await savePriceCheck(handle.db, id, quote(...stores)));
  return { api, db: handle.db, notifier, sent, addGame, row, inbox, check };
}

describe("money", () => {
  it("writes pounds with the symbol", () => {
    expect(formatMoney(1249, "GBP")).toBe("£12.49");
    expect(formatMoney(1500, "GBP")).toBe("£15.00");
    expect(formatMoney(1249, "XXZ")).toMatch(/12\.49/);
  });
});

describe("price alerts", () => {
  it("fires once at or below the target, not again at the same price, again when lower, and re-arms after a rise", async () => {
    const t = await setup();
    const g = await t.addGame({ title: "Alert Game", owned: false });
    const patch = await t.api(`/api/games/${g.id}`, { method: "PATCH", json: { priceTargetMinor: 1500 } });
    expect((await patch.json()).result.priceTargetMinor).toBe(1500);

    expect(await t.check(g.id, entry("Steam", 1999))).toBe(false); // above the target
    expect(await t.inbox()).toHaveLength(0);

    expect(await t.check(g.id, entry("GOG", 1249), entry("Steam", 1999))).toBe(true);
    let list = await t.inbox();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: "price_drop", gameId: g.id, title: "Alert Game is £12.49", body: "Below your £15.00 target at GOG.", url: "https://shop.example/GOG" });
    expect((await t.row(g.id)).priceAlertedMinor).toBe(1249);

    expect(await t.check(g.id, entry("GOG", 1249))).toBe(false); // same price
    expect(await t.check(g.id, entry("GOG", 1399))).toBe(false); // higher, but still under target: no repeat
    expect(await t.inbox()).toHaveLength(1);

    expect(await t.check(g.id, entry("GOG", 999))).toBe(true); // lower
    expect(await t.inbox()).toHaveLength(2);

    expect(await t.check(g.id, entry("GOG", 1999))).toBe(false); // back above: re-arm
    expect((await t.row(g.id)).priceAlertedMinor).toBeNull();
    expect(await t.check(g.id, entry("GOG", 1400))).toBe(true);
    expect(await t.inbox()).toHaveLength(3);
    expect(t.sent).toHaveLength(3);
  });

  it("changing the target re-arms, and the edit is undoable", async () => {
    const t = await setup();
    const g = await t.addGame({ title: "Retarget", owned: false });
    await t.api(`/api/games/${g.id}`, { method: "PATCH", json: { priceTargetMinor: 1500 } });
    await t.check(g.id, entry("GOG", 1249));
    expect((await t.row(g.id)).priceAlertedMinor).toBe(1249);
    const r = await (await t.api(`/api/games/${g.id}`, { method: "PATCH", json: { priceTargetMinor: 1300 } })).json();
    expect((await t.row(g.id)).priceAlertedMinor).toBeNull();
    expect(await t.check(g.id, entry("GOG", 1249))).toBe(true);
    await t.api(`/api/activity/${r.activityId}/undo`, { method: "POST" });
    const back = await t.row(g.id);
    expect(back.priceTargetMinor).toBe(1500);
    expect(back.priceAlertedMinor).toBe(1249); // undo restores both fields to how they were before the edit
    const clear = await (await t.api(`/api/games/${g.id}`, { method: "PATCH", json: { priceTargetMinor: null } })).json();
    expect(clear.result.priceTargetMinor).toBeNull();
    expect(await t.check(g.id, entry("GOG", 100))).toBe(false); // no target, no alert
  });

  it("counts key shops only while Settings → alertKeyshops is on", async () => {
    const t = await setup();
    const g = await t.addGame({ title: "Keys", owned: false });
    await t.api(`/api/games/${g.id}`, { method: "PATCH", json: { priceTargetMinor: 1000 } });
    expect((await (await t.api("/api/settings")).json()).prices.alertKeyshops).toBe(true);
    await t.api("/api/settings", { method: "PUT", json: { prices: { alertKeyshops: false } } });
    expect(await t.check(g.id, entry("Steam", 1999), entry(KEYSHOPS_STORE, 849, "keyshop"))).toBe(false);
    await t.api("/api/settings", { method: "PUT", json: { prices: { alertKeyshops: true } } });
    expect(await t.check(g.id, entry("Steam", 1999), entry(KEYSHOPS_STORE, 849, "keyshop"))).toBe(true);
    expect((await t.inbox())[0]).toMatchObject({ title: "Keys is £8.49", body: `Below your £10.00 target at ${KEYSHOPS_STORE}.` });
  });

  it("skips owned and deleted games, and falls back to /wishlist when the store has no link", async () => {
    const t = await setup();
    const owned = await t.addGame({ title: "Owned one", owned: true });
    await t.api(`/api/games/${owned.id}`, { method: "PATCH", json: { priceTargetMinor: 5000 } });
    expect(await t.check(owned.id, entry("GOG", 100))).toBe(false);
    const gone = await t.addGame({ title: "Gone", owned: false });
    await t.api(`/api/games/${gone.id}`, { method: "PATCH", json: { priceTargetMinor: 5000 } });
    await t.api(`/api/games/${gone.id}`, { method: "DELETE" });
    expect(await t.check(gone.id, entry("GOG", 100))).toBe(false);
    const nolink = await t.addGame({ title: "No link", owned: false });
    await t.api(`/api/games/${nolink.id}`, { method: "PATCH", json: { priceTargetMinor: 5000 } });
    expect(await t.check(nolink.id, { ...entry("GOG", 100), url: null })).toBe(true);
    expect((await t.inbox())[0]).toMatchObject({ gameId: nolink.id, url: "/wishlist" });
    expect(await t.inbox()).toHaveLength(1);
  });

  it("the price refresher runs the alert after a check", async () => {
    const handle = await testDb();
    handles.push(handle);
    const dataDir = await mkdtemp(join(tmpdir(), "gt-al-"));
    dirs.push(dataDir);
    const notifier = new Notifier({ db: handle.db });
    const money = (n: number) => ({ amount: n / 100, amountInt: n, currency: "GBP" });
    const wishlist = createWishlist({
      db: handle.db,
      dataDir,
      enabled: true,
      itadKey: "k",
      notifier,
      gaps: { "*": 0 },
      gapMs: 0,
      fetch: (async (url: string) => {
        const u = new URL(url);
        const j = (v: unknown) => new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } });
        if (u.pathname === "/games/lookup/v1") return j({ found: true, game: { id: "x" } });
        if (u.pathname === "/games/prices/v3") return j([{ id: "x", deals: [{ shop: { id: 1, name: "GOG" }, price: money(1199), regular: money(1999), cut: 40, url: "https://gog.example/g" }] }]);
        return j([]);
      }) as never,
    });
    const [g] = await handle.db.insert(games).values({ title: "Refreshed", titleKey: "refreshed", owned: false, priceTargetMinor: 1500 }).returning();
    await wishlist.refresher.refreshOne(g!.id);
    const list = await handle.db.select().from(notifications);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "Refreshed is £11.99", url: "https://gog.example/g" });
  });
});

describe("releases", () => {
  const addDated = async (t: Awaited<ReturnType<typeof setup>>, title: string, date: string | null, extra: Partial<typeof games.$inferInsert> = {}) => {
    const [r] = await t.db.insert(games).values({ title, titleKey: title.toLowerCase(), releaseDate: date, releaseYear: date ? Number(date.slice(0, 4)) : null, ...extra }).returning();
    return r!.id;
  };

  it("notifies on the day once, and again after the date moves", async () => {
    const t = await setup();
    const id = await addDated(t, "Launch Day", "2026-12-12", { owned: false });
    expect(await notifyReleases(t.db, t.notifier, "2026-12-11")).toBe(0);
    expect(await notifyReleases(t.db, t.notifier, "2026-12-12")).toBe(1);
    expect(await notifyReleases(t.db, t.notifier, "2026-12-12")).toBe(0);
    expect(await t.inbox()).toMatchObject([{ kind: "release", gameId: id, title: "Launch Day is out today", body: "It's in your Wishlist.", url: "/wishlist" }]);
    expect((await t.row(id)).releaseNotifiedAt).not.toBeNull();
    // the date moves later (an edit that changes release_date resets the flag)
    await t.db.update(games).set({ releaseDate: "2026-12-20", releaseNotifiedAt: null }).where(eq(games.id, id));
    expect(await notifyReleases(t.db, t.notifier, "2026-12-12")).toBe(0);
    expect(await notifyReleases(t.db, t.notifier, "2026-12-20")).toBe(1);
  });

  it("backlog games say Backlog; completed and deleted games are skipped", async () => {
    const t = await setup();
    await addDated(t, "In backlog", "2026-12-12", { owned: true });
    await addDated(t, "Done", "2026-12-12", { status: "completed" });
    await addDated(t, "Deleted", "2026-12-12", { deletedAt: new Date() });
    expect(await notifyReleases(t.db, t.notifier, "2026-12-12")).toBe(1);
    expect(await t.inbox()).toMatchObject([{ body: "It's in your Backlog.", url: "/backlog" }]);
  });

  it("the details filler resetting a date also clears the flag (planFill path)", async () => {
    const t = await setup();
    const id = await addDated(t, "Reset", "2026-12-12", { owned: false });
    await notifyReleases(t.db, t.notifier, "2026-12-12");
    expect((await t.row(id)).releaseNotifiedAt).not.toBeNull();
    await t.db.execute(sql`update games set release_date = null where id = ${id}`);
    await t.db.update(games).set({ releaseDate: "2027-01-01", releaseNotifiedAt: null }).where(eq(games.id, id));
    expect((await t.row(id)).releaseNotifiedAt).toBeNull();
  });

  it("the scheduler waits until the notify time of day", async () => {
    const t = await setup();
    await addDated(t, "Morning", "2026-12-12", { owned: false });
    let now = new Date("2026-12-12T05:00:00Z");
    const s = startReleaseScheduler({ db: t.db, notifier: t.notifier, timeZone: "Europe/London", firstMs: 10 * 60_000, now: () => now });
    expect(await s.runNow()).toBe(0);
    now = new Date("2026-12-12T08:30:00Z");
    expect(await s.runNow()).toBe(1);
    s.stop();
  });

  it("lists upcoming games: dated ones soonest first, then undated from this year, unknown last", async () => {
    const t = await setup();
    await addDated(t, "Later", "2027-03-01", { owned: false });
    await addDated(t, "Today", "2026-12-12");
    await addDated(t, "Soon", "2026-12-20", { status: "playing" });
    await addDated(t, "Undated 2027", null, { releaseYear: 2027 });
    await addDated(t, "Undated 2026", null, { releaseYear: 2026 });
    await addDated(t, "Unknown", null);
    await addDated(t, "Old", "2020-01-01");
    await addDated(t, "Done", "2027-01-01", { status: "completed" });
    await addDated(t, "Deleted", "2027-01-02", { deletedAt: new Date() });
    const body = await (await t.api("/api/releases/upcoming")).json();
    expect(body.items.map((i: { title: string }) => i.title)).toEqual(["Today", "Soon", "Later", "Undated 2026", "Undated 2027"]);
    expect(body.items[0]).toMatchObject({ releaseDate: "2026-12-12", releaseYear: 2026, owned: true, status: "backlog" });
    expect(body.items[3]).toMatchObject({ releaseDate: null, releaseYear: 2026 });
    expect(await listUpcoming(t.db, "2026-12-12")).toHaveLength(5);
  });

  it("recentDays adds what came out before today, newest first; without it the response has no `recent`", async () => {
    const t = await setup();
    await addDated(t, "Today", "2026-12-12");
    await addDated(t, "Yesterday", "2026-12-11", { owned: false });
    await addDated(t, "Thirty days ago", "2026-11-12", { status: "playing" });
    await addDated(t, "Thirty one days ago", "2026-11-11");
    await addDated(t, "Done", "2026-12-01", { status: "completed" });
    await addDated(t, "Deleted", "2026-12-01", { deletedAt: new Date() });
    await addDated(t, "Year only", null, { releaseYear: 2026 });

    const plain = await (await t.api("/api/releases/upcoming")).json();
    expect(plain.today).toBe("2026-12-12");
    expect(plain).not.toHaveProperty("recent");

    const body = await (await t.api("/api/releases/upcoming?recentDays=30")).json();
    expect(body.items).toEqual(plain.items);
    expect(body.recent.map((i: { title: string }) => i.title)).toEqual(["Yesterday", "Thirty days ago"]);
    expect(body.recent[0]).toMatchObject({ releaseDate: "2026-12-11", releaseYear: 2026, owned: false, status: "backlog" });
    // across a year end and a leap day
    await addDated(t, "New year", "2027-12-31");
    await addDated(t, "Leap day", "2028-02-29");
    expect((await listRecent(t.db, "2028-01-02", 30)).map((i) => i.title)).toEqual(["New year"]);
    expect((await listRecent(t.db, "2028-03-01", 1)).map((i) => i.title)).toEqual(["Leap day"]);

    for (const bad of ["0", "366", "1.5", "month"]) expect((await t.api(`/api/releases/upcoming?recentDays=${bad}`)).status, bad).toBe(400);
  });
});
