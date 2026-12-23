import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import type { DbHandle } from "../src/db/client.ts";
import { HttpClient } from "../src/enrich/sources.ts";
import { loadEnv } from "../src/env.ts";
import { plainText, safeNewsUrl, setNewsHttp, steamNewsPage } from "../src/services/news.ts";
import { testDb } from "./helpers.ts";

const handles: DbHandle[] = [];
afterEach(async () => {
  for (const h of handles.splice(0)) await h.close();
});

const at = (iso: string) => Date.parse(iso) / 1000;
const post = (n: number, over: Record<string, unknown> = {}) => ({
  gid: String(n),
  title: `Post ${n}`,
  url: `https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/${n}`,
  contents: `Body ${n}`,
  date: at("2026-12-01T12:00:00Z"),
  ...over,
});

type Answer = () => Response | Promise<Response>;
const ok = (items: unknown[]): Answer => () => new Response(JSON.stringify({ appnews: { appid: 100, newsitems: items } }), { headers: { "content-type": "application/json" } });

async function setup(answer: Answer, vars: Record<string, string> = {}) {
  const handle = await testDb();
  handles.push(handle);
  const calls: string[] = [];
  const state = { now: Date.parse("2026-12-12T10:00:00Z"), answer };
  setNewsHttp(
    new HttpClient(
      async (url) => {
        calls.push(url);
        return state.answer();
      },
      { "*": 0 },
      async () => {},
    ),
  );
  const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none", ENRICH: "on", ...vars } as NodeJS.ProcessEnv);
  const app = createApp({ db: handle.db, env, ping: handle.ping, today: () => "2026-12-12", now: () => new Date(state.now), version: "test" });
  const create = async (data: Record<string, unknown>) => ((await (await app.request("/api/games", { method: "POST", headers: { "content-type": "application/json", "x-gt-client": "test" }, body: JSON.stringify(data) })).json()) as { result: { id: number } }).result.id;
  const news = async (id: number) => {
    const res = await app.request(`/api/games/${id}/news`);
    return { status: res.status, body: (await res.json()) as { items?: Record<string, string>[]; error?: { code: string; message: string } } };
  };
  return { app, calls, state, create, news };
}

describe("GET /api/games/{id}/news", () => {
  it("answers up to 5 posts as plain text with safe links, and asks Steam once an hour", async () => {
    const posts = [
      post(1, { title: "[b]Update[/b] &amp; fixes [Patch 1.2]", contents: "<p>Hello <a href='x'>there</a></p>\n\n[img]{STEAM_CLAN_IMAGE}/1/a.png[/img] [list][*]one[/list] https://example.com/x <script>alert(1)</script>done" }),
      post(2, { url: "https://evil.example/post", date: at("2026-06-30T23:30:00Z") }),
      post(3, { url: "javascript:alert(1)" }),
      post(4, { title: "" }),
      post(5),
      post(6),
      post(7),
    ];
    const t = await setup(ok(posts), { TZ: "Europe/London" });
    const id = await t.create({ title: "Zz News", steamAppId: 100 });
    const { status, body } = await t.news(id);
    expect(status).toBe(200);
    expect(body.items!.map((i) => i.id)).toEqual(["1", "2", "3", "5", "6"]);
    expect(body.items![0]).toEqual({ id: "1", title: "Update & fixes [Patch 1.2]", url: posts[0]!.url, date: "2026-12-01", excerpt: "Hello there one done" });
    // The local day, not the UTC one.
    expect(body.items![1]).toMatchObject({ url: steamNewsPage(100), date: "2026-07-01" });
    expect(body.items![2]!.url).toBe(steamNewsPage(100));
    expect(t.calls).toEqual(["https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=100&count=5&maxlength=300&feeds=steam_community_announcements"]);

    await t.news(id);
    expect(t.calls).toHaveLength(1);
    t.state.now += 61 * 60_000;
    await t.news(id);
    expect(t.calls).toHaveLength(2);
  });

  it("answers 502 when Steam can't be read, remembering that for a few minutes", async () => {
    const failures: Answer[] = [
      () => {
        throw new TypeError("fetch failed");
      },
      () => new Response("Too many", { status: 429 }),
      () => new Response("Forbidden", { status: 403 }),
      () => new Response("<html>", { status: 200 }),
      () => new Response("{}", { status: 200 }),
    ];
    for (const fail of failures) {
      const t = await setup(fail);
      const id = await t.create({ title: "Zz News", steamAppId: 100 });
      for (let i = 0; i < 2; i++) {
        const { status, body } = await t.news(id);
        expect([status, body.error!.code]).toEqual([502, "upstream"]);
      }
      expect(t.calls).toHaveLength(1);
      t.state.now += 6 * 60_000;
      t.state.answer = ok([post(1)]);
      expect((await t.news(id)).status).toBe(200);
    }
  });

  it("has nothing for a game with no Steam app, and 404 for no game, without asking Steam", async () => {
    const t = await setup(ok([post(1)]));
    const id = await t.create({ title: "Zz No Steam" });
    expect(await t.news(id)).toEqual({ status: 200, body: { items: [] } });
    expect((await t.news(9999)).status).toBe(404);
    expect(t.calls).toEqual([]);
  });

  it("answers 503 with lookups off, and is in the API document", async () => {
    const t = await setup(ok([post(1)]), { ENRICH: "off" });
    const id = await t.create({ title: "Zz News", steamAppId: 100 });
    const { status, body } = await t.news(id);
    expect([status, body.error!.code]).toEqual([503, "unavailable"]);
    expect(t.calls).toEqual([]);
    const doc = (await (await t.app.request("/api/openapi.json")).json()) as { paths: Record<string, unknown> };
    expect(doc.paths["/api/games/{id}/news"]).toBeDefined();
  });

  it("needs a sign-in like the other game routes", async () => {
    const t = await setup(ok([post(1)]), { AUTH_MODE: "password", APP_PASSWORD: "correct horse battery staple" });
    expect((await t.news(1)).status).toBe(401);
    expect(t.calls).toEqual([]);
  });
});

describe("news text and links", () => {
  it("cuts long text at a word and drops a tag cut off by Steam", () => {
    expect(plainText("alpha beta gamma delta", 12)).toBe("alpha beta…");
    expect(plainText("Read [url=https://st", 100)).toBe("Read");
    expect(plainText("Read <a href=\"https://st", 100)).toBe("Read");
    expect(plainText("&lt;img src=x onerror=alert(1)&gt;Hi &#x1F600;\u202e", 100)).toBe("Hi \u{1F600}");
    expect(plainText(undefined, 10)).toBe("");
  });

  it("keeps only https links on Steam's hosts", () => {
    for (const good of ["https://store.steampowered.com/news/app/1/view/2", "https://steamcommunity.com/games/x", "https://steamstore-a.akamaihd.net/news/externalpost/a/1"]) expect(safeNewsUrl(good, 1)).toBe(good);
    for (const bad of ["http://store.steampowered.com/x", "https://steampowered.com.evil.example/x", "https://evilsteamcommunity.com/x", "https://user@steamcommunity.com/x", "https://steamcommunity.com:444/x", 5, null]) expect(safeNewsUrl(bad, 1)).toBe(steamNewsPage(1));
  });
});
