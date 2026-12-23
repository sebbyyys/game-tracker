import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { games } from "../src/db/schema.ts";
import { fetchedArtFile } from "../src/enrich/art-slots.ts";
import { Enricher } from "../src/enrich/enricher.ts";
import { expandAbbreviations, normalizeTitle } from "../src/enrich/match.ts";
import { downloadSteamCover, HttpClient, RateLimitedError, type FetchLike } from "../src/enrich/sources.ts";
import { findWikiCover, splitDisambiguator } from "../src/enrich/wikipedia.ts";
import { setGameinfoHttp } from "../src/routes/gameinfo.ts";
import { testApp } from "./app-helpers.ts";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);

describe("abbreviations", () => {
  it("normalises shorthand to the same key as the full title", () => {
    const key = normalizeTitle("Grand Theft Auto VI");
    for (const t of ["GTA VI", "GTA 6", "Grand Theft Auto 6", "GTA vi"]) expect(normalizeTitle(t)).toBe(key);
  });
  it("expands a few series names conservatively", () => {
    expect(expandAbbreviations("RDR2")).toBe("Red Dead Redemption 2");
    expect(expandAbbreviations("RDR")).toBe("Red Dead Redemption");
    expect(expandAbbreviations("CoD: Black Ops")).toBe("Call of Duty: Black Ops");
    expect(expandAbbreviations("MGS 3")).toBe("Metal Gear Solid 3");
    expect(expandAbbreviations("FF7 Remake")).toBe("Final Fantasy 7 Remake");
    expect(expandAbbreviations("FF VII")).toBe("Final Fantasy VII");
    expect(expandAbbreviations("KH2")).toBe("Kingdom Hearts 2");
    expect(expandAbbreviations("TES V: Skyrim")).toBe("The Elder Scrolls V: Skyrim");
    // left alone
    for (const t of ["FF Remake", "Fight Fighters", "Hollow Knight", "Tes", "Cod Quest", "RDRX"]) expect(expandAbbreviations(t)).toBe(t);
    expect(expandAbbreviations("FFXV")).toBe("Final Fantasy XV");
  });
  it("splits Wikipedia disambiguators", () => {
    expect(splitDisambiguator("Grand Theft Auto VI")).toEqual({ name: "Grand Theft Auto VI", year: null });
    expect(splitDisambiguator("Doom (video game)")).toEqual({ name: "Doom", year: null });
    expect(splitDisambiguator("Doom (2016 video game)")).toEqual({ name: "Doom", year: 2016 });
    expect(splitDisambiguator("Doom (franchise)")).toEqual({ name: "Doom (franchise)", year: null });
  });
});

interface Wiki {
  search: { title: string; pageid: number }[];
  summaries: Record<string, { description: string; pageid: number; originalimage?: { source: string }; thumbnail?: { source: string } }>;
  requests: string[];
  status429?: boolean;
}
function wikiFetch(w: Wiki): FetchLike {
  return async (url) => {
    w.requests.push(url);
    const u = new URL(url);
    if (u.hostname === "en.wikipedia.org" && u.pathname === "/w/api.php") {
      if (w.status429) return new Response("slow", { status: 429, headers: { "retry-after": "120" } });
      return Response.json({ query: { search: w.search } });
    }
    if (u.hostname === "en.wikipedia.org" && u.pathname.startsWith("/api/rest_v1/page/summary/")) {
      const s = w.summaries[decodeURIComponent(u.pathname.split("/").pop()!)];
      return s ? Response.json({ type: "standard", ...s }) : new Response("nope", { status: 404 });
    }
    if (u.hostname === "upload.wikimedia.org") return new Response(JPEG, { headers: { "content-type": "image/jpeg" } });
    if (u.hostname === "store.steampowered.com" || u.hostname === "backloggd.com") return Response.json({ items: [], suggestions: [] });
    return new Response("nope", { status: 404 });
  };
}
const GTA = (extra: Partial<Wiki["summaries"][string]> = {}) => ({
  description: "2026 action-adventure video game",
  pageid: 777,
  originalimage: { source: "https://upload.wikimedia.org/wikipedia/en/gta6.jpg" },
  ...extra,
});

describe("Wikipedia cover finder", () => {
  const find = (w: Wiki, title: string, year: number | null = null) => findWikiCover(new HttpClient(wikiFetch(w), { "*": 0 }, async () => {}), title, year);

  it("accepts an article whose title equals the game and whose summary says video game", async () => {
    const w: Wiki = { search: [{ title: "Grand Theft Auto", pageid: 1 }, { title: "Grand Theft Auto VI", pageid: 777 }], summaries: { Grand_Theft_Auto_VI: GTA() }, requests: [] };
    expect(await find(w, "GTA VI")).toMatchObject({ pageId: 777, imageUrl: "https://upload.wikimedia.org/wikipedia/en/gta6.jpg" });
    expect(w.requests[0]).toContain("srsearch=GTA+VI+video+game");
  });
  it("accepts a disambiguated title and falls back to the thumbnail", async () => {
    const w: Wiki = {
      search: [{ title: "Doom (2016 video game)", pageid: 5 }],
      summaries: { "Doom_(2016_video_game)": { description: "2016 video game", pageid: 5, thumbnail: { source: "https://upload.wikimedia.org/t/doom.jpg" } } },
      requests: [],
    };
    expect(await find(w, "Doom", 2016)).toMatchObject({ pageId: 5, imageUrl: "https://upload.wikimedia.org/t/doom.jpg" });
    expect(await find(w, "Doom", 1993)).toBeNull(); // year in the title is more than a year off
  });
  it("rejects near misses, non-games and foreign image hosts", async () => {
    const w: Wiki = {
      search: [{ title: "Hollow Knight: Silksong", pageid: 1 }, { title: "Hollow", pageid: 2 }],
      summaries: { "Hollow_Knight:_Silksong": GTA(), Hollow: { description: "2020 film", pageid: 2, originalimage: { source: "https://upload.wikimedia.org/x.jpg" } } },
      requests: [],
    };
    expect(await find(w, "Hollow Knight")).toBeNull();
    expect(await find(w, "Hollow")).toBeNull(); // description is not a video game
    w.search = [{ title: "Evil", pageid: 3 }];
    w.summaries.Evil = { description: "video game", pageid: 3, originalimage: { source: "https://evil.example/x.jpg" } };
    expect(await find(w, "Evil")).toBeNull();
  });
  it("treats a 429 as a rate limit with Retry-After", async () => {
    const w: Wiki = { search: [], summaries: {}, requests: [], status429: true };
    const err = await find(w, "Anything").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitedError);
    expect((err as RateLimitedError).retryAfterMs).toBe(120_000);
  });
});

describe("Wikipedia in the art chain", () => {
  let dataDir: string;
  let t: Awaited<ReturnType<typeof testApp>>;
  let w: Wiki;
  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "gt-wiki-"));
    w = { search: [{ title: "Grand Theft Auto VI", pageid: 777 }], summaries: { Grand_Theft_Auto_VI: GTA() }, requests: [] };
    t = await testApp({ DATA_DIR: dataDir }, { enricher: (db) => new Enricher({ db, dataDir, fetch: wikiFetch(w), gaps: { "*": 0 } }) });
  });
  afterEach(async () => {
    await t.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const add = async (json: object) => ((await (await t.api("/api/games", { method: "POST", json })).json()) as any).result; // eslint-disable-line @typescript-eslint/no-explicit-any
  const game = async (id: number) => ((await (await t.api(`/api/games/${id}`)).json()) as any).game; // eslint-disable-line @typescript-eslint/no-explicit-any

  it("stores the cover and serves it as the header", async () => {
    const g = await add({ title: "GTA VI" });
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artStatus: "found", steamAppId: null, artKinds: ["header"] });
    const f = await fetchedArtFile(dataDir, { id: g.id, steamAppId: null }, "header");
    expect(f!.file).toBe(path.join(dataDir, "art", "wiki", "777", "header.jpg"));
    expect(JSON.parse(await readFile(path.join(dataDir, "art", "wiki", "index.json"), "utf8"))).toEqual({ [g.id]: 777 });
    expect((await t.api(`/api/games/${g.id}/art/header`)).status).toBe(200);
    expect((await t.api(`/api/games/${g.id}/art/hero`)).status).toBe(404);
  });

  it("stays not_found when Wikipedia has no matching article", async () => {
    w.search = [];
    const g = await add({ title: "Nobody Heard Of This" });
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artStatus: "not_found", artKinds: [] });
  });

  it("pauses (and leaves the game queued) when Wikipedia rate-limits", async () => {
    w.status429 = true;
    const g = await add({ title: "GTA VI" });
    await t.enricher!.drain();
    expect(t.enricher!.paused).toBe(true);
    expect(t.enricher!.lastError).toContain("Wikipedia");
    expect((await game(g.id)).artStatus).toBe("pending");
  });
});

describe("not_found never sticks", () => {
  let dataDir: string;
  let t: Awaited<ReturnType<typeof testApp>>;
  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "gt-stale-"));
    t = await testApp({ DATA_DIR: dataDir }, { enricher: (db) => new Enricher({ db, dataDir, fetch: wikiFetch({ search: [], summaries: {}, requests: [] }), gaps: { "*": 0 } }) });
  });
  afterEach(async () => {
    await t.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const status = async (id: number) => (await t.db.select({ s: games.artStatus }).from(games).where(eq(games.id, id)))[0]!.s;

  it("requeues week-old not_found games, a batch at a time", async () => {
    const mk = async (title: string, daysAgo: number) => {
      const g = ((await (await t.api("/api/games", { method: "POST", json: { title } })).json()) as any).result; // eslint-disable-line @typescript-eslint/no-explicit-any
      await t.db.update(games).set({ artStatus: "not_found", enrichedAt: new Date(Date.now() - daysAgo * 86_400_000) }).where(eq(games.id, g.id));
      return g.id as number;
    };
    const old1 = await mk("Old One", 10);
    const old2 = await mk("Old Two", 9);
    const fresh = await mk("Fresh", 2);
    expect(await t.enricher!.requeueStale(1)).toBe(1); // oldest first, batch of one
    expect(await status(old1)).toBeNull();
    expect(await status(old2)).toBe("not_found");
    expect(await t.enricher!.requeueStale(5)).toBe(1);
    expect(await status(old2)).toBeNull();
    expect(await status(fresh)).toBe("not_found");
  });

  it("requeues every not_found game once when the set of sources changes", async () => {
    const g = ((await (await t.api("/api/games", { method: "POST", json: { title: "Lost Game" } })).json()) as any).result; // eslint-disable-line @typescript-eslint/no-explicit-any
    await t.db.update(games).set({ artStatus: "not_found" }).where(eq(games.id, g.id));
    expect(await t.enricher!.checkSources()).toBe(1); // no sources.json yet
    expect(JSON.parse(await readFile(path.join(dataDir, "art", "sources.json"), "utf8")).sources).toEqual(["steam", "wikipedia"]);
    await t.db.update(games).set({ artStatus: "not_found" }).where(eq(games.id, g.id));
    expect(await t.enricher!.checkSources()).toBe(0); // same set: nothing
    expect(await status(g.id)).toBe("not_found");
    // a new key: another Enricher over the same data dir with SteamGridDB on
    const withKey = new Enricher({ db: t.db, dataDir, fetch: wikiFetch({ search: [], summaries: {}, requests: [] }), gaps: { "*": 0 }, steamGridDbKey: "k" });
    expect(await withKey.checkSources()).toBe(1);
    expect(await status(g.id)).toBeNull();
    expect(await withKey.checkSources()).toBe(0);
  });
});

describe("GET /api/enrich/sources", () => {
  it("reports what is configured, never keys", async () => {
    const t = await testApp({ STEAMGRIDDB_API_KEY: "sgdb-secret", IGDB_CLIENT_ID: "cid", IGDB_CLIENT_SECRET: "csecret", STEAM_API_KEY: "sk" });
    const res = await t.api("/api/enrich/sources");
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ enrich: true, steam: false, igdb: true, steamgriddb: true, itad: false, ggdeals: false, wikipedia: true });
    for (const secret of ["sgdb-secret", "csecret", "cid"]) expect(text).not.toContain(secret);
    await t.close();
    const off = await testApp({ ENRICH: "off" });
    expect(await (await off.api("/api/enrich/sources")).json()).toMatchObject({ enrich: false, wikipedia: false });
    await off.close();
  });
});

describe("Steam portrait cover", () => {
  it("tries the four URLs in order and caches the answer, misses included", async () => {
    const calls: string[] = [];
    const fetch: FetchLike = async (url) => {
      calls.push(url);
      return url.includes("cdn.akamai.steamstatic.com") && url.endsWith("library_600x900.jpg") && url.includes("/apps/11/") ? new Response(JPEG) : new Response("no", { status: 404 });
    };
    const http = new HttpClient(fetch, { "*": 0 }, async () => {});
    expect(await downloadSteamCover(http, 11)).toMatchObject({ ext: "jpg" });
    expect(calls.map((c) => c.replace(/^https:\/\/|\/apps\/11/g, ""))).toEqual([
      "shared.akamai.steamstatic.com/store_item_assets/steam/library_600x900_2x.jpg",
      "shared.akamai.steamstatic.com/store_item_assets/steam/library_600x900.jpg",
      "cdn.akamai.steamstatic.com/steam/library_600x900_2x.jpg",
      "cdn.akamai.steamstatic.com/steam/library_600x900.jpg",
    ]);

    const t = await testApp({ AUTH_MODE: "none" });
    const seen: string[] = [];
    setGameinfoHttp(new HttpClient(async (url) => (seen.push(url), url.includes("/apps/22/") ? new Response(JPEG) : new Response("no", { status: 404 })), { "*": 0 }, async () => {}));
    const ok = await t.app.request("/api/gameinfo/steam-cover/22", { headers: { "x-gt-client": "1" } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/jpeg");
    await t.app.request("/api/gameinfo/steam-cover/22", { headers: { "x-gt-client": "1" } });
    expect(seen.length).toBe(1);
    expect((await t.app.request("/api/gameinfo/steam-cover/33", { headers: { "x-gt-client": "1" } })).status).toBe(404);
    const n = seen.length;
    expect((await t.app.request("/api/gameinfo/steam-cover/33", { headers: { "x-gt-client": "1" } })).status).toBe(404);
    expect(seen.length).toBe(n);
    await t.close();
  });
});
