import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import type { DbHandle } from "../src/db/client.ts";
import { firstUrl, LinkError, parseLink, slugToWords } from "../src/enrich/links.ts";
import { HttpClient } from "../src/enrich/sources.ts";
import { loadEnv } from "../src/env.ts";
import { setGameinfoHttp } from "../src/routes/gameinfo.ts";
import { createWishlist } from "../src/wishlist/index.ts";
import { testDb } from "./helpers.ts";

describe("parseLink", () => {
  it("reads Steam app ids", () => {
    expect(parseLink("https://store.steampowered.com/app/1145360/Hades/")).toEqual({ kind: "steam", appId: 1145360 });
    expect(parseLink("http://store.steampowered.com/app/367520")).toEqual({ kind: "steam", appId: 367520 });
    expect(parseLink("https://steamcommunity.com/app/367520/discussions/")).toEqual({ kind: "steam", appId: 367520 });
    expect(parseLink("https://s.team/a/1145360")).toEqual({ kind: "steam", appId: 1145360 });
    expect(() => parseLink("https://store.steampowered.com/app/abc")).toThrow(LinkError);
    expect(() => parseLink("https://store.steampowered.com/")).toThrow(LinkError);
  });
  it("reads IGDB slugs and Wikipedia titles", () => {
    expect(parseLink("https://www.igdb.com/games/hollow-knight")).toEqual({ kind: "igdb", slug: "hollow-knight" });
    expect(parseLink("https://en.wikipedia.org/wiki/Grand_Theft_Auto_VI")).toEqual({ kind: "wikipedia", title: "Grand Theft Auto VI" });
    expect(parseLink("https://en.wikipedia.org/wiki/Baldur%27s_Gate_3")).toEqual({ kind: "wikipedia", title: "Baldur's Gate 3" });
    expect(() => parseLink("https://en.wikipedia.org/wiki/Special:Random")).toThrow(LinkError);
  });
  it("turns store slugs into words", () => {
    expect(parseLink("https://www.gog.com/en/game/the_witcher_3_wild_hunt")).toMatchObject({ kind: "slug", words: "the witcher 3 wild hunt" });
    expect(parseLink("https://store.epicgames.com/en-US/p/hades-6a7f1c")).toMatchObject({ kind: "slug", slug: "hades-6a7f1c" });
    expect(parseLink("https://www.loaded.com/elden-ring-pc-steam-key-global")).toMatchObject({ kind: "slug", words: "elden ring" });
    expect(parseLink("https://gg.deals/game/hades/")).toMatchObject({ kind: "slug", words: "hades" });
    expect(parseLink("https://gg.deals/gb/game/hades/")).toMatchObject({ kind: "slug", words: "hades" });
    expect(parseLink("https://isthereanydeal.com/game/hollow-knight/info/")).toMatchObject({ kind: "slug", words: "hollow knight" });
    expect(parseLink("https://www.backloggd.com/games/hollow-knight/")).toMatchObject({ kind: "slug", words: "hollow knight" });
    expect(parseLink("https://www.xbox.com/en-US/games/store/forza-horizon-5/9nkx70bbcdrn")).toMatchObject({ kind: "slug", words: "forza horizon 5" });
  });
  it("cleans edition, platform and region words off the end only", () => {
    expect(slugToWords("cyberpunk-2077-pc-gog-key-eu")).toBe("cyberpunk 2077");
    expect(slugToWords("baldurs-gate-3-deluxe-edition-steam-key-global")).toBe("baldurs gate 3");
    expect(slugToWords("the-witcher-3-game-of-the-year-edition")).toBe("the witcher 3");
    expect(slugToWords("steam-world-dig")).toBe("steam world dig");
    expect(slugToWords("key")).toBe("key");
  });
  it("rejects what it can't read", () => {
    for (const bad of ["", "hades", "javascript:alert(1)", "ftp://store.steampowered.com/app/1", "https://example.com/game/x", "http://localhost:8080/game/x", "http://127.0.0.1/", "http://192.168.1.2/game/x", "https://user:pw@store.steampowered.com/app/1", "https://howlongtobeat.com/game/12345", "https://store.playstation.com/en-gb/concept/10000", `https://gog.com/game/${"a".repeat(2000)}`]) {
      expect(() => parseLink(bad), bad.slice(0, 40)).toThrow(LinkError);
    }
  });
  it("finds the first address in shared text", () => {
    expect(firstUrl("Look at this https://store.steampowered.com/app/1145360/Hades/ !")).toBe("https://store.steampowered.com/app/1145360/Hades/");
    expect(firstUrl("(see https://gg.deals/game/hades/).")).toBe("https://gg.deals/game/hades/");
    expect(firstUrl("no link")).toBeNull();
  });
});

const handles: DbHandle[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const h of handles.splice(0)) await h.close();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

const j = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const HADES = { id: 3001, name: "Hades", first_release_date: 1600000000, platforms: [{ name: "PC (Microsoft Windows)" }], genres: [{ name: "Roguelike" }], cover: { image_id: "co2" }, game_type: 0, total_rating: 93, summary: "Defy the god of the dead.", external_games: [{ category: 1, uid: "1145360" }] };

function makeFetch(calls: string[]) {
  return async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    const u = new URL(url);
    const body = String(init?.body ?? "");
    if (u.hostname === "id.twitch.tv") return j({ access_token: "tok", expires_in: 3600 });
    if (u.hostname === "api.igdb.com") {
      if (u.pathname === "/v4/external_games") return j(body.includes('"1145360"') ? [{ game: 3001 }] : []);
      if (u.pathname === "/v4/game_time_to_beats") return j([{ game_id: 3001, hastily: 3600 * 20, normally: 3600 * 25, completely: 3600 * 50 }]);
      if (u.pathname === "/v4/games") {
        if (body.includes("where id = 3001")) return j([HADES]);
        if (body.includes('slug = "hades"')) return j([{ id: 3001 }]);
        if (body.startsWith("search")) return j(/hades/i.test(body) ? [HADES] : [{ ...HADES, id: 3002, name: "Hades II", external_games: [] }]);
        return j([]);
      }
    }
    if (u.hostname === "store.steampowered.com" && u.pathname === "/api/appdetails") {
      const id = u.searchParams.get("appids");
      if (id === "1145360") return j({ "1145360": { success: true, data: { type: "game", name: "Hades", genres: [{ description: "Action" }, { description: "Indie" }], release_date: { date: "17 Sep, 2020" }, short_description: "Defy the god of the dead." } } });
      return j({ [id!]: { success: false } });
    }
    if (u.hostname === "store.steampowered.com" && u.pathname === "/api/storesearch/") return j({ items: [{ type: "app", id: 1145360, name: "Hades" }] });
    if (u.hostname === "en.wikipedia.org" && u.pathname.includes("/page/summary/")) {
      if (u.pathname.endsWith("/Grand_Theft_Auto_VI")) return j({ type: "standard", title: "Grand Theft Auto VI", pageid: 70042775, description: "2026 video game", extract: "Grand Theft Auto VI is an upcoming action-adventure game." });
      if (u.pathname.endsWith("/Cheese")) return j({ type: "standard", title: "Cheese", pageid: 1, description: "Dairy product", extract: "Cheese is food." });
      return j({}, 404);
    }
    if (u.hostname === "en.wikipedia.org") return j({ query: { pages: {} } });
    return j({}, 404);
  };
}

async function setup(opts: { igdb?: boolean; enrich?: boolean } = {}) {
  const handle = await testDb();
  handles.push(handle);
  const dataDir = await mkdtemp(join(tmpdir(), "gt-link-"));
  dirs.push(dataDir);
  const calls: string[] = [];
  const fetch = makeFetch(calls) as never;
  setGameinfoHttp(new HttpClient(fetch, { "*": 0 }, async () => {}));
  const enabled = opts.enrich ?? true;
  const wishlist = createWishlist({ db: handle.db, dataDir, enabled, igdbKeys: opts.igdb === false ? null : { clientId: "id", clientSecret: "s" }, fetch, gaps: { "*": 0 }, gapMs: 0 });
  const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none", DATA_DIR: dataDir, ENRICH: enabled ? "on" : "off" } as NodeJS.ProcessEnv);
  const app = createApp({ db: handle.db, env, ping: handle.ping, today: () => "2026-12-12", version: "t", wishlist });
  const get = async (link: string) => {
    const res = await app.request(`/api/gameinfo/from-link?url=${encodeURIComponent(link)}`, { headers: { "x-gt-client": "1" } });
    return { status: res.status, body: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  return { get, calls };
}

describe("GET /api/gameinfo/from-link", () => {
  it("Steam link with IGDB: the IGDB candidate by Steam id, with lengths", async () => {
    const { get, calls } = await setup();
    const r = await get("https://store.steampowered.com/app/1145360/Hades/");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ matchedBy: "steam", note: null, candidate: { igdbId: 3001, title: "Hades", year: 2020, steamAppId: 1145360, times: { mainMin: 20 * 60 } } });
    expect(calls.some((c) => c.includes("steampowered.com/app/"))).toBe(false); // the pasted page is never fetched
  });
  it("Steam link without IGDB: Steam's store data with the app id", async () => {
    const { get } = await setup({ igdb: false });
    const r = await get("https://store.steampowered.com/app/1145360/Hades/");
    expect(r.body).toMatchObject({ matchedBy: "steam", candidate: { igdbId: null, title: "Hades", year: 2020, genres: ["Action", "Indie"], steamAppId: 1145360, isDlc: false } });
    const none = await get("https://store.steampowered.com/app/999/Nope/");
    expect(none.body).toEqual({ candidate: null, matchedBy: "steam", note: "Steam has no store page for that app." });
  });
  it("IGDB link: by slug when IGDB is set up, else a title search from the slug", async () => {
    const a = await setup();
    expect((await a.get("https://www.igdb.com/games/hades")).body).toMatchObject({ matchedBy: "igdb", candidate: { igdbId: 3001 } });
    const b = await setup({ igdb: false });
    expect((await b.get("https://www.igdb.com/games/hades")).body).toMatchObject({ matchedBy: "title", candidate: { title: "Hades", steamAppId: 1145360 } });
  });
  it("Wikipedia link: only video game pages", async () => {
    const { get } = await setup({ igdb: false });
    expect((await get("https://en.wikipedia.org/wiki/Grand_Theft_Auto_VI")).body).toMatchObject({ matchedBy: "wikipedia", candidate: { title: "Grand Theft Auto VI", year: 2026, wikiPageId: 70042775, igdbId: null } });
    expect((await get("https://en.wikipedia.org/wiki/Cheese")).body).toEqual({ candidate: null, matchedBy: "wikipedia", note: "That Wikipedia page isn't about a video game." });
    expect((await get("https://en.wikipedia.org/wiki/Nothing_here")).body.candidate).toBeNull();
  });
  it("store slug: exact title match, else the closest result with a note", async () => {
    const { get } = await setup();
    expect((await get("https://www.gog.com/en/game/hades")).body).toMatchObject({ matchedBy: "title", note: null, candidate: { title: "Hades" } });
    const loose = await get("https://www.loaded.com/something-else-pc-steam-key-global");
    expect(loose.body.matchedBy).toBe("title");
    expect(loose.body.note).toBe('Closest match for "something else". Check it is the right game.');
    expect(loose.body.candidate.title).toBe("Hades II");
  });
  it("400 for bad links, 503 when lookups are off", async () => {
    const { get } = await setup();
    const bad = await get("http://localhost:8080/x");
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/can't read that link/);
    expect((await get("not a link")).status).toBe(400);
    const off = await setup({ enrich: false });
    expect((await off.get("https://store.steampowered.com/app/1145360/Hades/")).status).toBe(503);
  });
});
