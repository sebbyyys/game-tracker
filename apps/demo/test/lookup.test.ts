import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../server/src/app.ts";
import { loadEnv } from "../../server/src/env.ts";
import { games } from "../../server/src/db/schema.ts";
import { normalizeTitle } from "../../server/src/enrich/match.ts";
import { testDb } from "../../server/test/helpers.ts";
import catalogue from "../seed/catalogue.json";
import seed from "../seed/demo-seed.json";
import { COVER_ENTRIES } from "../src/covers-manifest.ts";
import { knownGames, matchKnown, mountLookups, searchKnown, type SeedFile } from "../src/lookup.ts";
import { TRY_TITLES } from "../src/picker.ts";

const list = knownGames(seed as unknown as SeedFile);
const seedTitles = [...new Set([...seed.backlog, ...seed.nowPlaying, ...seed.completed].map((g) => g.title))].sort((a, b) => a.localeCompare(b));
const picture = (slug: string) => fileURLToPath(new URL(`../public/covers/${slug}/header.jpg`, import.meta.url));
const found = (q: string) => searchKnown(list, q).map((k) => k.title);

describe("matching", () => {
  it("forgives case, accents, punctuation and part words", () => {
    expect(found("stardew")[0]).toBe("Stardew Valley");
    expect(found("VALL")).toContain("Stardew Valley");
    expect(found("baldurs gate")[0]).toBe("Baldur's Gate 3");
    expect(found("god of war ragnarok")[0]).toBe("God of War Ragnarök");
    expect(found("spiderman")[0]).toBe("Marvel's Spider-Man Remastered");
    expect(found("nier automata")[0]).toBe("NieR:Automata");
    expect(found("witcher").slice(0, 2)).toEqual(["The Witcher 3: Wild Hunt", "The Witcher 3: Wild Hunt - Blood and Wine"]);
    expect(found("the wit")[0]).toBe("The Witcher 3: Wild Hunt");
    expect(found("hades ii")[0]).toBe("Hades II");
    expect(found("vi")).toContain("Resident Evil Village"); // "vi" is also the numeral six, and still the start of a word
    expect(found("qqqq")).toEqual([]);
    expect(found("!!")).toEqual([]);
  });

  it("returns at most eight", () => {
    expect(found("s")).toHaveLength(8);
  });

  it("knows a tracked game by its Steam app, else its title", () => {
    const by = (title: string, releaseYear: number | null = null, steamAppId: number | null = null) => matchKnown(list, { title, releaseYear, steamAppId })?.title;
    expect(by("a short hike!")).toBe("A Short Hike");
    expect(by("Some other name", null, 413150)).toBe("Stardew Valley");
    expect(by("Stardew Valley", null, 1)).toBeUndefined(); // another app with the same name
    expect(by("Unpacking", 1994)).toBeUndefined(); // another game of that name, years apart
    expect(by("Unpack")).toBeUndefined();
  });
});

describe("the bundled list", () => {
  it("has about 40 games that the seed doesn't, each named and numbered once", () => {
    expect(catalogue.games.length).toBeGreaterThanOrEqual(38);
    const names = list.map((k) => normalizeTitle(k.title));
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(list.map((k) => k.appId)).size).toBe(list.length);
    const seeded = new Set(seedTitles.map(normalizeTitle));
    expect(catalogue.games.filter((g) => seeded.has(normalizeTitle(g.title)))).toEqual([]);
  });

  it("gives every game a picture on disk, so the pictures count the games", () => {
    for (const k of list) {
      const entry = COVER_ENTRIES.find((e) => e.title === k.title);
      expect(entry, k.title).toMatchObject({ appId: k.appId });
      expect(entry!.kinds, k.title).toContain("header");
      expect(existsSync(picture(entry!.slug)), k.title).toBe(true);
    }
    expect(COVER_ENTRIES).toHaveLength(list.length);
  });

  it("has sane facts", () => {
    for (const g of catalogue.games as Record<string, unknown>[]) {
      const name = g.title as string;
      expect(g.appId, name).toBeGreaterThan(0);
      expect((g.summary as string).length, name).toBeGreaterThan(30);
      expect((g.summary as string).length, name).toBeLessThan(250);
      expect((g.developers as string[]).length, name).toBeGreaterThan(0);
      const lengths = [g.hltbMainMin, g.hltbExtraMin, g.hltbCompletionistMin].filter((m) => m != null) as number[];
      expect(lengths, name).toEqual([...lengths].sort((a, b) => a - b));
      for (const m of lengths) expect(m >= 60 && m <= 30_000 && m % 30 === 0, `${name}: ${m}`).toBe(true);
      if (g.comingSoon) expect(lengths, name).toEqual([]);
      else expect(g.releaseDate, name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("offers titles that are on it but not yet tracked", () => {
    for (const t of TRY_TITLES) expect(catalogue.games.map((g) => g.title)).toContain(t);
  });

  it("leaves the seed's pictures where stored demos expect them (artVersion is the position)", () => {
    const titles = COVER_ENTRIES.map((e) => e.title);
    expect(titles.slice(0, seedTitles.length)).toEqual(seedTitles);
    expect(titles.slice(seedTitles.length)).toEqual(catalogue.games.map((g) => g.title));
  });
});

// Loose JSON access for assertions.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any;

describe("the demo's lookups over the real server", () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => close?.());

  async function demo() {
    const handle = await testDb();
    close = handle.close;
    const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none", ENRICH: "off" } as NodeJS.ProcessEnv);
    const app = new Hono();
    mountLookups(app, handle.db, list);
    app.route("/", createApp({ db: handle.db, env, ping: handle.ping, today: () => "2026-12-24", version: "test" }) as unknown as Hono);
    const call = async (path: string, method = "GET", json?: unknown): Promise<{ status: number; body: J }> => {
      const res = await app.request(path, { method, headers: { "x-gt-client": "web", "content-type": "application/json" }, body: json === undefined ? undefined : JSON.stringify(json) });
      return { status: res.status, body: await res.json() };
    };
    const add = async (input: Record<string, unknown>) => {
      const made = await call("/api/games", "POST", input);
      expect(made.status).toBe(201);
      return { id: made.body.result.id as number, activityId: made.body.activityId as number };
    };
    const game = async (id: number) => (await call(`/api/games/${id}`)).body.game;
    return { db: handle.db, call, add, game };
  }

  it("fills in a listed game while it is added, and the add can still be undone", async () => {
    const t = await demo();
    const { id, activityId } = await t.add({ title: "a short hike" });
    const known = list.find((k) => k.title === "A Short Hike")!;
    expect(await t.game(id)).toMatchObject({
      title: "a short hike",
      steamAppId: known.appId,
      developers: known.developers,
      genre: known.genre,
      genres: known.genres,
      releaseDate: known.releaseDate,
      releaseYear: known.releaseYear,
      hltbMainMin: known.hltbMainMin,
      hltb100Min: known.hltbCompletionistMin,
      artStatus: "found",
      artVersion: COVER_ENTRIES.findIndex((e) => e.title === "A Short Hike") + 1,
    });
    expect((await t.call(`/api/activity/${activityId}/undo`, "POST")).status).toBe(200);
    expect((await t.call(`/api/games/${id}`)).status).toBe(404);
  });

  it("never overwrites what was typed", async () => {
    const t = await demo();
    const { id } = await t.add({ title: "Unpacking", genre: "Tidying", hltbMain: 999, releaseYear: 2022 });
    expect(await t.game(id)).toMatchObject({ genre: "Tidying", hltbMainMin: 999, releaseYear: 2022, developers: expect.arrayContaining([expect.any(String)]) });
  });

  it("fills in a wishlist add, and marks a DLC", async () => {
    const t = await demo();
    const made = await t.call("/api/wishlist", "POST", { title: "Elden Ring: Shadow of the Erdtree" });
    expect(made.status).toBe(201);
    const [row] = await t.db.select().from(games);
    expect(row).toMatchObject({ owned: false, type: "DLC", steamAppId: 2778580, artStatus: "found" });
  });

  it("answers the wishlist page's search from the same list, and a picked result is added by its title", async () => {
    const t = await demo();
    const search = async (q: string) => t.call(`/api/wishlist/search?q=${encodeURIComponent(q)}`);
    const first = await search("vampire");
    expect(first.status).toBe(200);
    expect(first.body.results[0]).toEqual({ igdbId: null, title: "Vampire Survivors", year: 2022, platforms: [], genres: expect.any(Array), coverImageId: null, alreadyInTracker: null });
    const { title, year } = first.body.results[0];
    const made = await t.call("/api/wishlist", "POST", { title, year });
    expect(made.status).toBe(201);
    const [row] = await t.db.select().from(games);
    expect(row).toMatchObject({ title: "Vampire Survivors", owned: false, steamAppId: 1794680, artStatus: "found" });
    expect((await search("vampire")).body.results[0].alreadyInTracker).toMatchObject({ gameId: made.body.result.id, owned: false });
  });

  it("leaves a game it doesn't know as it was typed", async () => {
    const t = await demo();
    const { id } = await t.add({ title: "My Own Game" });
    expect(await t.game(id)).toMatchObject({ developers: null, genre: null, steamAppId: null, artVersion: 0 });
    expect(await t.call(`/api/games/${id}/enrich`, "POST", {})).toMatchObject({ status: 503, body: { error: { code: "demo" } } });
  });

  it("looks a listed game up again on request", async () => {
    const t = await demo();
    const [row] = await t.db.insert(games).values({ title: "Undertale", titleKey: "undertale", origin: "backlog" }).returning({ id: games.id });
    const r = await t.call(`/api/games/${row!.id}/enrich`, "POST", {});
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ steamAppId: 391540, artStatus: "found", hltbMainMin: 390 });
  });

  it("answers searches and Steam links like the server, saying what is tracked", async () => {
    const t = await demo();
    const before = await t.call("/api/gameinfo/search?q=vampire");
    expect(before.body.results[0]).toMatchObject({ title: "Vampire Survivors", alreadyInTracker: null, steamAppId: 1794680, times: { mainMin: 900 } });
    const { id } = await t.add({ title: "Vampire Survivors" });
    expect((await t.call("/api/gameinfo/search?q=vampire")).body.results[0].alreadyInTracker).toEqual({ gameId: id, status: "backlog", owned: true });

    const link = (url: string) => t.call(`/api/gameinfo/from-link?url=${encodeURIComponent(url)}`);
    expect((await link("https://store.steampowered.com/app/391540/Undertale/")).body).toMatchObject({ matchedBy: "steam", note: null, candidate: { title: "Undertale" } });
    expect((await link("https://store.steampowered.com/app/999999999/")).body).toMatchObject({ candidate: null, note: expect.stringContaining(`${list.length} games`) });
    expect((await link("nonsense")).status).toBe(400);
  });
});

it("keeps the covers manifest and the files in step", () => {
  const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("../public/covers/manifest.json", import.meta.url)), "utf8")) as Record<string, { slug: string; kinds: string[] }>;
  for (const e of Object.values(manifest)) for (const kind of e.kinds) expect(existsSync(fileURLToPath(new URL(`../public/covers/${e.slug}/${kind}.jpg`, import.meta.url))), `${e.slug}/${kind}`).toBe(true);
});
