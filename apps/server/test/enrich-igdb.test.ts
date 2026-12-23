import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { games } from "../src/db/schema.ts";
import { fetchedArtFile } from "../src/enrich/art-slots.ts";
import { Enricher } from "../src/enrich/enricher.ts";
import { findIgdbGame } from "../src/enrich/igdb-art.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { IgdbClient } from "../src/wishlist/igdb.ts";
import { testApp } from "./app-helpers.ts";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);

interface RawIgdb {
  id: number;
  name: string;
  year?: number;
  type?: number;
  cover?: string;
}
interface Web {
  /** IGDB search text → results. */
  search: Record<string, RawIgdb[]>;
  byId: Record<number, RawIgdb>;
  artworks: Record<number, { image_id: string; width: number; height: number }[]>;
  screenshots: Record<number, { image_id: string; width: number; height: number }[]>;
  steam: Record<string, { id: number; name: string }[]>;
  sgdb: boolean;
  requests: string[];
  authHeaders: (string | null)[];
}

const raw = (g: RawIgdb) => ({
  id: g.id,
  name: g.name,
  first_release_date: g.year ? Date.UTC(g.year, 5, 1) / 1000 : undefined,
  game_type: g.type ?? 0,
  cover: g.cover ? { image_id: g.cover } : undefined,
});

function fakeFetch(web: Web): FetchLike {
  return async (url, init) => {
    web.requests.push(url);
    const u = new URL(url);
    if (u.hostname === "store.steampowered.com" && u.pathname === "/api/storesearch/") {
      return Response.json({ items: (web.steam[u.searchParams.get("term")!] ?? []).map((i) => ({ type: "app", ...i })) });
    }
    if (u.hostname.endsWith("steamstatic.com")) {
      return u.pathname.includes("/steam/apps/77/") && u.hostname.startsWith("cdn") ? new Response(JPEG, { headers: { "content-type": "image/jpeg" } }) : new Response("nope", { status: 404 });
    }
    if (u.hostname === "backloggd.com") return Response.json({ suggestions: [] });
    if (u.hostname === "www.steamgriddb.com") return Response.json({ success: true, data: [] });
    if (u.hostname === "id.twitch.tv") return Response.json({ access_token: "tok", expires_in: 3600 });
    if (u.hostname === "api.igdb.com") {
      web.authHeaders.push(new Headers(init?.headers).get("authorization"));
      const body = String(init?.body ?? "");
      const endpoint = u.pathname.replace("/v4/", "");
      if (endpoint === "games") {
        const s = /^search "(.*)";/.exec(body);
        if (s) return Response.json((web.search[s[1]!] ?? []).map(raw));
        const id = /where id = (\d+)/.exec(body);
        return Response.json(id && web.byId[Number(id[1])] ? [raw(web.byId[Number(id[1])]!)] : []);
      }
      const gid = Number(/where game = (\d+)/.exec(body)?.[1]);
      if (endpoint === "artworks") return Response.json(web.artworks[gid] ?? []);
      if (endpoint === "screenshots") return Response.json(web.screenshots[gid] ?? []);
    }
    if (u.hostname === "images.igdb.com") return new Response(JPEG, { headers: { "content-type": "image/jpeg" } });
    return new Response("not found", { status: 404 });
  };
}

describe("IGDB art fallback", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let web: Web;
  let dataDir: string;
  const make = async (opts: { igdb: boolean; sgdb?: boolean }) => {
    t = await testApp({ DATA_DIR: dataDir }, {
      enricher: (db) => {
        const fetch = fakeFetch(web);
        const igdb = opts.igdb ? new IgdbClient({ clientId: "cid", clientSecret: "shh" }, { fetch, gaps: { "*": 0 } }) : null;
        return new Enricher({ db, dataDir, fetch, gaps: { "*": 0 }, steamGridDbKey: opts.sgdb ? "sgdb-key" : "", igdb });
      },
    });
  };
  const add = async (json: object) => ((await (await t.api("/api/games", { method: "POST", json })).json()) as any).result; // eslint-disable-line @typescript-eslint/no-explicit-any
  const game = async (id: number) => ((await (await t.api(`/api/games/${id}`)).json()) as any).game; // eslint-disable-line @typescript-eslint/no-explicit-any
  const igdbCalls = () => web.requests.filter((u) => u.includes("igdb.com") || u.includes("twitch.tv"));

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "gt-igdb-"));
    web = {
      search: {
        "Grand Theft Auto VI": [{ id: 9001, name: "Grand Theft Auto VI", year: 2026, cover: "co1gta" }],
        "Old Obscure Game": [{ id: 9002, name: "Old Obscure Game", year: 1998, cover: "co2old" }],
        "Hollow Knight": [{ id: 9003, name: "Hollow Knight: Silksong", year: 2025, cover: "co3sil" }],
        "Unreleased Cover Only": [{ id: 9006, name: "Unreleased Cover Only", year: 2027, cover: "co6unr" }],
        "Year Mismatch": [{ id: 9004, name: "Year Mismatch", year: 2010, cover: "co4ym" }],
        "Plain Game": [
          { id: 9005, name: "Plain Game", year: 2020, type: 1, cover: "co5dlc" }, // a DLC with the same name
        ],
      },
      byId: { 9100: { id: 9100, name: "Direct Game", year: 2001, cover: "co9direct" } },
      artworks: { 9001: [{ image_id: "arSmall", width: 800, height: 450 }, { image_id: "arBig", width: 3840, height: 2160 }] },
      screenshots: { 9002: [{ image_id: "ss1", width: 640, height: 480 }, { image_id: "ss2", width: 1920, height: 1080 }], 9100: [] },
      steam: {},
      sgdb: false,
      requests: [],
      authHeaders: [],
    };
  });
  afterEach(async () => {
    await t.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("fills a game Steam and SteamGridDB miss: largest artwork as hero, cover as header, source tracked by IGDB id", async () => {
    await make({ igdb: true, sgdb: true });
    const g = await add({ title: "GTA VI", releaseYear: 2026 });
    web.search["Grand Theft Auto VI"]![0]!.name = "Grand Theft Auto VI";
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artStatus: "found", steamAppId: null, artKinds: ["hero", "header"] });
    expect(web.requests.some((u) => u.includes("images.igdb.com/igdb/image/upload/t_1080p/arBig.jpg"))).toBe(true);
    expect(web.requests.some((u) => u.includes("t_720p/co1gta.jpg"))).toBe(true);
    expect(web.requests.some((u) => u.includes("arSmall"))).toBe(false);
    const f = await fetchedArtFile(dataDir, { id: g.id, steamAppId: null }, "header");
    expect(f).toMatchObject({ type: "image/jpeg" });
    expect(f!.file).toBe(path.join(dataDir, "art", "igdb", "9001", "header.jpg"));
    expect((await t.api(`/api/games/${g.id}/art/hero`)).status).toBe(200);
    expect((await t.api(`/api/games/${g.id}/art/logo`)).status).toBe(404);
    expect(JSON.stringify(await game(g.id))).not.toContain("shh");
  });

  it("uses just the cover for an unreleased game with no artwork or screenshots", async () => {
    await make({ igdb: true });
    const g = await add({ title: "Unreleased Cover Only", releaseYear: 2027 });
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artStatus: "found", artKinds: ["header"] });
    expect(web.requests.some((u) => u.includes("t_720p/co6unr.jpg"))).toBe(true);
  });

  it("falls back to screenshots when there is no artwork", async () => {
    await make({ igdb: true });
    const g = await add({ title: "Old Obscure Game", releaseYear: 1998 });
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artStatus: "found", artKinds: ["hero", "header"] });
    expect(web.requests.some((u) => u.includes("t_1080p/ss2.jpg"))).toBe(true);
  });

  it("is used only after Steam misses: no IGDB calls when Steam matches", async () => {
    await make({ igdb: true });
    web.steam["Old Obscure Game"] = [{ id: 77, name: "Old Obscure Game" }];
    const g = await add({ title: "Old Obscure Game", releaseYear: 1998 });
    await t.enricher!.drain();
    expect((await game(g.id)).steamAppId).toBe(77);
    expect(igdbCalls()).toHaveLength(0);
  });

  it("uses games.igdb_id directly, without searching", async () => {
    await make({ igdb: true });
    const g = await add({ title: "Some Name IGDB Does Not Spell The Same" });
    await t.db.update(games).set({ igdbId: 9100 }).where(eq(games.id, g.id));
    web.screenshots[9100] = [{ image_id: "dss", width: 1920, height: 1080 }];
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artStatus: "found", artKinds: ["hero", "header"] });
    expect(web.requests.some((u) => u.includes("t_720p/co9direct.jpg"))).toBe(true);
    expect((await fetchedArtFile(dataDir, { id: g.id, steamAppId: null }, "hero"))!.file).toContain(path.join("igdb", "9100"));
  });

  it("rejects weak matches: subtitle sequels, wrong year, and DLC for a game", async () => {
    await make({ igdb: true });
    const a = await add({ title: "Hollow Knight" });
    const b = await add({ title: "Year Mismatch", releaseYear: 2020 });
    const c = await add({ title: "Plain Game", releaseYear: 2020 });
    await t.enricher!.drain();
    for (const g of [a, b, c]) expect(await game(g.id)).toMatchObject({ artStatus: "not_found", artKinds: [] });
    expect(web.requests.some((u) => u.includes("images.igdb.com"))).toBe(false);
  });

  it("is skipped silently without keys", async () => {
    await make({ igdb: false });
    const g = await add({ title: "GTA VI", releaseYear: 2026 });
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artStatus: "not_found" });
    expect(igdbCalls()).toHaveLength(0);
  });

  it("does not change games that already have art, but refreshing one game looks again", async () => {
    await make({ igdb: true });
    const g = await add({ title: "Old Obscure Game", releaseYear: 1998 });
    await t.enricher!.drain();
    const before = await game(g.id);
    const n = web.requests.length;
    expect(await t.enricher!.drain()).toBe(0);
    expect(web.requests.length).toBe(n);
    expect((await game(g.id)).artVersion).toBe(before.artVersion);
    await t.api(`/api/games/${g.id}/enrich`, { method: "POST", json: {} });
    await t.enricher!.drain();
    expect((await game(g.id)).artVersion).toBe(before.artVersion + 1);
  });

  it("stops using IGDB after the keys are refused and still finishes the game", async () => {
    await make({ igdb: true });
    let tokenCalls = 0;
    t.enricher!.setIgdb(new IgdbClient({ clientId: "cid", clientSecret: "bad" }, { fetch: async () => (tokenCalls++, new Response("no", { status: 403 })), gaps: { "*": 0 } }));
    const a = await add({ title: "GTA VI", releaseYear: 2026 });
    const b = await add({ title: "Old Obscure Game", releaseYear: 1998 });
    await t.enricher!.drain();
    expect(await game(a.id)).toMatchObject({ artStatus: "not_found" });
    expect(await game(b.id)).toMatchObject({ artStatus: "not_found" });
    expect(tokenCalls).toBe(1); // asked once, then switched off
  });
});

describe("findIgdbGame", () => {
  const client = (results: Record<string, RawIgdb[]>) =>
    new IgdbClient({ clientId: "a", clientSecret: "b" }, {
      gaps: { "*": 0 },
      fetch: async (url, init) => {
        if (new URL(url).hostname === "id.twitch.tv") return Response.json({ access_token: "t", expires_in: 3600 });
        const s = /^search "(.*)";/.exec(String(init?.body));
        return Response.json((results[s?.[1] ?? ""] ?? []).map(raw));
      },
    });

  it("expands GTA, tolerates one year, and takes a DLC only for DLC rows", async () => {
    const c = client({ "Grand Theft Auto VI": [{ id: 1, name: "Grand Theft Auto VI", year: 2026 }], "Add On": [{ id: 2, name: "Add On", year: 2020, type: 1 }] });
    expect((await findIgdbGame(c, "GTA VI", 2025))?.igdbId).toBe(1);
    expect(await findIgdbGame(c, "GTA VI", 2020)).toBeNull();
    expect(await findIgdbGame(c, "Add On", 2020)).toBeNull();
    expect((await findIgdbGame(c, "Add On", 2020, { isDlc: true }))?.igdbId).toBe(2);
  });
});
