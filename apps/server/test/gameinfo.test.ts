import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import type { DbHandle } from "../src/db/client.ts";
import { HttpClient } from "../src/enrich/sources.ts";
import { loadEnv } from "../src/env.ts";
import { setGameinfoHttp, trimSummary } from "../src/routes/gameinfo.ts";
import { createGame } from "../src/services/index.ts";
import { createWishlist } from "../src/wishlist/index.ts";
import { testDb } from "./helpers.ts";

const handles: DbHandle[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const h of handles.splice(0)) await h.close();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]);
const long = "Word ".repeat(200);

function makeFetch(calls: string[]) {
  return async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    const u = new URL(url);
    const j = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    if (u.hostname === "id.twitch.tv") return j({ access_token: "tok", expires_in: 3600 });
    if (u.hostname === "api.igdb.com" && u.pathname === "/v4/game_time_to_beats") {
      return j([
        { game_id: 2001, hastily: 5 * 3600, normally: 9 * 3600 + 1800, completely: 31 * 3600 },
        { game_id: 1942, hastily: 0, normally: 0, completely: 0 },
      ]);
    }
    if (u.hostname === "api.igdb.com" && u.pathname === "/v4/games") {
      return j([
        { id: 2001, name: "Hollow Knight", first_release_date: 1487894400, platforms: [{ name: "Linux" }], genres: [{ name: "Platform" }], cover: { image_id: "co1rgi" }, game_type: 0, total_rating: 90.4, summary: long, external_games: [{ category: 13, uid: "x" }, { category: 1, uid: "367520" }] },
        { id: 1942, name: "The Witcher 3: Wild Hunt", first_release_date: 1431993600, platforms: [{ name: "PC (Microsoft Windows)" }], genres: [], game_type: 0 },
      ]);
    }
    if (u.hostname === "store.steampowered.com" && u.pathname === "/api/storesearch/") {
      return j({ items: [{ type: "app", id: 367520, name: "Hollow Knight" }, { type: "sub", id: 5, name: "Bundle" }] });
    }
    if (u.hostname.endsWith("steamstatic.com")) return new Response(JPEG, { status: 200, headers: { "content-type": "image/jpeg" } });
    return j({}, 404);
  };
}

async function setup(opts: { igdb?: boolean; enrich?: boolean } = {}) {
  const handle = await testDb();
  handles.push(handle);
  const dataDir = await mkdtemp(join(tmpdir(), "gt-gi-"));
  dirs.push(dataDir);
  const calls: string[] = [];
  const fetch = makeFetch(calls) as never;
  setGameinfoHttp(new HttpClient(fetch, { "*": 0 }, async () => {}));
  const enabled = opts.enrich ?? true;
  const wishlist = createWishlist({ db: handle.db, dataDir, enabled, igdbKeys: opts.igdb === false ? null : { clientId: "id", clientSecret: "s" }, fetch, gaps: { "*": 0 }, gapMs: 0 });
  const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none", DATA_DIR: dataDir, ENRICH: enabled ? "on" : "off" } as NodeJS.ProcessEnv);
  const app = createApp({ db: handle.db, env, ping: handle.ping, today: () => "2026-12-12", version: "t", wishlist });
  const get = (path: string) => app.request(path, { headers: { "x-gt-client": "1" } });
  return { get, db: handle.db, calls };
}

describe("trimSummary", () => {
  it("keeps short text, trims long text at a word", () => {
    expect(trimSummary("  A  short\n one ")).toBe("A short one");
    expect(trimSummary(null)).toBeNull();
    const t = trimSummary(long)!;
    expect(t.length).toBeLessThanOrEqual(401);
    expect(t.endsWith("…")).toBe(true);
  });
});

describe("GET /api/gameinfo/search", () => {
  it("returns rich candidates with IGDB time-to-beat in minutes and the tracker flag", async () => {
    const { get, db, calls } = await setup();
    await createGame(db, { title: "Hollow Knight", status: "completed" }, "ui");
    const res = await get("/api/gameinfo/search?q=hollow");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { source: string; results: any[] }; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(body.source).toBe("igdb");
    const hk = body.results[0];
    expect(hk).toMatchObject({ igdbId: 2001, title: "Hollow Knight", year: 2017, platforms: ["Linux"], genres: ["Platform"], rating: 90, coverImageId: "co1rgi", steamAppId: 367520, times: { mainMin: 300, extraMin: 570, fullMin: 1860 } });
    expect(hk.summary.length).toBeLessThanOrEqual(401);
    expect(hk.alreadyInTracker).toMatchObject({ status: "completed" });
    expect(body.results[1]).toMatchObject({ igdbId: 1942, times: null, alreadyInTracker: null, steamAppId: null });
    expect(calls.filter((c) => c.includes("game_time_to_beats"))).toHaveLength(1); // one batched query
    expect(calls.some((c) => c.includes("howlongtobeat"))).toBe(false);
  });

  it("falls back to Steam when IGDB keys are missing, and serves the header picture itself", async () => {
    const { get } = await setup({ igdb: false });
    const res = await get("/api/gameinfo/search?q=hollow%20knight");
    const body = (await res.json()) as { source: string; results: any[] }; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(body.source).toBe("steam");
    expect(body.results).toHaveLength(1);
    expect(body.results[0]).toMatchObject({ igdbId: null, title: "Hollow Knight", steamAppId: 367520, coverImageId: null, times: null });
    const img = await get("/api/gameinfo/steam-header/367520");
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/jpeg");
  });

  it("answers 503 with a clear message when ENRICH=off, and rejects short queries", async () => {
    const off = await setup({ enrich: false });
    const res = await off.get("/api/gameinfo/search?q=hollow");
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/ENRICH=off/);
    expect((await off.get("/api/gameinfo/search?q=h")).status).toBe(400);
  });
});

describe("search with shorthand titles", () => {
  const steamOnly = (items: Record<string, { id: number; name: string }[]>, calls: string[]) =>
    (async (url: string) => {
      const u = new URL(url);
      calls.push(url);
      if (u.hostname === "store.steampowered.com") return Response.json({ items: (items[u.searchParams.get("term")!] ?? []).map((i) => ({ type: "app", ...i })) });
      return new Response("no", { status: 404 });
    }) as never;

  it("finds Grand Theft Auto VI for 'GTA VI' on the Steam fallback, exact title first", async () => {
    const handle = await testDb();
    handles.push(handle);
    const dataDir = await mkdtemp(join(tmpdir(), "gt-gi-"));
    dirs.push(dataDir);
    const calls: string[] = [];
    setGameinfoHttp(
      new HttpClient(
        steamOnly(
          {
            "GTA VI": [{ id: 1, name: "GTA VI Fan Soundtrack" }],
            "Grand Theft Auto VI": [{ id: 2, name: "Grand Theft Auto V" }, { id: 3, name: "Grand Theft Auto VI" }, { id: 1, name: "GTA VI Fan Soundtrack" }],
          },
          calls,
        ),
        { "*": 0 },
        async () => {},
      ),
    );
    const wishlist = createWishlist({ db: handle.db, dataDir, enabled: true, igdbKeys: null, fetch: (async () => new Response("no", { status: 404 })) as never, gaps: { "*": 0 }, gapMs: 0 });
    const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none", DATA_DIR: dataDir, ENRICH: "on" } as NodeJS.ProcessEnv);
    const app = createApp({ db: handle.db, env, ping: handle.ping, today: () => "2026-12-12", version: "t", wishlist });
    const res = await app.request("/api/gameinfo/search?q=GTA%20VI", { headers: { "x-gt-client": "1" } });
    const body = (await res.json()) as { source: string; results: { title: string; steamAppId: number }[] };
    expect(body.source).toBe("steam");
    expect(body.results.map((r) => r.title)).toEqual(["Grand Theft Auto VI", "GTA VI Fan Soundtrack", "Grand Theft Auto V"]);
    expect(calls.filter((c) => c.includes("storesearch"))).toHaveLength(2); // raw and expanded
    expect(body.results.filter((r) => r.steamAppId === 1)).toHaveLength(1); // de-duplicated
  });

  it("merges IGDB results for the raw and expanded query by IGDB id", async () => {
    const handle = await testDb();
    handles.push(handle);
    const dataDir = await mkdtemp(join(tmpdir(), "gt-gi-"));
    dirs.push(dataDir);
    const queries: string[] = [];
    const fetch = (async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (u.hostname === "id.twitch.tv") return Response.json({ access_token: "tok", expires_in: 3600 });
      if (u.hostname === "api.igdb.com" && u.pathname === "/v4/games") {
        const q = /^search "(.*)";/.exec(String(init?.body ?? ""))?.[1] ?? "";
        queries.push(q);
        return Response.json(
          q === "GTA VI"
            ? [{ id: 50, name: "GTA VI Mod Pack", game_type: 0 }]
            : [{ id: 50, name: "GTA VI Mod Pack", game_type: 0 }, { id: 60, name: "Grand Theft Auto VI", first_release_date: 1800000000, game_type: 0 }],
        );
      }
      return Response.json([]);
    }) as never;
    setGameinfoHttp(new HttpClient(fetch, { "*": 0 }, async () => {}));
    const wishlist = createWishlist({ db: handle.db, dataDir, enabled: true, igdbKeys: { clientId: "id", clientSecret: "s" }, fetch, gaps: { "*": 0 }, gapMs: 0 });
    const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none", DATA_DIR: dataDir, ENRICH: "on" } as NodeJS.ProcessEnv);
    const app = createApp({ db: handle.db, env, ping: handle.ping, today: () => "2026-12-12", version: "t", wishlist });
    const body = (await (await app.request("/api/gameinfo/search?q=GTA%20VI", { headers: { "x-gt-client": "1" } })).json()) as { source: string; results: { igdbId: number }[] };
    expect(queries.sort()).toEqual(["GTA VI", "Grand Theft Auto VI"]);
    expect(body.source).toBe("igdb");
    expect(body.results.map((r) => r.igdbId)).toEqual([60, 50]);
  });
});

describe("search: Wikipedia for games no store lists", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  async function boot(steamItems: Record<string, { id: number; name: string }[]>) {
    const handle = await testDb();
    handles.push(handle);
    const dataDir = await mkdtemp(join(tmpdir(), "gt-gi-"));
    dirs.push(dataDir);
    const calls: string[] = [];
    const fetch = (async (url: string) => {
      calls.push(url);
      const u = new URL(url);
      if (u.hostname === "store.steampowered.com") return Response.json({ items: (steamItems[u.searchParams.get("term")!] ?? []).map((i) => ({ type: "app", ...i })) });
      if (u.hostname === "en.wikipedia.org") {
        if (u.searchParams.get("generator") === "search") {
          return Response.json({
            query: {
              pages: {
                "1": { pageid: 1, title: "Grand Theft Auto", index: 2, terms: { description: ["video game series"] } },
                "777": {
                  pageid: 777,
                  title: "Grand Theft Auto VI",
                  index: 1,
                  extract: "Grand Theft Auto VI is an upcoming action-adventure game.",
                  terms: { description: ["2026 action-adventure video game"] },
                },
                "5": { pageid: 5, title: "Grand Theft Auto VI: The Album", index: 4, terms: { description: ["2026 video game compilation soundtrack album"] } },
                "9": { pageid: 9, title: "Grand Theft Auto V", index: 3, terms: { description: ["2013 video game"] } },
              },
            },
          });
        }
        const summary = /\/page\/summary\/(.+)$/.exec(u.pathname)?.[1];
        if (summary === "Grand_Theft_Auto_VI") return Response.json({ originalimage: { source: "https://upload.wikimedia.org/wikipedia/en/gta6.png" } });
        if (summary === "Other_Game") return Response.json({ thumbnail: { source: "https://upload.wikimedia.org/wikipedia/en/other.png" } });
        if (u.searchParams.get("pageids") === "888") return Response.json({ query: { pages: { "888": { pageid: 888, title: "Other Game" } } } });
        return summary ? new Response("x", { status: 404 }) : Response.json({ query: { pages: {} } });
      }
      if (u.hostname === "upload.wikimedia.org") return new Response(PNG, { headers: { "content-type": "image/png" } });
      return new Response("no", { status: 404 });
    }) as never;
    setGameinfoHttp(new HttpClient(fetch, { "*": 0 }, async () => {}));
    const wishlist = createWishlist({ db: handle.db, dataDir, enabled: true, igdbKeys: null, fetch, gaps: { "*": 0 }, gapMs: 0 });
    const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none", DATA_DIR: dataDir, ENRICH: "on" } as NodeJS.ProcessEnv);
    const app = createApp({ db: handle.db, env, ping: handle.ping, today: () => "2026-12-12", version: "t", wishlist });
    return { get: (p: string) => app.request(p, { headers: { "x-gt-client": "1" } }), calls };
  }

  it("returns a wiki candidate with year and page id, one Wikipedia request, exact title first", async () => {
    const { get, calls } = await boot({ "Grand Theft Auto VI": [{ id: 2, name: "Grand Theft Auto V" }] });
    const body = (await (await get("/api/gameinfo/search?q=GTA%20VI")).json()) as { source: string; results: any[] }; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(body.source).toBe("steam");
    expect(body.results[0]).toMatchObject({ title: "Grand Theft Auto VI", year: 2026, wikiPageId: 777, steamAppId: null, igdbId: null, coverImageId: null, times: null, summary: expect.stringContaining("upcoming") });
    // Steam's Grand Theft Auto V wins the tie with the wiki page of the same title; the series page is dropped
    expect(body.results.map((r) => r.title)).toEqual(["Grand Theft Auto VI", "Grand Theft Auto V"]);
    expect(body.results[1]).toMatchObject({ steamAppId: 2, wikiPageId: null });
    expect(calls.filter((c) => c.includes("en.wikipedia.org"))).toHaveLength(1);
  });

  it("serves the wiki cover through the server and caches it", async () => {
    const { get, calls } = await boot({});
    await get("/api/gameinfo/search?q=Grand%20Theft%20Auto%20VI");
    const img = await get("/api/gameinfo/wiki-cover/777");
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");
    await get("/api/gameinfo/wiki-cover/777");
    expect(calls.filter((c) => c.includes("upload.wikimedia.org"))).toHaveLength(1);
    expect((await get("/api/gameinfo/wiki-cover/888")).status).toBe(200); // looked up by page id
    expect((await get("/api/gameinfo/wiki-cover/12345")).status).toBe(404);
  });
});
