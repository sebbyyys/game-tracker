import { afterEach, describe, expect, it } from "vitest";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { settingsSchema } from "@gt/core/server";
import { eq, sql } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import { connectPglite, migrationsFolder, type DbHandle } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";
import { loadEnv } from "../src/env.ts";
import { createGame } from "../src/services/index.ts";
import { coerceSettings } from "../src/services/settings.ts";
import { createWishlist, type Wishlist } from "../src/wishlist/index.ts";
import { chooseDeal } from "../src/wishlist/prices.ts";
import { testDb } from "./helpers.ts";

const TOKEN = "test-token-0123456789abcdef";
const handles: DbHandle[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const h of handles.splice(0)) await h.close();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

const money = (n: number) => ({ amount: n / 100, amountInt: n, currency: "GBP" });
const deal = (shop: string, price: number, regular = price, cut = 0) => ({
  shop: { id: shop.length, name: shop },
  price: money(price),
  regular: money(regular),
  cut,
  url: `https://itad.example/${shop}`,
});

interface Mock {
  calls: string[];
  twitchTokens: number;
  deals: ReturnType<typeof deal>[];
  failIgdb401Once: boolean;
  itadFound: boolean;
  /** Currency of ITAD's historical low; GBP like the prices unless set. */
  lowCurrency?: string;
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]);

function makeFetch(m: Mock) {
  return async (url: string, init?: RequestInit): Promise<Response> => {
    m.calls.push(`${init?.method ?? "GET"} ${url}`);
    const u = new URL(url);
    const j = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    if (u.hostname === "id.twitch.tv") {
      m.twitchTokens++;
      return j({ access_token: `tok${m.twitchTokens}`, expires_in: 3600, token_type: "bearer" });
    }
    if (u.hostname === "api.igdb.com") {
      if (m.failIgdb401Once) {
        m.failIgdb401Once = false;
        return j({}, 401);
      }
      const body = String(init?.body);
      if (body.includes("search")) {
        return j([
          { id: 1942, name: "The Witcher 3: Wild Hunt", first_release_date: 1431993600, platforms: [{ name: "PC (Microsoft Windows)" }, { name: "PlayStation 4" }], genres: [{ name: "Role-playing (RPG)" }], cover: { image_id: "co1wyy" }, game_type: 0 },
          { id: 2001, name: "Hollow Knight", first_release_date: 1487894400, platforms: [{ name: "Linux" }], genres: [{ name: "Platform" }], cover: { image_id: "co1rgi" }, game_type: 0 },
        ]);
      }
      const id = /id = (\d+)/.exec(body)?.[1];
      if (id === "3000") return j([{ id: 3000, name: "Blood and Wine", first_release_date: 1464134400, platforms: [{ name: "PC (Microsoft Windows)" }], genres: [{ name: "Role-playing (RPG)" }], game_type: 1 }]);
      if (id === "2001") return j([{ id: 2001, name: "Hollow Knight", first_release_date: 1487894400, platforms: [{ name: "Linux" }, { name: "PC (Microsoft Windows)" }], genres: [{ name: "Platform" }], game_type: 0 }]);
      return j([]);
    }
    if (u.hostname === "images.igdb.com") return new Response(JPEG, { status: 200 });
    if (u.hostname === "api.isthereanydeal.com") {
      if (u.pathname === "/games/lookup/v1") return j(m.itadFound ? { found: true, game: { id: "itad-1", title: "x" } } : { found: false });
      if (u.pathname === "/games/prices/v3") {
        return j([{ id: "itad-1", historyLow: { all: { ...money(499), currency: m.lowCurrency ?? "GBP" } }, deals: m.deals }]);
      }
      if (u.pathname === "/service/shops/v1") return j([{ id: 1, title: "Steam" }, { id: 2, title: "GOG" }, { id: 3, title: "Fanatical" }]);
    }
    if (u.hostname === "store.steampowered.com") {
      const id = u.searchParams.get("appids");
      return j({ [id!]: { success: true, data: { price_overview: { currency: "GBP", initial: 1999, final: 999, discount_percent: 50 } } } });
    }
    return j({}, 404);
  };
}

async function setup(opts: { igdb?: boolean; itad?: boolean; enabled?: boolean } = {}) {
  const handle = await testDb();
  handles.push(handle);
  const dataDir = await mkdtemp(join(tmpdir(), "gt-wl-"));
  dirs.push(dataDir);
  const mock: Mock = { calls: [], twitchTokens: 0, deals: [deal("Steam", 1999), deal("GOG", 1499, 1999, 25), deal("Fanatical", 1299, 1999, 35)], failIgdb401Once: false, itadFound: true };
  const wishlist: Wishlist = createWishlist({
    db: handle.db,
    dataDir,
    enabled: opts.enabled ?? true,
    igdbKeys: opts.igdb === false ? null : { clientId: "id", clientSecret: "secret" },
    itadKey: opts.itad === false ? null : "itad-key",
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
  return { api, db: handle.db, wishlist, mock, dataDir };
}

describe("migration and settings", () => {
  it("applies on a fresh database", async () => {
    const { db } = await setup();
    const r = await db.execute(sql`select column_name from information_schema.columns where table_name = 'game_prices'`);
    expect(((r as unknown as { rows: { column_name: string }[] }).rows).map((x) => x.column_name)).toEqual(expect.arrayContaining(["game_id", "current_minor", "override_minor", "override_note", "checked_at"]));
    const g = await db.execute(sql`select column_name from information_schema.columns where table_name = 'games' and column_name = 'igdb_id'`);
    expect((g as unknown as { rows: unknown[] }).rows).toHaveLength(1);
  });

  it("applies on an existing database and keeps its data", async () => {
    const src = migrationsFolder();
    const tmp = await mkdtemp(join(tmpdir(), "gt-mig-"));
    dirs.push(tmp);
    await cp(src, join(tmp, "drizzle"), { recursive: true });
    const journalPath = join(tmp, "drizzle/meta/_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8"));
    journal.entries = journal.entries.filter((e: { tag: string }) => !/^00(0[3-9]|1\d|2\d)/.test(e.tag));
    await writeFile(journalPath, JSON.stringify(journal));
    const dataDir = join(tmp, "pg");
    process.env.MIGRATIONS_DIR = join(tmp, "drizzle");
    let old: DbHandle;
    try {
      old = await connectPglite(dataDir);
    } finally {
      delete process.env.MIGRATIONS_DIR;
    }
    await old.db.execute(sql`insert into games (title, title_key) values ('Old game', 'old game')`);
    await old.close();
    const upgraded = await connectPglite(dataDir);
    handles.push(upgraded);
    const r = await upgraded.db.execute(sql`select title, igdb_id from games`);
    expect((r as unknown as { rows: unknown[] }).rows).toEqual([{ title: "Old game", igdb_id: null }]);
    await upgraded.db.execute(sql`insert into game_prices (game_id) values (1)`);
  });

  it("settings without prices still parse and default", () => {
    const old = coerceSettings({ yearlyGoal: 12 });
    expect(old.prices).toEqual({ excludedStores: [], region: "GB", shownStores: [], alertKeyshops: true, showKeyshops: true });
    const { prices: _p, ...rest } = old;
    expect(settingsSchema.parse(rest).prices).toEqual({ excludedStores: [], region: "GB", shownStores: [], alertKeyshops: true, showKeyshops: true });
    expect(settingsSchema.parse({ ...rest, prices: { excludedStores: ["GOG"], region: "us" } }).prices).toEqual({ excludedStores: ["GOG"], region: "US", shownStores: [], alertKeyshops: true, showKeyshops: true });
  });
});

describe("price choice", () => {
  it("picks the lowest price outside the excluded stores", () => {
    const deals = [deal("Steam", 1999), deal("GOG", 1499), deal("Fanatical", 1299)];
    expect(chooseDeal(deals, [])!.shop.name).toBe("Fanatical");
    expect(chooseDeal(deals, ["fanatical"])!.shop.name).toBe("GOG");
    expect(chooseDeal(deals, ["Fanatical", "GOG", "Steam"])).toBeNull();
  });
});

describe("wishlist API", () => {
  it("status comes from config, makes no outside calls, and counts include the wishlist", async () => {
    for (const [o, want] of [
      [{}, { search: true, prices: "itad", keyshops: false }],
      [{ igdb: false, itad: false }, { search: false, prices: "steam", keyshops: false }],
      [{ enabled: false }, { search: false, prices: "off", keyshops: false }],
    ] as const) {
      const { api, db, mock } = await setup(o);
      const res = await api("/api/wishlist/status");
      expect(res.status).toBe(200);
      const text = JSON.stringify(await res.json());
      expect(JSON.parse(text)).toEqual(want);
      expect(text).not.toMatch(/secret|itad-key/);
      expect(mock.calls).toEqual([]);
      await createGame(db, { title: "Wish A", status: "backlog", owned: false } as never, "ui");
      await createGame(db, { title: "Own B", status: "backlog" }, "ui");
      expect(((await (await api("/api/counts")).json()) as { wishlist: number; backlog: number }).wishlist).toBe(1);
    }
  });

  it("search maps results and flags games already in the tracker", async () => {
    const { api, db, mock } = await setup();
    await createGame(db, { title: "Hollow Knight", status: "completed" }, "ui");
    const res = await api("/api/wishlist/search?q=witcher");
    expect(res.status).toBe(200);
    const { results } = await res.json();
    expect(results[0]).toEqual({
      igdbId: 1942,
      title: "The Witcher 3: Wild Hunt",
      year: 2015,
      platforms: ["PC (Microsoft Windows)", "PlayStation 4"],
      genres: ["Role-playing (RPG)"],
      coverImageId: "co1wyy",
      alreadyInTracker: null,
    });
    expect(results[1].alreadyInTracker).toMatchObject({ status: "completed", owned: true });
    const igdbCall = mock.calls.find((c) => c.includes("api.igdb.com"))!;
    expect(igdbCall).toBeTruthy();
    // the token is reused
    await api("/api/wishlist/search?q=another");
    expect(mock.twitchTokens).toBe(1);
  });

  it("renews the Twitch token after a 401", async () => {
    const { api, mock } = await setup();
    mock.failIgdb401Once = true;
    expect((await api("/api/wishlist/search?q=witcher")).status).toBe(200);
    expect(mock.twitchTokens).toBe(2);
  });

  it("answers 503 without IGDB keys or with ENRICH off", async () => {
    const a = await setup({ igdb: false });
    const r = await a.api("/api/wishlist/search?q=witcher");
    expect(r.status).toBe(503);
    expect((await r.json()).error.message).toMatch(/IGDB_CLIENT_ID/);
    const b = await setup({ enabled: false });
    const r2 = await b.api("/api/wishlist/search?q=witcher");
    expect(r2.status).toBe(503);
    expect((await r2.json()).error.message).toMatch(/ENRICH=off/);
    expect((await b.api("/api/prices/stores")).status).toBe(200);
  });

  it("adds an owned=false backlog game from IGDB, undoably, and refuses duplicates", async () => {
    const { api, db } = await setup();
    const res = await api("/api/wishlist", { method: "POST", json: { igdbId: 2001 } });
    expect(res.status).toBe(201);
    const { result, activityId } = await res.json();
    expect(result).toMatchObject({ title: "Hollow Knight", status: "backlog", owned: false, releaseYear: 2017, platform: "Windows", genre: "Platform", type: "Game", addedOn: "2026-12-12", artStatus: null });
    const row = await db.execute(sql`select igdb_id from games where id = ${result.id}`);
    expect(((row as unknown as { rows: { igdb_id: number }[] }).rows[0]!).igdb_id).toBe(2001);

    const dupe = await api("/api/wishlist", { method: "POST", json: { igdbId: 2001 } });
    expect(dupe.status).toBe(409);
    expect((await dupe.json()).error.details).toEqual({ gameId: result.id });
    const dupeTitle = await api("/api/wishlist", { method: "POST", json: { title: "hollow knight" } });
    expect(dupeTitle.status).toBe(409);

    const list = await (await api("/api/wishlist")).json();
    expect(list.items.map((i: { title: string }) => i.title)).toEqual(["Hollow Knight"]);
    expect(list.items[0]).toMatchObject({ igdbId: 2001, year: 2017, price: { effectiveMinor: null, currency: "GBP" } });

    expect((await api(`/api/activity/${activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect((await (await api("/api/wishlist")).json()).items).toEqual([]);
  });

  it("maps DLC and adds by title without IGDB", async () => {
    const { api } = await setup({ igdb: false });
    const r = await api("/api/wishlist", { method: "POST", json: { title: "Some Game", year: 2020, platform: "Linux" } });
    expect(r.status).toBe(201);
    expect((await r.json()).result).toMatchObject({ owned: false, status: "backlog", releaseYear: 2020, platform: "Linux" });
    const w = await setup();
    const d = await w.api("/api/wishlist", { method: "POST", json: { igdbId: 3000 } });
    expect((await d.json()).result.type).toBe("DLC");
  });

  it("refreshes prices from ITAD, respects excluded stores, and an override always wins", async () => {
    const { api, wishlist, mock } = await setup();
    const { result } = await (await api("/api/wishlist", { method: "POST", json: { igdbId: 2001 } })).json();
    await wishlist.refresher.drain();
    let item = (await (await api("/api/wishlist")).json()).items[0];
    expect(item.price).toMatchObject({ currentMinor: 1299, regularMinor: 1999, lowestMinor: 499, cutPct: 35, store: "Fanatical", source: "itad", effectiveMinor: 1299 });
    expect(item.price.checkedAt).toBeTruthy();

    const put = await api("/api/settings", { method: "PUT", json: { prices: { excludedStores: ["Fanatical"], region: "GB" } } });
    expect(put.status).toBe(200);
    const r = await api(`/api/games/${result.id}/price/refresh`, { method: "POST" });
    expect((await r.json()).store).toBe("GOG");
    expect(mock.calls.some((c) => c.includes("country=GB"))).toBe(true);

    const ov = await api(`/api/games/${result.id}/price`, { method: "PATCH", json: { overrideMinor: 800, overrideNote: "Bundle" } });
    expect(ov.status).toBe(200);
    const ovBody = await ov.json();
    expect(ovBody.result).toMatchObject({ overrideMinor: 800, overrideNote: "Bundle", effectiveMinor: 800 });
    await api(`/api/games/${result.id}/price/refresh`, { method: "POST" });
    item = (await (await api("/api/wishlist")).json()).items[0];
    expect(item.price).toMatchObject({ currentMinor: 1499, overrideMinor: 800, effectiveMinor: 800 });

    expect((await api(`/api/activity/${ovBody.activityId}/undo`, { method: "POST" })).status).toBe(200);
    item = (await (await api("/api/wishlist")).json()).items[0];
    expect(item.price).toMatchObject({ overrideMinor: null, effectiveMinor: 1499 });

    const stores = await (await api("/api/prices/stores")).json();
    expect(stores.stores).toEqual(expect.arrayContaining(["Fanatical", "GOG", "Steam"]));
  });

  it("treats a historical low in another currency as unknown", async () => {
    const { api, db, wishlist, mock } = await setup();
    mock.lowCurrency = "USD";
    const { result } = await (await api("/api/wishlist", { method: "POST", json: { igdbId: 2001 } })).json();
    await wishlist.refresher.drain();
    let item = (await (await api("/api/wishlist")).json()).items[0];
    expect(item.price).toMatchObject({ currentMinor: 1299, currency: "GBP", lowestMinor: null });
    // The same when ITAD lists no price and Steam's (GBP) stands in.
    mock.deals = [];
    await db.execute(sql`update games set steam_app_id = 440 where id = ${result.id}`);
    await api(`/api/games/${result.id}/price/refresh`, { method: "POST" });
    item = (await (await api("/api/wishlist")).json()).items[0];
    expect(item.price).toMatchObject({ currentMinor: 999, currency: "GBP", store: "Steam", lowestMinor: null });
  });

  it("falls back to Steam without an ITAD key", async () => {
    const { api, db, wishlist } = await setup({ itad: false });
    const { result } = await (await api("/api/wishlist", { method: "POST", json: { title: "Steam Game" } })).json();
    await wishlist.refresher.drain();
    // no Steam app known yet: nothing to check with
    expect((await (await api("/api/wishlist")).json()).items[0].price.checkedAt).toBeNull();
    await db.execute(sql`update games set steam_app_id = 440 where id = ${result.id}`);
    const n = await (await api("/api/wishlist/prices/refresh", { method: "POST" })).json();
    expect(n).toEqual({ queued: 1 });
    await wishlist.refresher.drain();
    expect((await (await api("/api/wishlist")).json()).items[0].price).toMatchObject({ currentMinor: 999, regularMinor: 1999, cutPct: 50, store: "Steam", source: "steam" });
    expect((await (await api("/api/prices/stores")).json()).stores).toEqual([]);
  });

  it("marking as bought removes it from the wishlist", async () => {
    const { api } = await setup();
    const { result } = await (await api("/api/wishlist", { method: "POST", json: { igdbId: 2001 } })).json();
    expect((await api(`/api/games/${result.id}`, { method: "PATCH", json: { owned: true } })).status).toBe(200);
    expect((await (await api("/api/wishlist")).json()).items).toEqual([]);
  });

  it("serves covers through the server, validates ids, and caches", async () => {
    const { api, mock, dataDir } = await setup();
    const r = await api("/api/igdb/cover/co1wyy");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/jpeg");
    expect(r.headers.get("cache-control")).toMatch(/max-age=31536000/);
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(JPEG);
    expect((await readFile(join(dataDir, "art/igdb/co1wyy.jpg"))).length).toBe(JPEG.length);
    await api("/api/igdb/cover/co1wyy");
    expect(mock.calls.filter((c) => c.includes("images.igdb.com"))).toHaveLength(1);
    expect((await api("/api/igdb/cover/..%2Fetc")).status).toBeGreaterThanOrEqual(400);
    expect((await api("/api/igdb/cover/CO1WYY")).status).toBe(400);
  });
});

describe("backup", () => {
  it("round-trips prices and igdb ids; an older backup without them restores", async () => {
    const { api, db, wishlist } = await setup();
    const { result } = await (await api("/api/wishlist", { method: "POST", json: { igdbId: 2001 } })).json();
    await wishlist.refresher.drain();
    await api(`/api/games/${result.id}/price`, { method: "PATCH", json: { overrideMinor: 700, overrideNote: "Sale" } });
    const stores = [{ store: "Steam", kind: "retail", priceMinor: 700, regularMinor: 1400, cutPct: 50, url: null, source: "steam" }];
    await db.update(schema.gamePrices).set({ stores }).where(eq(schema.gamePrices.gameId, result.id));
    await db
      .update(schema.games)
      .set({ trackAchievements: true, achievementsSyncedAt: new Date("2026-12-01T10:00:00Z") })
      .where(eq(schema.games.id, result.id));
    await db.insert(schema.achievements).values({ gameId: result.id, name: "First", steamApiName: "ACH_1" });
    await db.delete(schema.pricePoints); // the price check above recorded its own points
    await db.insert(schema.pricePoints).values({
      gameId: result.id,
      store: "Steam",
      source: "steam",
      currency: "GBP",
      priceMinor: 700,
      regularMinor: 1400,
      cutPct: 50,
      observedAt: new Date("2026-12-02T04:00:00Z"),
    });
    const backup = JSON.parse(JSON.stringify(await exportBackup(db)));
    expect(backup.games[0].igdbId).toBe(2001);
    expect(backup.gamePrices).toHaveLength(1);
    expect(backup.pricePoints).toHaveLength(1);

    const target = await testDb();
    handles.push(target);
    const restored = await restoreBackup(target.db, backup, "ui");
    expect(restored.result).toMatchObject({ games: 1, gamePrices: 1, pricePoints: 1, achievements: 1 });
    const again = await exportBackup(target.db);
    expect(again.gamePrices).toEqual(backup.gamePrices);
    expect(again.gamePrices[0]!.stores).toEqual(stores);
    expect(again.pricePoints).toEqual(backup.pricePoints);
    expect(again.achievements[0]!.steamApiName).toBe("ACH_1");
    expect(again.games[0]!.trackAchievements).toBe(true);
    expect(again.games[0]!.achievementsSyncedAt).toBe("2026-12-01T10:00:00.000Z");
    expect(again.games[0]!.igdbId).toBe(2001);

    const old = JSON.parse(JSON.stringify(backup));
    delete old.gamePrices;
    delete old.pricePoints;
    for (const g of old.games) {
      delete g.igdbId;
      delete g.trackAchievements;
      delete g.achievementsSyncedAt;
    }
    for (const a of old.achievements) delete a.steamApiName;
    const third = await testDb();
    handles.push(third);
    const r2 = await restoreBackup(third.db, old, "ui");
    expect(r2.result).toMatchObject({ games: 1, gamePrices: 0, pricePoints: 0 });
    const oldBack = await exportBackup(third.db);
    expect(oldBack.games[0]!.trackAchievements).toBeNull();
    expect(oldBack.achievements[0]!.steamApiName).toBeNull();
    expect((await exportBackup(third.db)).games[0]!.igdbId).toBeNull();
  });
});
