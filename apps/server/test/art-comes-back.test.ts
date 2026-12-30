/** Round 69: a picture that didn't come is not a picture that doesn't exist. */
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.ts";
import { games } from "../src/db/schema.ts";
import { Enricher } from "../src/enrich/enricher.ts";
import { fetchImage, HttpClient, type FetchLike } from "../src/enrich/sources.ts";
import { loadEnv } from "../src/env.ts";
import { setGameinfoHttp } from "../src/routes/gameinfo.ts";
import { createWishlist } from "../src/wishlist/index.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";

interface Net {
  /** What Steam's image hosts answer for an app: a status, or "offline". 404 when not set. */
  steam: Record<number, number | "offline">;
  /** The same for one file, as "app/file". */
  files: Record<string, number>;
  /** Store appdetails status. */
  details: number;
  /** IGDB images and Wikipedia's picture. */
  igdb: number;
  wiki: number;
  /** Marks the pictures served now, to tell a fresh download from a kept file. */
  version: number;
  calls: string[];
}
const net = (): Net => ({ steam: {}, files: {}, details: 200, igdb: 404, wiki: 404, version: 1, calls: [] });
const jpeg = (...mark: number[]) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...mark]);
const picture = (status: number, ...mark: number[]) => (status === 200 ? new Response(jpeg(...mark), { headers: { "content-type": "image/jpeg" } }) : new Response("no", { status }));

function fakeFetch(n: Net): FetchLike {
  return async (url) => {
    n.calls.push(url);
    const u = new URL(url);
    if (u.hostname.endsWith("steamstatic.com")) {
      const [, app, file] = /\/apps\/(\d+)\/(.+)$/.exec(u.pathname)!;
      const status = n.files[`${app}/${file}`] ?? n.steam[Number(app)] ?? 404;
      if (status === "offline") throw new TypeError("fetch failed");
      return picture(status, n.version, Number(app));
    }
    if (u.hostname === "store.steampowered.com" && u.pathname === "/api/appdetails") return n.details === 200 ? Response.json({}) : new Response("no", { status: n.details });
    if (u.hostname === "store.steampowered.com") return Response.json({ items: [] });
    if (u.hostname === "backloggd.com") return Response.json({ suggestions: [] });
    if (u.hostname === "en.wikipedia.org" && u.searchParams.has("pageids")) return Response.json({ query: { pages: { "777": { title: "A Game" } } } });
    if (u.hostname === "en.wikipedia.org" && u.pathname === "/w/api.php") return Response.json({ query: { search: [] } });
    if (u.hostname === "en.wikipedia.org") return Response.json({ originalimage: { source: "https://upload.wikimedia.org/wikipedia/en/a.jpg" } });
    if (u.hostname === "upload.wikimedia.org") return picture(n.wiki, n.version);
    if (u.hostname === "images.igdb.com") return picture(n.igdb, n.version);
    return new Response("no", { status: 404 });
  };
}

const START = new Date("2026-12-12T10:00:00Z").getTime();
let now = START;
/** Move the clock on (only Date is faked). */
const later = (ms: number) => vi.setSystemTime((now += ms));
const MIN = 60_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime((now = START));
});
afterEach(() => vi.useRealTimers());

describe("fetchImage", () => {
  it("says there is no picture only for 404 and 410; anything else is a failure", async () => {
    const http = (status: number) => new HttpClient(async () => new Response("no", { status }), { "*": 0 });
    for (const s of [404, 410]) expect(await fetchImage(http(s), "https://example.test/a.jpg")).toBeNull();
    for (const s of [403, 500, 502, 504]) await expect(fetchImage(http(s), "https://example.test/a.jpg")).rejects.toThrow(`answered ${s}`);
  });
});

describe("pictures for search results and tiles", () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const c of closers.splice(0)) await c();
  });

  async function setup() {
    const handle = await testDb();
    const dataDir = await mkdtemp(path.join(tmpdir(), "gt-back-"));
    closers.push(async () => {
      await handle.close();
      await rm(dataDir, { recursive: true, force: true });
    });
    const n = net();
    const fetch = fakeFetch(n);
    setGameinfoHttp(new HttpClient(fetch, { "*": 0 }, async () => {}));
    const wishlist = createWishlist({ db: handle.db, dataDir, enabled: true, igdbKeys: null, fetch: fetch as never, gaps: { "*": 0 }, gapMs: 0 });
    const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none", DATA_DIR: dataDir } as NodeJS.ProcessEnv);
    const app = createApp({ db: handle.db, env, ping: handle.ping, today: () => "2026-12-12", version: "t", wishlist });
    const get = async (p: string) => (await app.request(p, { headers: { "x-gt-client": "1" } })).status;
    return { n, get };
  }

  for (const [route, fail] of [["steam-cover", 502], ["steam-header", 502], ["steam-cover", 403], ["steam-header", 500]] as const) {
    it(`${route}: ${fail} is not remembered as "none"; it answers 503, holds off, then serves`, async () => {
      const { n, get } = await setup();
      n.steam[22] = fail;
      expect(await get(`/api/gameinfo/${route}/22`)).toBe(503);
      const asked = n.calls.length;
      expect(await get(`/api/gameinfo/${route}/22`)).toBe(503);
      expect(n.calls.length).toBe(asked); // held off
      n.steam[22] = 200;
      later(31_000);
      expect(await get(`/api/gameinfo/${route}/22`)).toBe(200);
    });
  }

  it("wiki-cover: a failure answers 503, then the picture comes", async () => {
    const { n, get } = await setup();
    n.wiki = 502;
    expect(await get("/api/gameinfo/wiki-cover/777")).toBe(503);
    n.wiki = 200;
    later(31_000);
    expect(await get("/api/gameinfo/wiki-cover/777")).toBe(200);
  });

  it("remembers a real 'none' for a day, not for ever", async () => {
    const { n, get } = await setup();
    expect(await get("/api/gameinfo/steam-cover/22")).toBe(404);
    const asked = n.calls.length;
    later(60 * MIN);
    expect(await get("/api/gameinfo/steam-cover/22")).toBe(404);
    expect(n.calls.length).toBe(asked);
    n.steam[22] = 200;
    later(24 * 60 * MIN);
    expect(await get("/api/gameinfo/steam-cover/22")).toBe(200);
  });

  it("IGDB cover: a failure answers 503 and is held off; a real none stays 404", async () => {
    const { n, get } = await setup();
    expect(await get("/api/igdb/cover/nothing1")).toBe(404);
    n.igdb = 403;
    expect(await get("/api/igdb/cover/co1abc")).toBe(503);
    const asked = n.calls.length;
    expect(await get("/api/igdb/cover/co1abc")).toBe(503);
    expect(n.calls.length).toBe(asked);
    n.igdb = 200;
    later(31_000);
    expect(await get("/api/igdb/cover/co1abc")).toBe(200);
  });
});

describe("art lookups and a picture host that fails", () => {
  let dataDir: string;
  let t: Awaited<ReturnType<typeof testApp>>;
  let n: Net;
  let e: Enricher;
  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "gt-back-"));
    n = net();
    setGameinfoHttp(new HttpClient(fakeFetch(n), { "*": 0 }, async () => {}));
    t = await testApp({ DATA_DIR: dataDir }, { enricher: (db) => new Enricher({ db, dataDir, fetch: fakeFetch(n), gaps: { "*": 0 } }) });
    e = t.enricher!;
  });
  afterEach(async () => {
    await t.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const row = async (id: number) => (await t.db.select().from(games).where(eq(games.id, id)))[0]!;
  const add = async (title: string, steamAppId: number | null) => {
    const res = await t.api("/api/games", { method: "POST", json: { title } });
    const id = ((await res.json()) as { result: { id: number } }).result.id;
    later(1000);
    await t.db.update(games).set({ steamAppId, artStatus: null }).where(eq(games.id, id));
    return id;
  };
  /** The header the game's art address serves now: its version and app marks, or the status. */
  const header = async (id: number) => {
    const res = await t.api(`/api/games/${id}/art/header`);
    return res.status === 200 ? [...new Uint8Array(await res.arrayBuffer()).slice(4)] : res.status;
  };
  const refresh = async (id: number, json: object = {}) => expect((await t.api(`/api/games/${id}/enrich`, { method: "POST", json })).status).toBe(202);
  /** Run the queue now and after each wait a failed picture gets. */
  const settle = async () => {
    await e.drain();
    for (const wait of [6 * MIN, 11 * MIN]) {
      later(wait);
      await e.drain();
    }
  };
  const artDir = (app: number) => path.join(dataDir, "art", "steam", String(app));

  it("a lasting 500 for one game doesn't block the next, gets a few tries and is never saved as 'none'", async () => {
    n.steam[20] = 200;
    const next = await add("Works Fine", 20);
    n.steam[10] = 500;
    const broken = await add("Broken Pictures", 10); // newest: first in the queue
    expect(await e.drain()).toBe(2);
    expect((await row(next)).artStatus).toBe("found");
    expect((await row(broken)).artStatus).toBe("error");
    const tries = () => n.calls.filter((c) => c.includes("/apps/10/library_hero.jpg") && c.includes("cdn.")).length;
    expect(tries()).toBe(1);
    later(6 * MIN);
    await e.drain();
    later(11 * MIN);
    await e.drain();
    expect(tries()).toBe(3);
    later(60 * MIN);
    await e.drain();
    expect(tries()).toBe(3); // left for the weekly retry
    later(8 * 24 * 60 * MIN);
    n.steam[10] = 200;
    expect(await e.requeueStale()).toBe(1);
    await e.drain();
    expect(await header(broken)).toEqual([1, 10]);
  });

  it("finishes with the pictures that did come, and takes the game again in the weekly retry", async () => {
    n.steam[10] = 200;
    n.files["10/library_hero.jpg"] = 403;
    const id = await add("Half There", 10);
    await settle();
    expect(await row(id)).toMatchObject({ artStatus: "found", artKinds: ["header", "logo"] });
    delete n.files["10/library_hero.jpg"];
    later(8 * 24 * 60 * MIN);
    expect(await e.requeueStale()).toBe(1);
    await e.drain();
    expect((await row(id)).artKinds).toEqual(["hero", "header", "logo"]);
    later(8 * 24 * 60 * MIN);
    expect(await e.requeueStale()).toBe(0);
  });

  it("a failed lookup keeps the matched Steam app (no borrowing the base game's art)", async () => {
    n.steam[31] = 200;
    await add("Stellar Base", 31);
    await e.drain();
    n.steam[30] = 500;
    const id = await add("Stellar Base: Extra Bits", 30);
    await settle();
    expect((await row(id)).steamAppId).toBe(30);
  });

  it("healing a game whose app has nothing left doesn't move it to the base game's app", async () => {
    n.steam[31] = 200;
    await add("Stellar Base", 31);
    await e.drain();
    n.steam[30] = 200;
    const id = await add("Stellar Base: Extra Bits", 30);
    await e.drain();
    await rm(artDir(30), { recursive: true });
    n.steam[30] = 404;
    expect(await header(id)).toBe(404);
    await e.drain();
    expect((await row(id)).steamAppId).toBe(30);
  });

  it("a 503 that stays for one picture stops the queue only a few times", async () => {
    n.steam[20] = 200;
    const next = await add("Works Fine", 20);
    n.steam[10] = 200;
    n.files["10/library_hero.jpg"] = 503;
    const id = await add("Busy Hero", 10);
    for (let i = 0; i < 3; i++) await e.step();
    expect((await row(id)).artStatus).toBe("found");
    await e.drain();
    expect((await row(next)).artStatus).toBe("found");
  });

  it("offline still leaves everything queued", async () => {
    n.steam[10] = "offline";
    const id = await add("No Network", 10);
    for (let i = 0; i < 5; i++) await e.step();
    expect((await row(id)).artStatus).toBe("pending");
  });

  it("the store failing for one app's header doesn't block the queue", async () => {
    n.steam[20] = 200;
    const next = await add("Works Fine", 20);
    n.details = 500;
    const id = await add("Header Elsewhere", 10);
    expect(await e.drain()).toBe(2);
    expect((await row(id)).artStatus).toBe("error");
    expect((await row(next)).artStatus).toBe("found");
  });

  it("looks a game up again when a picture it says it has is gone, once a day", async () => {
    n.steam[10] = 200;
    const id = await add("Lost File", 10);
    await e.drain();
    const before = (await row(id)).artVersion;
    await rm(artDir(10), { recursive: true });
    expect(await header(id)).toBe(404);
    await e.drain();
    expect(await header(id)).toEqual([1, 10]);
    expect((await row(id)).artVersion).toBeGreaterThan(before);
    await rm(artDir(10), { recursive: true });
    expect(await header(id)).toBe(404);
    expect((await row(id)).artStatus).toBe("found"); // not twice a day
    later(25 * 60 * MIN);
    expect(await header(id)).toBe(404);
    expect((await row(id)).artStatus).toBeNull();
  });

  it("Refresh art while Steam is down keeps the art, and still fetches fresh files afterwards", async () => {
    n.steam[10] = 200;
    const id = await add("Refresh Me", 10);
    await e.drain();
    for (const down of [500, "offline"] as const) {
      n.steam[10] = down;
      await refresh(id);
      expect(await header(id)).toEqual([1, 10]); // nothing is deleted while it waits
      await e.drain();
      expect(await header(id)).toEqual([1, 10]);
      expect((await row(id)).artKinds).toEqual(["hero", "header", "logo"]);
    }
    n.steam[10] = 200;
    n.version = 2;
    later(6 * MIN);
    await e.drain();
    expect(await header(id)).toEqual([2, 10]);
  });

  it("Refresh art drops a picture Steam really no longer has", async () => {
    n.steam[10] = 200;
    const id = await add("Logo Removed", 10);
    await e.drain();
    n.files["10/logo.png"] = 404;
    await refresh(id);
    await e.drain();
    expect((await row(id)).artKinds).toEqual(["hero", "header"]);
    await expect(access(path.join(artDir(10), "logo.jpg"))).rejects.toThrow();
  });

  it("pinning another app while Steam is down keeps the old art until the new one arrives", async () => {
    n.steam[10] = 200;
    const id = await add("Wrong Match", 10);
    await e.drain();
    n.steam[40] = 500;
    await refresh(id, { steamAppId: 40 });
    expect(await header(id)).toEqual([1, 10]);
    await e.drain();
    expect(await header(id)).toEqual([1, 10]);
    expect((await row(id)).steamAppId).toBe(40);
    await e.pruneCache();
    expect(await header(id)).toEqual([1, 10]);
    n.steam[40] = 200;
    later(6 * MIN);
    await e.drain();
    expect(await header(id)).toEqual([1, 40]);
  });

  it("pinning an app that has no art takes the old art away, as before", async () => {
    n.steam[10] = 200;
    const id = await add("Plain", 10);
    await e.drain();
    await refresh(id, { steamAppId: 41 });
    await e.drain();
    expect(await row(id)).toMatchObject({ artStatus: "not_found", artKinds: [] });
    expect(await header(id)).toBe(404);
  });

  it("Refresh art drops the app's held search pictures", async () => {
    const id = await add("Held None", 10);
    await e.drain();
    const cover = async () => (await t.api("/api/gameinfo/steam-cover/10")).status;
    expect(await cover()).toBe(404);
    n.steam[10] = 200;
    expect(await cover()).toBe(404);
    await refresh(id);
    expect(await cover()).toBe(200);
  });
});
