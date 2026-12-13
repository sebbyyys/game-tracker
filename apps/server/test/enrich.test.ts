import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Enricher } from "../src/enrich/enricher.ts";
import { normalizeTitle, pickBest, plainQuery, rankTitle, splitYearSuffix, yearFromSteamDate } from "../src/enrich/match.ts";
import { sniffImage, type FetchLike } from "../src/enrich/sources.ts";
import { testApp } from "./app-helpers.ts";

const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any

// ---------------------------------------------------------------------------------------------------------------
// Matching rules

describe("title matching", () => {
  it("normalises accents, symbols, punctuation and roman numerals", () => {
    expect(normalizeTitle("God of War: Ragnarök")).toBe("god of war ragnarok");
    expect(normalizeTitle("Warhammer 40,000: Space Marine II")).toBe("warhammer 40 000 space marine 2");
    expect(normalizeTitle("Dead Space™ 3")).toBe("dead space 3");
    expect(normalizeTitle("Baldur's Gate 3")).toBe("baldurs gate 3");
    expect(normalizeTitle("Ratchet & Clank")).toBe("ratchet and clank");
  });

  it("matches exact titles and editions, never sequels or spin-offs", () => {
    expect(rankTitle("God of War Ragnarok", "God of War Ragnarök")).toBe("exact");
    expect(rankTitle("Space Marine 2", "Space Marine II")).toBe("exact");
    expect(rankTitle("Cyberpunk 2077", "Cyberpunk 2077 Ultimate Edition")).toBe("edition");
    expect(rankTitle("The Witcher 3: Wild Hunt – Game of the Year Edition", "The Witcher 3: Wild Hunt")).toBe("edition");
    expect(rankTitle("BioShock Infinite", "BioShock Infinite: Legacy Edition")).toBe("edition");
    expect(rankTitle("Disco Elysium", "Disco Elysium - The Final Cut")).toBe("edition");
    expect(rankTitle("Final Fantasy XV", "FINAL FANTASY XV WINDOWS EDITION")).toBe("edition");
    expect(rankTitle("Final Fantasy XV", "FINAL FANTASY XV WINDOWS EDITION PLAYABLE DEMO")).toBeNull();
    expect(rankTitle("Disco Elysium", "Disco Elysium - Soundtrack and Artbooklet")).toBeNull();
    expect(rankTitle("Just Cause 4", "Just Cause™ 4: Digital Deluxe Content")).toBeNull();
    expect(rankTitle("Hollow Knight", "Hollow Knight: Silksong")).toBeNull();
    expect(rankTitle("Dead Space", "Dead Space 2")).toBeNull();
    expect(rankTitle("Portal", "Portal 2")).toBeNull();
    expect(rankTitle("Hades", "Hades II")).toBeNull();
  });

  it("prefers an exact title over an edition, and the release year among equals", () => {
    const c = (item: number, title: string, year: number | null = null) => ({ item, title, year });
    expect(pickBest("Hades", null, [c(1, "Hades II"), c(2, "Hades: Deluxe Edition"), c(3, "Hades")])?.item).toBe(3);
    expect(pickBest("Hades", null, [c(1, "Hades II"), c(2, "Hades: Deluxe Edition")])?.item).toBe(2);
    expect(pickBest("Dead Space", 2008, [c(1, "Dead Space", 2023), c(2, "Dead Space", 2008)])?.item).toBe(2);
    expect(pickBest("Dead Space", 2023, [c(1, "Dead Space", 2023), c(2, "Dead Space", 2008)])?.item).toBe(1);
    expect(pickBest("Dead Space", 2024, [c(2, "Dead Space", 2008), c(1, "Dead Space", 2023)])?.item).toBe(1); // ±1
    expect(pickBest("Dead Space", null, [c(1, "Dead Space", 2023), c(2, "Dead Space", 2008)])?.item).toBe(1); // source order
    expect(pickBest("Unknown Game", null, [c(1, "Something Else")])).toBeNull();
  });

  it("makes a plainer retry query only when it differs", () => {
    expect(plainQuery("God of War: Ragnarök")).toBe("God of War Ragnarok");
    expect(plainQuery("Doom: The Dark Ages - Revelations")).toBe("Doom The Dark Ages Revelations");
    expect(plainQuery("Spider-Man 2")).toBeNull(); // hyphens inside words stay
    expect(plainQuery("Hollow Knight")).toBeNull();
  });

  it("reads years from Steam names and dates", () => {
    expect(splitYearSuffix("Dead Space (2008)")).toEqual({ name: "Dead Space", year: 2008 });
    expect(splitYearSuffix("Dead Space")).toEqual({ name: "Dead Space", year: null });
    expect(yearFromSteamDate("27 Jan, 2023")).toBe(2023);
    expect(yearFromSteamDate("Q3 2026")).toBe(2026);
    expect(yearFromSteamDate("Coming soon")).toBeNull();
  });

  it("recognises images by their bytes, not their headers", () => {
    expect(sniffImage(JPEG)).toBe("jpg");
    expect(sniffImage(PNG)).toBe("png");
    expect(sniffImage(new TextEncoder().encode("<html>"))).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Fake Steam + Backloggd

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

interface FakeWeb {
  steam: Record<string, { id: number; name: string }[]>;
  /** appId → release date text */
  dates: Record<number, string>;
  /** appId → which CDN files exist */
  art: Record<number, ("hero" | "header" | "logo")[]>;
  backloggd: Record<string, { slug: string; title: string; year: string }[]>;
  /** Respond 429 to everything. */
  limited?: boolean;
  requests: string[];
}

function fakeFetch(web: FakeWeb): FetchLike {
  return async (url) => {
    web.requests.push(url);
    if (web.limited) return new Response("slow down", { status: 429 });
    const u = new URL(url);
    if (u.hostname === "store.steampowered.com" && u.pathname === "/api/storesearch/") {
      const items = (web.steam[u.searchParams.get("term")!] ?? []).map((i) => ({ type: "app", ...i }));
      return Response.json({ total: items.length, items });
    }
    if (u.hostname === "store.steampowered.com" && u.pathname === "/api/appdetails") {
      const id = Number(u.searchParams.get("appids"));
      return Response.json({ [id]: { success: true, data: { release_date: { date: web.dates[id] ?? "" } } } });
    }
    const cdn = /\/steam\/apps\/(\d+)\/(library_hero\.jpg|header\.jpg|logo\.png)$/.exec(u.pathname);
    if (cdn && u.hostname === "cdn.akamai.steamstatic.com") {
      const kind = ({ "library_hero.jpg": "hero", "header.jpg": "header", "logo.png": "logo" } as Record<string, "hero" | "header" | "logo">)[cdn[2]!]!;
      if (!(web.art[Number(cdn[1])] ?? []).includes(kind)) return new Response("nope", { status: 404 });
      return new Response(kind === "logo" ? PNG : JPEG, { headers: { "content-type": kind === "logo" ? "image/png" : "image/jpeg" } });
    }
    if (u.hostname === "backloggd.com" && u.pathname === "/autocomplete.json") {
      const s = (web.backloggd[u.searchParams.get("query")!] ?? []).map((d) => ({ value: d.title, data: d }));
      return Response.json({ suggestions: s });
    }
    return new Response("not found", { status: 404 });
  };
}

// ---------------------------------------------------------------------------------------------------------------

describe("art and link lookup", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let web: FakeWeb;
  let dataDir: string;

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "gt-art-"));
    web = {
      steam: {
        "Hollow Knight": [
          { id: 1030300, name: "Hollow Knight: Silksong" },
          { id: 367520, name: "Hollow Knight" },
        ],
        "Dead Space": [
          { id: 1693980, name: "Dead Space" },
          { id: 47780, name: "Dead Space™ 2" },
          { id: 17470, name: "Dead Space (2008)" },
        ],
      },
      dates: { 1693980: "27 Jan, 2023" },
      art: { 367520: ["hero", "header", "logo"], 1693980: ["hero", "header"], 17470: ["header"], 999: ["header"] },
      backloggd: {
        "Hollow Knight": [
          { slug: "hollow-knight-silksong", title: "Hollow Knight: Silksong", year: "2025" },
          { slug: "hollow-knight", title: "Hollow Knight", year: "2017" },
        ],
        "God of War Ragnarok": [{ slug: "god-of-war-ragnarok", title: "God of War Ragnarök", year: "2022" }],
        "Dead Space": [
          { slug: "dead-space--1", title: "Dead Space", year: "2023" },
          { slug: "dead-space", title: "Dead Space", year: "2008" },
        ],
      },
      requests: [],
    };
    t = await testApp({ DATA_DIR: dataDir }, {
      enricher: (db) => new Enricher({ db, dataDir, fetch: fakeFetch(web), gaps: { "*": 0 }, backoffMs: 60_000 }),
    });
  });
  afterEach(async () => {
    await t.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const add = async (json: object) => (await body(await t.api("/api/games", { method: "POST", json }))).result;
  const game = async (id: number) => (await body(await t.api(`/api/games/${id}`))).game;

  it("finds Steam art and the Backloggd page for a new game, and serves the images", async () => {
    const g = await add({ title: "Hollow Knight", releaseYear: 2017 });
    expect(g).toMatchObject({ artStatus: null, artKinds: [], artVersion: 0, steamAppId: null });
    expect(await t.enricher!.drain()).toBe(1);

    const after = await game(g.id);
    expect(after).toMatchObject({
      steamAppId: 367520,
      artStatus: "found",
      artKinds: ["hero", "header", "logo"],
      artVersion: 1,
      backloggdUrl: "https://backloggd.com/games/hollow-knight/",
    });
    // Nothing about the user leaves the server: only the title.
    expect(web.requests.every((u) => !u.includes("password") && !u.includes("token"))).toBe(true);

    const hero = await t.api(`/api/games/${g.id}/art/hero?v=1`);
    expect(hero.status).toBe(200);
    expect(hero.headers.get("content-type")).toBe("image/jpeg");
    expect(hero.headers.get("cache-control")).toContain("immutable");
    expect(new Uint8Array(await hero.arrayBuffer())).toEqual(JPEG);
    expect((await t.api(`/api/games/${g.id}/art/logo`)).headers.get("cache-control")).toBe("private, no-cache");
    expect((await t.api(`/api/games/${g.id}/art/logo`)).headers.get("content-type")).toBe("image/png");
    expect((await t.api(`/api/games/${g.id}/art/poster`)).status).toBe(400);
    expect(await readdir(path.join(dataDir, "art", "steam", "367520"))).toEqual(["header.jpg", "hero.jpg", "logo.png"]);
  });

  it("uses the release year to tell a remake from the original", async () => {
    const g = await add({ title: "Dead Space", releaseYear: 2008 });
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ steamAppId: 17470, artKinds: ["header"], backloggdUrl: "https://backloggd.com/games/dead-space/" });

    await t.api(`/api/games/${g.id}`, { method: "PATCH", json: { releaseYear: 2023 } });
    await t.api(`/api/games/${g.id}/enrich`, { method: "POST", json: { steamAppId: null } });
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ steamAppId: 1693980, artKinds: ["hero", "header"], artVersion: 2 });
  });

  it("retries a plainer query when the exact title finds nothing", async () => {
    const g = await add({ title: "God of War: Ragnarök", releaseYear: 2022 });
    await t.enricher!.drain();
    expect((await game(g.id)).backloggdUrl).toBe("https://backloggd.com/games/god-of-war-ragnarok/");
    expect(web.requests.filter((u) => u.includes("backloggd.com"))).toHaveLength(2);
  });

  it("never overwrites a Backloggd link you entered", async () => {
    const g = await add({ title: "Hollow Knight", backloggdUrl: "https://backloggd.com/games/my-own-pick/" });
    await t.enricher!.drain();
    expect((await game(g.id)).backloggdUrl).toBe("https://backloggd.com/games/my-own-pick/");
    expect(web.requests.some((u) => u.includes("backloggd.com"))).toBe(false);
  });

  it("marks games Steam doesn't have, and looks again after the title is corrected", async () => {
    const g = await add({ title: "Hollow Night" });
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artStatus: "not_found", steamAppId: null, artKinds: [], backloggdUrl: null });
    expect(await body(await t.api("/api/games?missing=art"))).toHaveLength(1);

    await t.api(`/api/games/${g.id}`, { method: "PATCH", json: { title: "Hollow Knight" } });
    expect((await game(g.id)).artStatus).toBeNull();
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artStatus: "found", steamAppId: 367520 });
  });

  it("pins a Steam app by id, or skips art for games not on Steam", async () => {
    const g = await add({ title: "Some Indie Thing" });
    await t.enricher!.drain();
    expect((await game(g.id)).artStatus).toBe("not_found");

    const pinned = await t.api(`/api/games/${g.id}/enrich`, { method: "POST", json: { steamAppId: 999 } });
    expect(pinned.status).toBe(202);
    expect(await body(pinned)).toMatchObject({ artStatus: null, steamAppId: 999 });
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artStatus: "found", steamAppId: 999, artKinds: ["header"] });

    const skip = await t.api(`/api/games/${g.id}/enrich`, { method: "POST", json: { notOnSteam: true } });
    expect(await body(skip)).toMatchObject({ steamAppId: null, artKinds: [] });
    web.requests.length = 0;
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artStatus: "skipped", artKinds: [] });
    expect(web.requests.some((u) => u.includes("steampowered"))).toBe(false);
    expect(web.requests.some((u) => u.includes("backloggd.com"))).toBe(true);
    expect((await t.api(`/api/games/${g.id}/art/header`)).status).toBe(404);
  });

  it("looks up the most recently added or re-fetched game first", async () => {
    const older = await add({ title: "Dead Space", releaseYear: 2008 });
    await new Promise((r) => setTimeout(r, 5));
    const newer = await add({ title: "Hollow Knight" });
    expect(await t.enricher!.step()).toBe(true);
    expect((await game(newer.id)).artStatus).toBe("found");
    expect((await game(older.id)).artStatus).toBeNull();
    await t.enricher!.drain();
    await new Promise((r) => setTimeout(r, 5));
    await t.api(`/api/games/${older.id}/enrich`, { method: "POST", json: {} });
    await t.api(`/api/games/${newer.id}/enrich`, { method: "POST", json: {} });
    await new Promise((r) => setTimeout(r, 5));
    await t.api(`/api/games/${older.id}/enrich`, { method: "POST", json: {} }); // pressed again: jumps ahead
    expect(await t.enricher!.step()).toBe(true);
    expect((await game(older.id)).artStatus).toBe("found");
    expect((await game(newer.id)).artStatus).toBeNull();
  });

  it("pauses on a rate limit without marking the game failed", async () => {
    const g = await add({ title: "Hollow Knight" });
    web.limited = true;
    expect(await t.enricher!.step()).toBe(false);
    expect(t.enricher!.paused).toBe(true);
    const status = await body(await t.api("/api/enrich"));
    expect(status).toMatchObject({ enabled: true, paused: true, queued: 1, found: 0, error: 0 });
    expect(status.lastError).toMatch(/Steam/);
    expect((await game(g.id)).artStatus).toBe("pending");
  });

  it("re-queues missing art on request and reports counts", async () => {
    await add({ title: "Nope One" });
    await add({ title: "Hollow Knight" });
    await t.enricher!.drain();
    expect(await body(await t.api("/api/enrich"))).toMatchObject({ queued: 0, found: 1, notFound: 1, missingHltb: 2 });
    expect(await body(await t.api("/api/enrich/missing", { method: "POST" }))).toEqual({ queued: 1 });
    expect(await body(await t.api("/api/enrich"))).toMatchObject({ queued: 1, notFound: 0 });
  });

  it("restored games get their art back from the cache, without the network", async () => {
    const g = await add({ title: "Hollow Knight" });
    await t.enricher!.drain();
    const backup = await body(await t.api("/api/backup"));
    expect((await t.api("/api/restore", { method: "POST", json: backup })).status).toBe(200);
    const restored = (await body(await t.api("/api/games"))).find((x: { title: string }) => x.title === "Hollow Knight");
    expect(restored).toMatchObject({ steamAppId: 367520, artStatus: null });
    web.requests.length = 0;
    await t.enricher!.drain();
    expect(await game(restored.id)).toMatchObject({ artStatus: "found", artKinds: ["hero", "header", "logo"] });
    expect(web.requests.filter((u) => u.includes("steamstatic") || u.includes("steampowered"))).toEqual([]);
    expect(g.id).toBeGreaterThan(0);
  });

  it("drops cached art no game uses, but not while games are queued", async () => {
    const g = await add({ title: "Hollow Knight" });
    await t.enricher!.drain();
    await t.api(`/api/games/${g.id}/enrich`, { method: "POST", json: { notOnSteam: true } });
    expect(await t.enricher!.pruneCache()).toBe(0); // the game is queued again
    await t.enricher!.drain();
    expect(await t.enricher!.pruneCache()).toBe(1);
  });
});

describe("with ENRICH=off", () => {
  it("fetches nothing and says why", async () => {
    const t = await testApp({ ENRICH: "off" });
    try {
      const g = (await body(await t.api("/api/games", { method: "POST", json: { title: "Hollow Knight" } }))).result;
      const r = await t.api(`/api/games/${g.id}/enrich`, { method: "POST", json: {} });
      expect(r.status).toBe(409);
      expect((await body(r)).error.message).toMatch(/ENRICH=off/);
      expect((await t.api("/api/enrich/missing", { method: "POST" })).status).toBe(409);
      expect(await body(await t.api("/api/enrich"))).toMatchObject({ enabled: false, queued: 1 });
      expect((await t.api(`/api/games/${g.id}/art/hero`)).status).toBe(404);
    } finally {
      await t.close();
    }
  });
});

describe("HowLongToBeat links from Hermes", () => {
  it("are stored by fill, copied to the game on promote, and listed while missing", async () => {
    const t = await testApp();
    try {
      const item = (await body(await t.api("/api/lookup", { method: "POST", json: { name: "Hollow Knight" } }))).result;
      const bad = await t.api(`/api/lookup/${item.id}/fill`, { method: "POST", json: { main: "26h", hltbUrl: "https://example.com/game/1" } });
      expect(bad.status).toBe(400);
      expect((await body(bad)).error.message).toMatch(/howlongtobeat\.com/);

      const filled = await t.api(`/api/lookup/${item.id}/fill`, {
        method: "POST",
        json: { main: "26h 50m", matchedAs: "Hollow Knight", matchPct: 100, hltbUrl: "https://howlongtobeat.com/game/26286" },
      });
      expect((await body(filled)).result).toMatchObject({ status: "Filled", hltbUrl: "https://howlongtobeat.com/game/26286" });

      await t.api("/api/games", { method: "POST", json: { title: "Celeste" } });
      expect((await body(await t.api("/api/games?missing=hltbUrl"))).map((g: { title: string }) => g.title)).toEqual(["Celeste"]);

      const promoted = (await body(await t.api(`/api/lookup/${item.id}/promote`, { method: "POST", json: {} }))).result;
      expect(promoted.game).toMatchObject({ title: "Hollow Knight", hltbUrl: "https://howlongtobeat.com/game/26286", hltbMainMin: 1610 });
      expect((await body(await t.api("/api/games?missing=hltbUrl"))).map((g: { title: string }) => g.title)).toEqual(["Celeste"]);

      // A duplicate hands its link to the existing game when that has none.
      const dupe = (await body(await t.api("/api/lookup", { method: "POST", json: { name: "Celeste" } }))).result;
      await t.api(`/api/lookup/${dupe.id}/fill`, { method: "POST", json: { main: "8h", hltbUrl: "https://howlongtobeat.com/game/42818" } });
      const d = (await body(await t.api(`/api/lookup/${dupe.id}/promote`, { method: "POST", json: {} }))).result;
      expect(d).toMatchObject({ duplicate: true, game: { title: "Celeste", hltbUrl: "https://howlongtobeat.com/game/42818" } });
      expect(await body(await t.api("/api/games?missing=hltbUrl"))).toEqual([]);

      // Links on games must be web links (they become the drawer's link buttons).
      const celeste = d.game.id;
      for (const bad of ["javascript:alert(1)", "howlongtobeat.com/game/1", "ftp://x.y/z"]) {
        expect((await t.api(`/api/games/${celeste}`, { method: "PATCH", json: { hltbUrl: bad } })).status).toBe(400);
      }
      const ok = await t.api(`/api/games/${celeste}`, { method: "PATCH", json: { backloggdUrl: "https://backloggd.com/games/celeste/" } });
      expect((await body(ok)).result.backloggdUrl).toBe("https://backloggd.com/games/celeste/");
    } finally {
      await t.close();
    }
  });
});
