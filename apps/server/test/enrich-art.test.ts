import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { games } from "../src/db/schema.ts";
import { fetchedArtFile } from "../src/enrich/art-slots.ts";
import { Enricher } from "../src/enrich/enricher.ts";
import { findBaseGame, normalizeTitle, pickBest } from "../src/enrich/match.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { loadEnv } from "../src/env.ts";
import { testApp } from "./app-helpers.ts";

const pick = (title: string, names: string[], year: number | null = null, opts: { baseEdition?: boolean } = {}) =>
  pickBest(title, year, names.map((n, i) => ({ item: i, title: n, year: null })), opts)?.title ?? null;

describe("env", () => {
  it("has four optional keys that default to off", () => {
    const e = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none" } as NodeJS.ProcessEnv);
    expect([e.STEAMGRIDDB_API_KEY, e.IGDB_CLIENT_ID, e.IGDB_CLIENT_SECRET, e.ITAD_API_KEY]).toEqual([undefined, undefined, undefined, undefined]);
    const k = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none", STEAMGRIDDB_API_KEY: " abc ", ITAD_API_KEY: "" } as NodeJS.ProcessEnv);
    expect(k.STEAMGRIDDB_API_KEY).toBe("abc");
    expect(k.ITAD_API_KEY).toBeUndefined();
  });
});

describe("smarter Steam matching, the 15 games without art", () => {
  it("ignores a leading 'The'", () => {
    expect(normalizeTitle("The Amazing Spider-Man 2")).toBe(normalizeTitle("Amazing Spider-Man™ 2"));
    expect(pick("The Amazing Spider-Man 2", ["Amazing Spider-Man 2", "The Amazing Spider-Man"])).toBe("Amazing Spider-Man 2");
    expect(pick("Amazing Spider-Man 2", ["The Amazing Spider-Man™ 2"])).toBe("The Amazing Spider-Man™ 2");
  });

  it("accepts a lone ' - subtitle' for titles of 3+ words or with a number", () => {
    expect(pick("Destroy All Humans! 2", ["Destroy All Humans!", "Destroy All Humans! 2 - Reprobed"])).toBe("Destroy All Humans! 2 - Reprobed");
    expect(pick("Marvel's Spider-Man", ["Marvel's Spider-Man: Miles Morales"])).toBe("Marvel's Spider-Man: Miles Morales"); // 3 words after normalising
  });

  it("refuses ambiguous subtitles, sequels and short titles", () => {
    expect(pick("Destroy All Humans! 2", ["Destroy All Humans! 2 - Reprobed", "Destroy All Humans! 2 - Crypto-137 Edition Pack"])).toBeNull();
    expect(pick("Deadpool", ["Deadpool VR", "Deadpool: The Game Soundtrack"])).toBeNull();
    expect(pick("Hollow Knight", ["Hollow Knight: Silksong"])).toBeNull();
    expect(pick("Devil May Cry", ["Devil May Cry 5", "Devil May Cry 4 Special Edition", "Devil May Cry HD Collection"])).toBeNull();
    expect(pick("Devil May Cry 2", ["Devil May Cry HD Collection", "Devil May Cry 2 - 3 Bundle"])).toBeNull();
    expect(pick("Dead Space 2", ["Dead Space 2 - 3"])).toBeNull();
  });

  it("uses the year to choose between several subtitled candidates", () => {
    const list = [
      { item: 1, title: "Some Long Title: Part One", year: 2010 },
      { item: 2, title: "Some Long Title: Reloaded Story", year: 2020 },
    ];
    expect(pickBest("Some Long Title", 2020, list)?.item).toBe(2);
    expect(pickBest("Some Long Title", null, list)).toBeNull();
  });

  it("matches X + edition words for an 'X: Y' title", () => {
    expect(pick("Devil May Cry 3: Dante's Awakening", ["Devil May Cry 3 Special Edition", "Devil May Cry 4 Special Edition"])).toBe("Devil May Cry 3 Special Edition");
    expect(pick("Devil May Cry 3: Dante's Awakening", ["Devil May Cry 3"])).toBeNull(); // exact X is not enough
    expect(pick("Devil May Cry 3: Dante's Awakening", ["Devil May Cry 3 Special Edition"], null, { baseEdition: false })).toBeNull();
    expect(pick("Hollow Knight: Silksong", ["Hollow Knight Voidheart Edition"])).toBeNull(); // short X
  });

  it("matches against the candidate lists Steam really returned", () => {
    // Real storesearch results (type app), 2026-12-14.
    expect(
      pick("Destroy All Humans! 2", [
        "Destroy All Humans! 2 - Reprobed",
        "Destroy All Humans! 2 - Reprobed: Skin Pack",
        "Destroy All Humans! 2 - Reprobed: Challenge Accepted DLC",
        "Destroy All Humans! 2 - Reprobed Demo",
        "Destroy All Humans! 2 - Reprobed: Official Orchestral Score",
      ]),
    ).toBe("Destroy All Humans! 2 - Reprobed");
    // Steam has no result for these (delisted); the search for X returns only soundtrack and DMC5 add-ons.
    expect(
      pick("Devil May Cry 3: Dante's Awakening", [
        "Devil May Cry 3 Original Soundtrack",
        "Devil May Cry 5 - Super Character 3-Pack",
        "Devil May Cry 5 - DMC3 Battle Track 3-Pack",
        "Devil May Cry 5 - 3 Blue Orbs",
      ]),
    ).toBeNull();
    expect(pick("The Amazing Spider-Man 2", [])).toBeNull();
    expect(pick("Spider-Man 2", ["Marvel's Spider-Man 2", "Marvel's Spider-Man 2 - Digital Deluxe Upgrade"])).toBeNull();
  });

  it("gives no Steam match for DLC, delisted and never-on-Steam games", () => {
    expect(pick("GTA IV: The Ballad of Gay Tony", ["Grand Theft Auto IV: The Complete Edition"], null, { baseEdition: false })).toBeNull();
    expect(pick("GTA IV: The Lost and Damned", ["Grand Theft Auto IV: The Complete Edition"], null, { baseEdition: false })).toBeNull();
    expect(pick("Resident Evil Village: Shadows of Rose", ["Resident Evil Village"], null, { baseEdition: false })).toBeNull();
    expect(pick("Forza Horizon 4", ["Forza Horizon 5", "Forza Horizon 4 Demo"])).toBeNull();
    expect(pick("Marvel's Avengers", ["Marvel's Guardians of the Galaxy", "Marvel's Spider-Man Remastered"])).toBeNull();
    expect(pick("LEGO 2K Drive", ["LEGO Star Wars: The Skywalker Saga", "LEGO Builder's Journey"])).toBeNull();
    expect(pick("Grand Theft Auto VI", ["Grand Theft Auto V", "Grand Theft Auto IV: The Complete Edition"])).toBeNull();
    expect(pick("Spider-Man: Web of Shadows", ["Marvel's Spider-Man Remastered", "Marvel's Spider-Man: Miles Morales"])).toBeNull();
    expect(pick("Spider-Man: Edge of Time", ["Marvel's Spider-Man Remastered"])).toBeNull();
  });

  it("does not regress existing matches", () => {
    expect(pick("Hades", ["Hades II", "Hades"])).toBe("Hades");
    expect(pick("Portal", ["Portal 2"])).toBeNull();
    expect(pick("Cyberpunk 2077", ["Cyberpunk 2077 Ultimate Edition"])).toBe("Cyberpunk 2077 Ultimate Edition");
    expect(pick("Deadpool", ["Deadpool VR", "Deadpool"])).toBe("Deadpool");
  });

  it("finds the base game of an add-on", () => {
    const bases = [{ title: "Grand Theft Auto IV" }, { title: "Grand Theft Auto V" }, { title: "Resident Evil Village" }, { title: "Resident Evil" }];
    expect(findBaseGame("GTA IV: The Lost and Damned", bases)?.title).toBe("Grand Theft Auto IV");
    expect(findBaseGame("Grand Theft Auto IV - The Ballad of Gay Tony", bases)?.title).toBe("Grand Theft Auto IV");
    expect(findBaseGame("Resident Evil Village: Shadows of Rose", bases)?.title).toBe("Resident Evil Village");
    expect(findBaseGame("Resident Evil Village", bases)).toBeNull(); // not its own base
    expect(findBaseGame("Grand Theft Auto IV Complete", bases)).toBeNull(); // no separator
    expect(findBaseGame("Grand Theft Auto VI", bases)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

interface Web {
  steam: Record<string, { id: number; name: string }[]>;
  steamArt: number[];
  sgdbStatus?: number;
  requests: string[];
  auth: (string | null)[];
}

function fakeFetch(web: Web): FetchLike {
  return async (url, init) => {
    web.requests.push(url);
    const u = new URL(url);
    if (u.hostname === "store.steampowered.com" && u.pathname === "/api/storesearch/") {
      const items = (web.steam[u.searchParams.get("term")!] ?? []).map((i) => ({ type: "app", ...i }));
      return Response.json({ items });
    }
    const cdn = /\/steam\/apps\/(\d+)\//.exec(u.pathname);
    if (cdn && u.hostname.endsWith("steamstatic.com")) {
      return web.steamArt.includes(Number(cdn[1])) && u.hostname.startsWith("cdn") ? new Response(JPEG, { headers: { "content-type": "image/jpeg" } }) : new Response("nope", { status: 404 });
    }
    if (u.hostname === "backloggd.com") return Response.json({ suggestions: [] });
    if (u.hostname === "www.steamgriddb.com") {
      web.auth.push(new Headers(init?.headers).get("authorization"));
      if (web.sgdbStatus) return new Response("x", { status: web.sgdbStatus });
      const search = /\/search\/autocomplete\/(.+)$/.exec(u.pathname);
      if (search) {
        const term = decodeURIComponent(search[1]!);
        return Response.json({ success: true, data: term === "Forza Horizon 4" ? [{ id: 5001, name: "Forza Horizon 4", release_date: 1538611200 }, { id: 5002, name: "Forza Horizon 4 Demo" }] : [] });
      }
      const img = /^\/api\/v2\/(grids|heroes|logos)\/game\/(\d+)$/.exec(u.pathname);
      if (img) {
        expect(u.searchParams.get("types")).toBe("static");
        if (img[1] === "grids") expect(u.searchParams.get("dimensions")).toBe("460x215,920x430");
        return Response.json({ success: true, data: [{ id: 1, score: 1, url: "https://cdn2.steamgriddb.com/a/low.png" }, { id: 2, score: 9, url: `https://cdn2.steamgriddb.com/${img[1]}/best.png` }, { id: 3, score: 99, url: "https://evil.example/x.png" }] });
      }
    }
    if (u.hostname === "cdn2.steamgriddb.com") {
      web.auth.push(new Headers(init?.headers).get("authorization"));
      return u.pathname.includes("logos") ? new Response("<html>", { status: 200 }) : new Response(PNG, { headers: { "content-type": "image/png" } });
    }
    return new Response("not found", { status: 404 });
  };
}

describe("DLC base art and SteamGridDB", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let web: Web;
  let dataDir: string;
  const make = async (steamGridDbKey: string) => {
    t = await testApp({ DATA_DIR: dataDir }, { enricher: (db) => new Enricher({ db, dataDir, fetch: fakeFetch(web), gaps: { "*": 0 }, steamGridDbKey }) });
  };
  const add = async (json: object) => ((await (await t.api("/api/games", { method: "POST", json })).json()) as any).result; // eslint-disable-line @typescript-eslint/no-explicit-any
  const game = async (id: number) => ((await (await t.api(`/api/games/${id}`)).json()) as any).game; // eslint-disable-line @typescript-eslint/no-explicit-any

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "gt-art2-"));
    web = {
      steam: { "Grand Theft Auto IV": [{ id: 12210, name: "Grand Theft Auto IV: The Complete Edition" }] },
      steamArt: [12210],
      requests: [],
      auth: [],
    };
  });
  afterEach(async () => {
    await t.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("gives a DLC its base game's Steam art", async () => {
    await make("");
    const base = await add({ title: "Grand Theft Auto IV" });
    await t.enricher!.drain();
    expect(await game(base.id)).toMatchObject({ steamAppId: 12210, artStatus: "found" });
    const dlc = await add({ title: "GTA IV: The Lost and Damned", type: "DLC" });
    await t.enricher!.drain();
    expect(await game(dlc.id)).toMatchObject({ steamAppId: 12210, artStatus: "found", artKinds: ["hero", "header", "logo"] });
    // Fetching the DLC again must not delete the base game's files.
    await t.api(`/api/games/${dlc.id}/enrich`, { method: "POST", json: {} });
    await t.enricher!.drain();
    expect(await game(base.id)).toMatchObject({ steamAppId: 12210, artStatus: "found" });
    expect(await fetchedArtFile(dataDir, { id: base.id, steamAppId: 12210 }, "header")).not.toBeNull();
  });

  it("serves SteamGridDB art through the art route, and 404s without any", async () => {
    await make("secret-key");
    const g = await add({ title: "Forza Horizon 4", releaseYear: 2018 });
    const none = await add({ title: "Nothing Anywhere" });
    await t.enricher!.drain();
    const v = (await game(g.id)).artVersion;
    for (const kind of ["hero", "header"]) {
      const r = await t.api(`/api/games/${g.id}/art/${kind}?v=${v}`);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("image/png");
    }
    expect((await t.api(`/api/games/${g.id}/art/logo`)).status).toBe(404);
    expect((await t.api(`/api/games/${none.id}/art/header`)).status).toBe(404);
  });

  it("stays off without a key and makes no SteamGridDB requests", async () => {
    await make("");
    const g = await add({ title: "Forza Horizon 4", releaseYear: 2018 });
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artStatus: "not_found", artKinds: [] });
    expect(web.requests.some((u) => u.includes("steamgriddb"))).toBe(false);
  });

  it("falls back to SteamGridDB when Steam has no match, and stores the art by SteamGridDB id", async () => {
    await make("secret-key");
    const g = await add({ title: "Forza Horizon 4", releaseYear: 2018 });
    await t.enricher!.drain();
    const after = await game(g.id);
    expect(after).toMatchObject({ artStatus: "found", steamAppId: null, artKinds: ["hero", "header"], artVersion: 1 });
    expect(web.requests.some((u) => u.includes("evil.example"))).toBe(false);
    expect(web.auth.filter((a) => a === "Bearer secret-key").length).toBeGreaterThan(0);
    expect(web.requests.filter((u) => u.includes("cdn2.steamgriddb.com")).length).toBeGreaterThan(0);
    const f = await fetchedArtFile(dataDir, { id: g.id, steamAppId: null }, "header");
    expect(f).toMatchObject({ type: "image/png" });
    expect(f!.file).toBe(path.join(dataDir, "art", "sgdb", "5001", "header.png"));
    expect([...(await readFile(f!.file))].slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(await fetchedArtFile(dataDir, { id: g.id, steamAppId: null }, "logo")).toBeNull(); // html is not an image
    // The key never reaches the image CDN.
    expect(web.auth.filter((a) => a == null).length).toBeGreaterThan(0);
  });

  it("uses SteamGridDB for games marked not on Steam", async () => {
    await make("secret-key");
    const g = await add({ title: "Forza Horizon 4", releaseYear: 2018 });
    await t.api(`/api/games/${g.id}/enrich`, { method: "POST", json: { notOnSteam: true } });
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artStatus: "found", artKinds: ["hero", "header"] });
  });

  it("disables the source after a refused key and still finishes the game", async () => {
    web.sgdbStatus = 401;
    await make("bad");
    const a = await add({ title: "Forza Horizon 4" });
    const b = await add({ title: "Forza Horizon 4 Again" });
    await t.enricher!.drain();
    expect(await game(a.id)).toMatchObject({ artStatus: "not_found" });
    expect(await game(b.id)).toMatchObject({ artStatus: "not_found" });
    expect(web.requests.filter((u) => u.includes("www.steamgriddb.com"))).toHaveLength(1);
  });

  it("treats SteamGridDB 5xx as transient and re-queues missing art", async () => {
    web.sgdbStatus = 500;
    await make("k");
    const g = await add({ title: "Forza Horizon 4" });
    await t.enricher!.drain();
    expect((await game(g.id)).artStatus).toBe("pending");
    web.sgdbStatus = undefined;
    web.steamArt = [];
    // not_found games are re-run by "look up missing art"
    await t.enricher!.refetch(g.id);
    await t.enricher!.drain();
    expect((await game(g.id)).artStatus).toBe("found");
    expect(await t.enricher!.queueMissing()).toBe(0);
  });

  it("forgets what the store said when the Steam app changes, and keeps it when it stays", async () => {
    await make("k");
    const g = await add({ title: "Forza Horizon 4" });
    await t.enricher!.drain();
    const app = (await game(g.id)).steamAppId!;
    const row = async () => (await t.db.select().from(games).where(eq(games.id, g.id)))[0]!;
    const said = { genres: ["Racing"], developers: ["Zz Studio"], series: ["Zz Saga"], criticScore: 92, criticSource: "metacritic" as const, steamExtrasCheckedAt: new Date("2026-01-01T00:00:00Z") };
    await t.db.update(games).set(said).where(eq(games.id, g.id));
    await t.enricher!.refetch(g.id, { steamAppId: app });
    expect(await row()).toMatchObject(said);
    await t.enricher!.refetch(g.id, { steamAppId: app + 1 });
    expect(await row()).toMatchObject({ genres: null, developers: null, series: null, criticScore: null, criticSource: null, steamExtrasCheckedAt: null });
    // IGDB's score is not the store page's, so it stays.
    await t.db.update(games).set({ criticScore: 75, criticSource: "igdb" }).where(eq(games.id, g.id));
    await t.enricher!.refetch(g.id, { steamAppId: app + 2 });
    expect(await row()).toMatchObject({ criticScore: 75, criticSource: "igdb" });
  });
});
