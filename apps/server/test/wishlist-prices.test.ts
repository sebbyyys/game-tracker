import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import type { DbHandle } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";
import { loadEnv } from "../src/env.ts";
import { createWishlist, keysFromEnv } from "../src/wishlist/index.ts";
import { PriceSources, chooseDeal, dealsToStores, isKeyshopName, KEYSHOPS_STORE } from "../src/wishlist/prices.ts";
import { savePriceCheck } from "../src/wishlist/service.ts";
import { testDb } from "./helpers.ts";

const TOKEN = "test-token-0123456789abcdef";
const GG_KEY = "gg-secret-key-123";
const handles: DbHandle[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const h of handles.splice(0)) await h.close();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

const money = (n: number) => ({ amount: n / 100, amountInt: n, currency: "GBP" });
const deal = (shop: string, price: number, regular = price, cut = 0) => ({ shop: { id: shop.length, name: shop }, price: money(price), regular: money(regular), cut, url: `https://itad.example/${shop}` });

interface Mock {
  calls: string[];
  gg: unknown;
  ggStatus: number;
  history: unknown;
  deals?: unknown[];
}

function makeFetch(m: Mock) {
  return async (url: string, init?: RequestInit): Promise<Response> => {
    m.calls.push(`${init?.method ?? "GET"} ${url}`);
    const u = new URL(url);
    const j = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    if (u.hostname === "api.isthereanydeal.com") {
      if (u.pathname === "/games/lookup/v1") return j({ found: true, game: { id: "itad-1" } });
      if (u.pathname === "/games/prices/v3") return j([{ id: "itad-1", historyLow: { all: money(499) }, deals: m.deals ?? [deal("Steam", 1999), deal("GOG", 1499, 1999, 25), deal("GOG", 1599, 1999, 20), deal("Fanatical", 1299, 1999, 35)] }]);
      if (u.pathname === "/games/history/v2") return j(m.history);
      if (u.pathname === "/service/shops/v1") return j([{ id: 1, title: "Steam" }, { id: 2, title: "GOG" }]);
    }
    if (u.hostname === "store.steampowered.com") return j({ "440": { success: true, data: { price_overview: { currency: "GBP", initial: 1999, final: 999, discount_percent: 50 } } } });
    if (u.hostname === "api.gg.deals") return j(m.gg, m.ggStatus);
    return j({}, 404);
  };
}

const GG_BODY = { success: true, data: { "440": { title: "Team Fortress 2", url: "https://gg.deals/game/tf2/", prices: { currentRetail: "12.99", currentKeyshops: "8.49", historicalRetail: "4.99", historicalKeyshops: "3.00", currency: "GBP" } } } };

async function setup(opts: { gg?: boolean; itad?: boolean } = {}) {
  const handle = await testDb();
  handles.push(handle);
  const dataDir = await mkdtemp(join(tmpdir(), "gt-pp-"));
  dirs.push(dataDir);
  const mock: Mock = {
    calls: [],
    gg: GG_BODY,
    ggStatus: 200,
    history: [
      { timestamp: "2026-10-01T10:00:00Z", shop: { id: 1, name: "Steam" }, deal: { price: money(1999), regular: money(1999), cut: 0 } },
      { timestamp: "2026-11-20T10:00:00Z", shop: { id: 1, name: "Steam" }, deal: { price: money(999), regular: money(1999), cut: 50 } },
      { timestamp: "2026-11-20T18:00:00Z", shop: { id: 1, name: "Steam" }, deal: { price: money(899), regular: money(1999), cut: 55 } },
      { timestamp: "2026-11-25T10:00:00Z", shop: { id: 1, name: "Steam" }, deal: null },
      { timestamp: "2026-11-22T10:00:00Z", shop: { id: 2, name: "GOG" }, deal: { price: money(1599), regular: money(1999), cut: 20 } },
    ],
  };
  const wishlist = createWishlist({
    db: handle.db,
    dataDir,
    enabled: true,
    itadKey: opts.itad === false ? null : "itad-key",
    ggDealsKey: opts.gg === false ? null : GG_KEY,
    fetch: makeFetch(mock) as never,
    gaps: { "*": 0 },
    gapMs: 0,
  });
  const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none", DATA_DIR: dataDir } as NodeJS.ProcessEnv);
  const app = createApp({ db: handle.db, env, ping: handle.ping, today: () => "2026-12-12", version: "t", wishlist });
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
  const add = async () => {
    const { result } = await (await api("/api/wishlist", { method: "POST", json: { title: "Team Fortress 2" } })).json();
    await handle.db.execute(sql`update games set steam_app_id = 440 where id = ${result.id}`);
    return result.id as number;
  };
  return { api, db: handle.db, wishlist, mock, add };
}

describe("GG.deals source", () => {
  it("parses prices by Steam app id into key-shop and store entries, sending the key only to GG.deals", async () => {
    const mock: Mock = { calls: [], gg: GG_BODY, ggStatus: 200, history: [] };
    const src = new PriceSources({ ggDealsKey: GG_KEY, fetch: makeFetch(mock) as never, gaps: { "*": 0 } });
    const r = await src.ggDealsQuote(440, "GB");
    expect(r?.currency).toBe("GBP");
    expect(r?.entries).toEqual([
      { store: "GG.deals official stores", kind: "retail", priceMinor: 1299, regularMinor: null, cutPct: null, url: "https://gg.deals/game/tf2/", source: "ggdeals" },
      { store: KEYSHOPS_STORE, kind: "keyshop", priceMinor: 849, regularMinor: null, cutPct: null, url: "https://gg.deals/game/tf2/", source: "ggdeals" },
    ]);
    expect(mock.calls[0]).toContain("https://api.gg.deals/v1/prices/by-steam-app-id/?");
    expect(mock.calls[0]).toContain("ids=440");
    expect(mock.calls[0]).toContain("region=gb");
  });

  it("returns null for an unknown app, a null key-shop price is skipped, and a missing key does nothing", async () => {
    const mock: Mock = { calls: [], gg: { success: true, data: { "440": null } }, ggStatus: 200, history: [] };
    const src = new PriceSources({ ggDealsKey: GG_KEY, fetch: makeFetch(mock) as never, gaps: { "*": 0 } });
    expect(await src.ggDealsQuote(440, "GB")).toBeNull();
    mock.gg = { success: true, data: { "440": { prices: { currentRetail: "5.00", currentKeyshops: null, currency: "gbp" } } } };
    expect((await src.ggDealsQuote(440, "GB"))?.entries.map((e) => e.store)).toEqual(["GG.deals official stores"]);
    const none = new PriceSources({ fetch: makeFetch(mock) as never });
    expect(await none.ggDealsQuote(440, "GB")).toBeNull();
    mock.ggStatus = 403;
    await expect(src.ggDealsQuote(440, "GB")).rejects.toThrow(/403/);
    await expect(src.ggDealsQuote(440, "GB")).rejects.not.toThrow(GG_KEY);
  });

  it("reads GGDEALS_API_KEY from the env", () => {
    expect(keysFromEnv({ GGDEALS_API_KEY: " abc " }).ggDealsKey).toBe("abc");
    expect(keysFromEnv({}).ggDealsKey).toBeNull();
  });
});

describe("per-store prices", () => {
  it("keeps the cheapest offer per store after excluded stores", () => {
    const stores = dealsToStores([deal("Steam", 1999), deal("GOG", 1499, 1999, 25), deal("GOG", 1599), deal("Fanatical", 1299)], ["steam"]);
    expect(stores.map((s) => [s.store, s.priceMinor])).toEqual([["Fanatical", 1299], ["GOG", 1499]]);
  });

  it("stores every store, adds key shops without changing the best price, and hides keys", async () => {
    const { api, wishlist, add, mock } = await setup();
    await add();
    await wishlist.refresher.drain();
    const body = await (await api("/api/wishlist")).json();
    const price = body.items[0].price;
    expect(price).toMatchObject({ currentMinor: 1299, store: "Fanatical", source: "itad", effectiveMinor: 1299 });
    expect(price.stores.map((s: { store: string }) => s.store)).toEqual(["Fanatical", "GOG", "Steam", KEYSHOPS_STORE]);
    expect(price.stores.find((s: { store: string }) => s.store === KEYSHOPS_STORE)).toMatchObject({ kind: "keyshop", priceMinor: 849, source: "ggdeals" });
    // ITAD already has retail stores, so GG.deals' official-store price isn't added
    expect(price.stores.some((s: { store: string }) => s.store === "GG.deals official stores")).toBe(false);
    expect(mock.calls.filter((c) => c.includes("api.gg.deals")).length).toBe(1);
    expect(JSON.stringify(body)).not.toContain(GG_KEY);
    const status = await (await api("/api/wishlist/status")).json();
    expect(status.keyshops).toBe(true);
    expect((await (await api("/api/prices/stores")).json()).stores).toContain(KEYSHOPS_STORE);
  });

  it("without a GG.deals key: no key shops, status says so", async () => {
    const { api, wishlist, add, mock } = await setup({ gg: false });
    await add();
    await wishlist.refresher.drain();
    expect((await (await api("/api/wishlist/status")).json()).keyshops).toBe(false);
    expect((await (await api("/api/prices/stores")).json()).stores).not.toContain(KEYSHOPS_STORE);
    expect(mock.calls.some((c) => c.includes("api.gg.deals"))).toBe(false);
    const item = (await (await api("/api/wishlist")).json()).items[0];
    expect(item.price.stores.map((s: { kind: string }) => s.kind)).not.toContain("keyshop");
  });

  it("a GG.deals failure doesn't fail the price check", async () => {
    const { api, wishlist, add, mock } = await setup();
    await add();
    mock.ggStatus = 500;
    await wishlist.refresher.drain();
    const item = (await (await api("/api/wishlist")).json()).items[0];
    expect(item.price).toMatchObject({ currentMinor: 1299 });
    expect(item.price.stores.map((s: { kind: string }) => s.kind)).not.toContain("keyshop");
  });

  it("without ITAD, Steam is the retail entry; GG.deals' official-store price only fills in when Steam is excluded", async () => {
    const { api, wishlist, add } = await setup({ itad: false });
    const id = await add();
    await wishlist.refresher.drain();
    let item = (await (await api("/api/wishlist")).json()).items[0];
    expect(item.price.stores.map((s: { store: string }) => s.store)).toEqual(["Steam", KEYSHOPS_STORE]);
    await api("/api/settings", { method: "PUT", json: { prices: { excludedStores: ["Steam"], region: "GB" } } });
    await api(`/api/games/${id}/price/refresh`, { method: "POST" });
    item = (await (await api("/api/wishlist")).json()).items[0];
    expect(item.price.currentMinor).toBeNull();
    expect(item.price.stores.map((s: { store: string }) => s.store)).toEqual(["GG.deals official stores", KEYSHOPS_STORE]);
  });
});

describe("key shops", () => {
  const deals = [deal("Steam", 1999), deal("CDKeys", 799, 1999, 60), deal("Loaded", 849, 1999, 58), deal("GOG", 1499)];

  it("recognises key shops by name, lists them as key shops and never picks one as the best price", () => {
    expect(["CDKeys", "Loaded", "cdkeys "].every(isKeyshopName)).toBe(true);
    expect(isKeyshopName("Steam")).toBe(false);
    expect(dealsToStores(deals, []).map((s) => [s.store, s.kind])).toEqual([["CDKeys", "keyshop"], ["Loaded", "keyshop"], ["GOG", "retail"], ["Steam", "retail"]]);
    expect(chooseDeal(deals, [])!.shop.name).toBe("GOG");
    expect(dealsToStores(deals, ["loaded"]).map((s) => s.store)).not.toContain("Loaded");
  });

  it("GG.deals gives one anonymous best key shop price, saved under its own label", async () => {
    const { api, wishlist, add } = await setup();
    await add();
    await wishlist.refresher.drain();
    const stores = (await (await api("/api/wishlist")).json()).items[0].price.stores;
    const keys = stores.filter((s: { kind: string }) => s.kind === "keyshop");
    expect(keys).toEqual([expect.objectContaining({ store: KEYSHOPS_STORE, source: "ggdeals", priceMinor: 849, url: "https://gg.deals/game/tf2/" })]);
  });

  it("ITAD's named key shops show up with the shop name, and the best price stays official", async () => {
    const { api, wishlist, add, mock } = await setup({ gg: false });
    mock.deals = deals;
    await add();
    await wishlist.refresher.drain();
    const price = (await (await api("/api/wishlist")).json()).items[0].price;
    expect(price).toMatchObject({ currentMinor: 1499, store: "GOG" });
    expect(price.stores.filter((s: { kind: string }) => s.kind === "keyshop").map((s: { store: string }) => s.store).sort()).toEqual(["CDKeys", "Loaded"]);
  });

  it("\"Show key shop prices\" off hides them and skips the GG.deals call", async () => {
    const { api, wishlist, add, mock } = await setup();
    mock.deals = deals;
    await add();
    expect((await (await api("/api/settings")).json()).prices.showKeyshops).toBe(true);
    await api("/api/settings", { method: "PUT", json: { prices: { showKeyshops: false } } });
    await wishlist.refresher.drain();
    const price = (await (await api("/api/wishlist")).json()).items[0].price;
    expect(price.stores.map((s: { kind: string }) => s.kind)).not.toContain("keyshop");
    expect(mock.calls.some((c) => c.includes("api.gg.deals"))).toBe(false);
  });
});

describe("price history", () => {
  it("loads ITAD history once, then one point per store per day", async () => {
    const { api, wishlist, add, mock, db } = await setup();
    const id = await add();
    await wishlist.refresher.drain();
    expect(mock.calls.filter((c) => c.includes("/games/history/v2")).length).toBe(1);
    expect(mock.calls.find((c) => c.includes("/games/history/v2"))).toContain("since=");

    const first = await (await api(`/api/games/${id}/price-history?days=365`)).json();
    expect(first.currency).toBe("GBP");
    const steam = first.series.find((s: { store: string }) => s.store === "Steam");
    // history: 10-01, 11-20 (the later change that day wins), the null deal is skipped; plus today's check
    expect(steam.points.slice(0, 2).map((p: { priceMinor: number }) => p.priceMinor)).toEqual([1999, 899]);
    expect(steam.points.at(-1).priceMinor).toBe(1999);
    expect(steam.kind).toBe("retail");
    expect(first.series.find((s: { store: string }) => s.store === KEYSHOPS_STORE)).toMatchObject({ kind: "keyshop", points: [{ priceMinor: 849 }] });

    // a second check on the same day updates today's point, and history isn't fetched again
    await api(`/api/games/${id}/price/refresh`, { method: "POST" });
    await api(`/api/games/${id}/price/refresh`, { method: "POST" });
    expect(mock.calls.filter((c) => c.includes("/games/history/v2")).length).toBe(1);
    const second = await (await api(`/api/games/${id}/price-history`)).json();
    const keys = second.series.find((s: { store: string }) => s.store === KEYSHOPS_STORE);
    expect(keys.points).toHaveLength(1);
    const rows = await db.select().from(schema.pricePoints).where(eq(schema.pricePoints.gameId, id));
    const today = rows.filter((r) => r.store === "Fanatical");
    expect(today).toHaveLength(1);
  });

  it("savePriceCheck writes one point per store per UTC day and a new one on the next day", async () => {
    const { db, add } = await setup();
    const id = await add();
    const quote = { currency: "GBP", currentMinor: 900, regularMinor: 1000, lowestMinor: null, cutPct: 10, store: "GOG", url: null, source: "itad" as const, stores: [{ store: "GOG", kind: "retail" as const, priceMinor: 900, regularMinor: 1000, cutPct: 10, url: null, source: "itad" as const }] };
    await savePriceCheck(db, id, quote, undefined, new Date("2026-12-10T08:00:00Z"));
    await savePriceCheck(db, id, { ...quote, stores: [{ ...quote.stores[0]!, priceMinor: 850 }] }, undefined, new Date("2026-12-10T20:00:00Z"));
    await savePriceCheck(db, id, quote, undefined, new Date("2026-12-11T08:00:00Z"));
    const rows = await db.select().from(schema.pricePoints).where(eq(schema.pricePoints.gameId, id));
    expect(rows.map((r) => r.priceMinor).sort()).toEqual([850, 900]);
  });

  it("filters by days, 404s for an unknown game, and is empty before any check", async () => {
    const { api, add, db } = await setup();
    const id = await add();
    expect(await (await api(`/api/games/${id}/price-history`)).json()).toEqual({ currency: "GBP", series: [] });
    expect((await api("/api/games/99999/price-history")).status).toBe(404);
    const old = new Date(Date.now() - 400 * 86_400_000);
    await db.insert(schema.pricePoints).values([
      { gameId: id, store: "GOG", kind: "retail", source: "itad", currency: "GBP", priceMinor: 100, observedAt: old },
      { gameId: id, store: "GOG", kind: "retail", source: "itad", currency: "GBP", priceMinor: 200, observedAt: new Date() },
    ]);
    const r = await (await api(`/api/games/${id}/price-history?days=365`)).json();
    expect(r.series[0].points.map((p: { priceMinor: number }) => p.priceMinor)).toEqual([200]);
    expect((await (await api(`/api/games/${id}/price-history?days=1000`)).json()).series[0].points).toHaveLength(2);
  });
});
