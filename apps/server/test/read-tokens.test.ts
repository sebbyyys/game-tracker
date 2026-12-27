import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetLimiter } from "../src/auth/limiter.ts";
import { READ_ONLY_PATHS } from "../src/auth/readonly.ts";
import { exportZip } from "../src/backup/export.ts";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import { apiTokens, users } from "../src/db/schema.ts";
import { resetAllData } from "../src/services/data.ts";
import { TEST_PASSWORD, TEST_TOKEN, testApp } from "./app-helpers.ts";

type App = Awaited<ReturnType<typeof testApp>>;
const apps: App[] = [];
beforeEach(() => resetLimiter());
afterEach(async () => {
  vi.restoreAllMocks();
  for (const a of apps.splice(0)) await a.close();
});

async function app(env: Parameters<typeof testApp>[0] = {}, extra: Parameters<typeof testApp>[1] = {}) {
  const t = await testApp(env, extra);
  apps.push(t);
  return t;
}

/** A request with exactly these headers (testApp's `api` always adds the API_TOKEN). */
const send = (t: App, path: string, init: RequestInit = {}) => t.app.request(`http://localhost${t.env.BASE_PATH}${path}`, init);
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const read = (t: App, token: string, path: string, init: RequestInit = {}) => send(t, path, { ...init, headers: { ...bearer(token), ...(init.headers as Record<string, string>) } });

/** The person at the browser: a session cookie and the web app's header, or just the header with AUTH_MODE=none. */
async function person(t: App, username = "admin", password = TEST_PASSWORD) {
  let cookie = "";
  if (t.env.AUTH_MODE !== "none") {
    const res = await send(t, "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) });
    expect(res.status).toBe(200);
    cookie = /gt_session=[^;]+/.exec(res.headers.get("set-cookie")!)![0];
  }
  const call = (path: string, init: RequestInit & { json?: unknown } = {}) =>
    send(t, path, {
      ...init,
      headers: { ...(cookie ? { cookie } : {}), "x-gt-client": "test", ...(init.json === undefined ? {} : { "content-type": "application/json" }), ...(init.headers as Record<string, string>) },
      body: init.json === undefined ? init.body : JSON.stringify(init.json),
    });
  return Object.assign(call, { cookie });
}

interface Made {
  id: number;
  name: string;
  hint: string;
  createdAt: string;
  lastUsedAt: string | null;
  token: string;
}

async function makeToken(t: App, name = "Dashboard"): Promise<Made> {
  const res = await (await person(t))("/api/tokens", { method: "POST", json: { name } });
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as Made;
}

const rows = (t: App) => t.db.select().from(apiTokens).orderBy(apiTokens.id);
const hashOf = (token: string) => createHash("sha256").update(token).digest("base64url");
const errorOf = async (res: Response) => ((await res.json()) as { error: { code: string; message: string } }).error;

/** A game, a list and a lookup item, so there's something to read and something a write could damage. */
async function fill(t: App) {
  const post = async (path: string, json: unknown) => {
    const res = await t.api(path, { method: "POST", json });
    expect(res.status, `${path} ${await res.clone().text()}`).toBeLessThan(300);
    return ((await res.json()) as { result: { id: number } }).result.id;
  };
  const game = await post("/api/games", { title: "Zz Token Game", owned: true, notes: "Zz a note", tags: ["Zz tag"] });
  const list = await post("/api/lists", { name: "Zz list", gameIds: [game] });
  await post("/api/lookup", { name: "Zz Lookup Name" });
  return { game, list };
}

/** Every row of every table as text, to tell whether anything at all changed. */
async function everything(t: App, except: string[] = []) {
  const found = (await t.db.execute(sql`select table_schema as s, table_name as n from information_schema.tables where table_schema in ('public', 'drizzle') and table_type = 'BASE TABLE' order by 1, 2`)) as unknown as { rows: { s: string; n: string }[] };
  const out: Record<string, string[]> = {};
  for (const { s, n } of found.rows) {
    if (except.includes(n)) continue;
    const r = (await t.db.execute(sql.raw(`select x::text as row from "${s}"."${n}" x order by 1`))) as unknown as { rows: { row: string }[] };
    out[n] = r.rows.map((x) => x.row);
  }
  return out;
}

type Doc = { paths: Record<string, Record<string, unknown>> };
const openapi = async (t: App) => (await (await send(t, "/api/openapi.json")).json()) as Doc;

// ---------------------------------------------------------------------------------------------------------------------
// What may be read. A new GET route fails the first test below until it is put in one of these, or in the allow list.

/** Open to anyone, token or not: a token changes nothing about them. */
const OPEN = ["/api/auth/status", "/api/auth/oidc/login", "/api/auth/oidc/callback", "/api/openapi.json", "/api/docs", "/api/docs/scalar.js", "/api/calendar/feed/{key}.ics"];

/** Closed to a read-only token: settings, accounts, backups, secrets, and whatever contacts another service or writes. */
const REFUSED = [
  "/api/achievements/sync/status",
  // Downloads the icon from Steam and keeps a copy of it.
  "/api/achievements/{id}/icon",
  "/api/activity",
  "/api/activity/export.csv",
  "/api/backup",
  "/api/backup/checks",
  "/api/backups",
  "/api/backups/{name}",
  "/api/calendar/link",
  "/api/currencies",
  "/api/data/check",
  "/api/data/reset",
  "/api/enrich",
  "/api/enrich/sources",
  "/api/export.zip",
  "/api/gameinfo/from-link",
  "/api/gameinfo/search",
  "/api/gameinfo/steam-cover/{appId}",
  "/api/gameinfo/steam-header/{appId}",
  "/api/gameinfo/wiki-cover/{pageId}",
  "/api/games/duplicates",
  "/api/games/{id}/art/custom",
  "/api/games/{id}/art/report",
  "/api/games/{id}/merge-info",
  "/api/games/{id}/news",
  "/api/igdb/cover/{imageId}",
  "/api/import/steam",
  "/api/import/steam/preview/{id}",
  "/api/import/template.xlsx",
  "/api/import/template/{file}",
  "/api/lookup",
  "/api/notifications",
  "/api/notifications/channels",
  "/api/people",
  "/api/pick/pool",
  "/api/prices/stores",
  "/api/profile",
  "/api/profile/avatar",
  "/api/search/extras",
  "/api/settings",
  "/api/setup",
  "/api/steam/sync/status",
  "/api/steam/untracked",
  "/api/steam/wishlist/pending",
  "/api/suggestions",
  "/api/time/games/{id}",
  "/api/time/sources",
  "/api/tokens",
  "/api/wishlist/search",
  "/api/wishlist/status",
];

/** The GET paths the app really answers: the document's, and the routes registered by hand, which it may not list. */
async function getPaths(t: App) {
  const doc = await openapi(t);
  const documented = Object.entries(doc.paths).filter(([, item]) => "get" in item).map(([p]) => p);
  const registered = (t.app as unknown as { routes: { method: string; path: string }[] }).routes
    .filter((r) => r.method === "GET" && r.path.startsWith("/api/"))
    .map((r) => (r.path === "/api/calendar/feed/:file" ? "/api/calendar/feed/{key}.ics" : r.path.replace(/:(\w+)/g, "{$1}")));
  return [...new Set([...documented, ...registered])].sort();
}

const fillPath = (p: string, id: number, listId = 1) =>
  p
    .replace(/^\/api\/lists\/\{id\}/, `/api/lists/${listId}`)
    .replace("{id}", String(id))
    .replace("{kind}", "header")
    .replace("{year}", "2026")
    .replace(/\{[^}]+\}/g, "1");

describe("what a read-only token may read", () => {
  it("has decided on every GET route", async () => {
    const t = await app();
    const paths = await getPaths(t);
    const allowed: readonly string[] = READ_ONLY_PATHS;
    for (const p of paths) expect([allowed, REFUSED, OPEN].filter((l) => l.includes(p)).length, `${p}: name it in exactly one of the allow list, REFUSED or OPEN`).toBe(1);
    for (const p of [...allowed, ...REFUSED, ...OPEN]) expect(paths, `${p} is no longer a route`).toContain(p);
  });

  it("answers the allowed ones without writing anything or calling anywhere, and refuses the rest", async () => {
    const t = await app();
    const { game, list } = await fill(t);
    const { token } = await makeToken(t);
    const before = await everything(t, ["api_tokens"]);
    const outside = vi.spyOn(globalThis, "fetch");
    for (const p of READ_ONLY_PATHS) {
      const url = fillPath(p, p.startsWith("/api/platforms") ? 999 : game, list) + (p === "/api/calendar" ? "?from=2026-12-01&to=2026-12-12" : "");
      const res = await read(t, token, url);
      // 404: there is no such picture, icon or release here. Never a refusal.
      expect([200, 404], `${url} ${res.status}`).toContain(res.status);
      if (res.status === 404) expect((await errorOf(res)).message, url).not.toMatch(/no API route/);
      const head = await read(t, token, url, { method: "HEAD" });
      expect(head.status, `HEAD ${url}`).toBe(res.status);
    }
    for (const p of REFUSED) {
      const url = fillPath(p, game, list);
      const res = await read(t, token, url);
      expect(res.status, url).toBe(403);
      expect(await errorOf(res), url).toEqual({ code: "forbidden", message: "This token can't read that." });
      expect((await read(t, token, url, { method: "HEAD" })).status, `HEAD ${url}`).toBe(403);
    }
    expect(outside).not.toHaveBeenCalled();
    expect(await everything(t, ["api_tokens"])).toEqual(before);
  });

  it("gives the game with its notes, and the counts", async () => {
    const t = await app();
    const { game } = await fill(t);
    const { token } = await makeToken(t);
    const res = await read(t, token, `/api/games/${game}`);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toContain("Zz a note");
    expect((await read(t, token, "/api/counts")).status).toBe(200);
  });
});

describe.each(["password", "none"])("a read-only token can't change anything (AUTH_MODE=%s)", (mode) => {
  it("is refused every write in the API document, and the database stays as it was", async () => {
    const t = await app({ AUTH_MODE: mode });
    const { game } = await fill(t);
    const { token } = await makeToken(t);
    const me = await person(t);
    const doc = await openapi(t);
    const writes = Object.entries(doc.paths).flatMap(([p, item]) => ["post", "put", "patch", "delete"].filter((m) => m in item).map((m) => [m.toUpperCase(), fillPath(p, game)] as const));
    expect(writes.length).toBeGreaterThan(100);
    const before = await everything(t);
    const json = JSON.stringify({ confirm: "DELETE", name: "Zz other", title: "Zz other", names: ["Zz other"], ids: [game], username: "admin", password: TEST_PASSWORD });
    for (const [method, url] of writes) {
      // Alone, and with everything that would let a person through: the web app's header and a signed-in cookie.
      for (const extra of [{}, { "x-gt-client": "test", ...(me.cookie ? { cookie: me.cookie } : {}) }]) {
        const res = await read(t, token, url, { method, headers: { "content-type": "application/json", ...extra }, body: json });
        expect(res.status, `${method} ${url}`).toBe(403);
        expect(await errorOf(res), `${method} ${url}`).toEqual({ code: "forbidden", message: "This token is read-only." });
      }
    }
    expect(await everything(t)).toEqual(before);
  });

  it("gets no more from a cookie or the web app's header sent along", async () => {
    const t = await app({ AUTH_MODE: mode });
    await fill(t);
    const { token } = await makeToken(t);
    const me = await person(t);
    for (const url of ["/api/settings", "/api/profile", "/api/backup", "/api/tokens", "/api/calendar/link", "/api/export.zip"]) {
      const res = await me(url, { headers: bearer(token) });
      expect(res.status, url).toBe(403);
    }
    expect((await me("/api/counts", { headers: bearer(token) })).status).toBe(200);
  });

  it("can't use other methods or pretend to be one of them", async () => {
    const t = await app({ AUTH_MODE: mode });
    const { game } = await fill(t);
    const { token } = await makeToken(t);
    const before = await everything(t, ["api_tokens"]);
    for (const method of ["OPTIONS", "PROPFIND", "PUT", "DELETE", "PATCH", "POST"]) {
      const res = await read(t, token, `/api/games/${game}`, { method, headers: { "x-gt-client": "test", "x-http-method-override": "GET", "x-method-override": "GET" } });
      expect(res.status, method).toBe(403);
    }
    expect((await read(t, token, `/api/games/${game}?_method=DELETE`, { method: "POST", headers: { "x-gt-client": "test" } })).status).toBe(403);
    // An override header on a GET is only a header: it stays a read.
    expect((await read(t, token, `/api/games/${game}?_method=DELETE`, { headers: { "x-http-method-override": "DELETE" } })).status).toBe(200);
    expect(await everything(t, ["api_tokens"])).toEqual(before);
  });

  it("stops working when it's removed, and a made-up one never worked", async () => {
    const t = await app({ AUTH_MODE: mode });
    const made = await makeToken(t);
    expect((await read(t, made.token, "/api/counts")).status).toBe(200);
    const me = await person(t);
    expect((await me(`/api/tokens/${made.id}`, { method: "DELETE" })).status).toBe(200);
    for (const token of [made.token, `gtr_${"a".repeat(43)}`]) {
      for (const [method, url] of [["GET", "/api/counts"], ["GET", "/api/settings"], ["POST", "/api/games"]] as const) {
        const res = await read(t, token, url, { method, headers: { "x-gt-client": "test" } });
        expect(res.status, `${method} ${url}`).toBe(401);
        expect(await errorOf(res)).toEqual({ code: "unauthorized", message: "That API token isn't valid. It may have been removed in Settings." });
      }
      // Sending a cookie too doesn't bring it back.
      if (me.cookie) expect((await read(t, token, "/api/counts", { headers: { cookie: me.cookie } })).status).toBe(401);
    }
  });

  it("is read-only however the header is written", async () => {
    const t = await app({ AUTH_MODE: mode });
    const { token } = await makeToken(t);
    for (const authorization of [`bearer ${token}`, `BEARER    ${token}`, `Bearer ${token}  `]) {
      expect((await send(t, "/api/counts", { headers: { authorization } })).status, authorization).toBe(200);
      expect((await send(t, "/api/games", { method: "POST", headers: { authorization, "x-gt-client": "test" } })).status, authorization).toBe(403);
    }
  });

  it("leaves the open pages and the calendar feed as they are", async () => {
    const t = await app({ AUTH_MODE: mode });
    const { token } = await makeToken(t);
    const me = await person(t);
    const key = ((await (await me("/api/calendar/link", { method: "POST" })).json()) as { key: string }).key;
    for (const url of ["/api/openapi.json", "/api/docs", "/api/auth/status", `/api/calendar/feed/${key}.ics`, `/api/calendar/feed/${"x".repeat(43)}.ics`]) {
      const without = await send(t, url);
      const withIt = await read(t, token, url);
      expect(withIt.status, url).toBe(without.status);
      expect(await withIt.text(), url).toBe(await without.text());
    }
  });
});

describe.each(["", "/games"])("path spellings (BASE_PATH=%j)", (base) => {
  it("never gets at anything off the list", async () => {
    const t = await app({ BASE_PATH: base });
    const { game } = await fill(t);
    const { token } = await makeToken(t);
    const tries = [
      "/api/settings/",
      "//api/settings",
      "/api//settings",
      "/api/%73ettings",
      "/api/%62ackup",
      "/API/settings",
      "/api/Settings",
      "/api/settings;x",
      "/api/settings%00",
      "/api/settings%0a",
      "/api/counts%0a",
      "/api/counts/",
      "/api/counts%2F..%2Fsettings",
      "/api/counts/..%2Fsettings",
      "/api/counts%3F/../settings",
      "/api/counts/../settings",
      "/api/counts/%2e%2e/settings",
      "/api/counts/.%2E/settings",
      "/api/counts\\..\\settings",
      `/api/games/${game}/art/../../../settings`,
      `/api/games/${game}%2Fmerge-info`,
      `/api/games/${game}/merge-info`,
      "/api/games/duplicates",
      "/api/games/1.0",
      "/api/games/%64uplicates",
      "/api/docs/../settings",
      "/api/docs/%2e%2e/settings",
      "/api/docs/..%2Fsettings",
      "/api/calendar/feed/../link",
      "/api/calendar/%6Cink",
      "/api/platforms/icon/../../backup",
      "/api/settings?x=/api/counts",
      "/api/settings#/api/counts",
    ];
    for (const url of tries) {
      const res = await read(t, token, url);
      expect([403, 404], `${url} ${res.status}`).toContain(res.status);
      expect(await res.text(), url).not.toMatch(/yearlyGoal|pickWeights|Zz a note/);
    }
    if (base) {
      for (const url of ["/api/settings", `/${base}/api/settings`, `${base}${base}/api/settings`]) {
        const res = await t.app.request(`http://localhost${url}`, { headers: bearer(token) });
        expect([403, 404], `${url} ${res.status}`).toContain(res.status);
      }
    }
    // The guard reads the path the router reads: an escaped digit is the same game to both.
    const escaped = await read(t, token, `/api/games/${[...String(game)].map((d) => `%3${d}`).join("")}`);
    expect(escaped.status).toBe(200);
    expect(await escaped.text()).toContain("Zz Token Game");
    expect((await read(t, token, "/api/counts")).status).toBe(200);
  });
});

describe("the other ways in stay as they were", () => {
  it("still gives the API_TOKEN everything, even one shaped like a read-only token", async () => {
    const shaped = `gtr_${"A".repeat(43)}`;
    const t = await app({ API_TOKEN: shaped });
    expect((await read(t, shaped, "/api/settings")).status).toBe(200);
    expect((await read(t, shaped, "/api/games", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Zz Api Game" }) })).status).toBeLessThan(300);
    // Anything else of the wrong shape is just a wrong API token.
    for (const token of [`gtr_${"a".repeat(42)}`, `gtr_${"a".repeat(44)}`, `GTR_${"a".repeat(43)}`]) {
      const res = await read(t, token, "/api/counts");
      expect(res.status).toBe(401);
      expect((await errorOf(res)).message).toContain("API_TOKEN");
    }
  });
});

describe("when it was last used", () => {
  it("is written at most every ten minutes, and never for a refused request", async () => {
    let clock = new Date("2026-12-26T10:00:00Z");
    const t = await app({}, { now: () => clock });
    const { token } = await makeToken(t);
    const used = async () => (await rows(t))[0]!.lastUsedAt?.toISOString() ?? null;
    await read(t, token, "/api/settings");
    await read(t, token, "/api/games", { method: "POST" });
    expect(await used()).toBeNull();
    await read(t, token, "/api/counts", { method: "HEAD" });
    expect(await used()).toBe("2026-12-26T10:00:00.000Z");
    clock = new Date("2026-12-26T10:09:59Z");
    await read(t, token, "/api/counts");
    expect(await used()).toBe("2026-12-26T10:00:00.000Z");
    clock = new Date("2026-12-26T10:10:00Z");
    await read(t, token, "/api/counts");
    expect(await used()).toBe("2026-12-26T10:10:00.000Z");
  });

  it("never fails the request when it can't be written", async () => {
    const t = await app();
    const { token } = await makeToken(t);
    await t.db.execute(sql`create function zz_no() returns trigger language plpgsql as $$ begin raise exception 'zz_no_write'; end $$`);
    await t.db.execute(sql`create trigger zz before update on api_tokens for each row execute function zz_no()`);
    const warned: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((...a: unknown[]) => void warned.push(a.join(" ")));
    expect((await read(t, token, "/api/counts")).status).toBe(200);
    expect(warned.join("\n")).toContain("zz_no_write");
    expect(warned.join("\n")).not.toContain(hashOf(token));
    expect((await rows(t))[0]!.lastUsedAt).toBeNull();
  });
});

describe("making and removing tokens", () => {
  it("shows the token once and keeps only its hash", async () => {
    const t = await app();
    const made = await makeToken(t, "  Zz Dashboard  ");
    expect(made.token).toMatch(/^gtr_[A-Za-z0-9_-]{43}$/);
    expect(made).toMatchObject({ name: "Zz Dashboard", hint: made.token.slice(-4), lastUsedAt: null });
    expect(Date.parse(made.createdAt)).not.toBeNaN();
    const [row] = await rows(t);
    expect(row).toMatchObject({ id: made.id, tokenHash: hashOf(made.token), hint: made.hint });
    expect(JSON.stringify(await everything(t))).not.toContain(made.token.slice(4));

    const second = await makeToken(t, "Zz Script");
    expect(second.token).not.toBe(made.token);
    const me = await person(t);
    const text = await (await me("/api/tokens")).text();
    const { tokens } = JSON.parse(text) as { tokens: Record<string, unknown>[] };
    expect(tokens.map((x) => x.name)).toEqual(["Zz Script", "Zz Dashboard"]);
    expect(Object.keys(tokens[0]!).sort()).toEqual(["createdAt", "hint", "id", "lastUsedAt", "name"]);
    expect(text).not.toContain(made.token.slice(4));
    expect(text).not.toContain(hashOf(made.token));
  });

  it("wants a name of 1 to 40 characters that isn't taken, and stops at 20", async () => {
    const t = await app();
    const me = await person(t);
    const post = (name: unknown) => me("/api/tokens", { method: "POST", json: { name } });
    for (const name of ["", "   ", "x".repeat(41), 5, undefined]) expect((await post(name)).status, String(name)).toBe(400);
    expect((await post("x".repeat(40))).status).toBe(200);
    expect((await post("Dashboard")).status).toBe(200);
    const taken = await post(" dashBOARD ");
    expect(taken.status).toBe(409);
    expect((await errorOf(taken)).message).toBe("You already have a token called Dashboard.");
    for (let i = 0; i < 18; i++) expect((await post(`Token ${i}`)).status).toBe(200);
    const over = await post("One too many");
    expect(over.status).toBe(409);
    expect((await errorOf(over)).message).toBe("You already have 20 tokens. Remove one first.");
    expect(await rows(t)).toHaveLength(20);
  });

  it("keeps each account's tokens to itself", async () => {
    const t = await app();
    const mine = await makeToken(t);
    const [admin] = await t.db.select().from(users);
    await t.db.insert(users).values({ username: "zz", usernameKey: "zz", displayName: "Zz", passwordHash: admin!.passwordHash });
    const other = await person(t, "zz");
    expect(((await (await other("/api/tokens")).json()) as { tokens: unknown[] }).tokens).toEqual([]);
    expect((await other(`/api/tokens/${mine.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await read(t, mine.token, "/api/counts")).status).toBe(200);
    // The same name is free for another account.
    expect((await other("/api/tokens", { method: "POST", json: { name: "Dashboard" } })).status).toBe(200);
  });

  it("removes one at once", async () => {
    const t = await app();
    const made = await makeToken(t);
    const me = await person(t);
    const gone = await me(`/api/tokens/${made.id}`, { method: "DELETE" });
    expect([gone.status, await gone.json()]).toEqual([200, { ok: true }]);
    expect(await rows(t)).toEqual([]);
    expect((await me(`/api/tokens/${made.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await me("/api/tokens/abc", { method: "DELETE" })).status).toBe(400);
  });

  it("is for a signed-in person: the API token may not, in either mode", async () => {
    for (const mode of ["password", "none"]) {
      const t = await app({ AUTH_MODE: mode });
      const made = await makeToken(t);
      for (const [method, url] of [["GET", "/api/tokens"], ["POST", "/api/tokens"], ["DELETE", `/api/tokens/${made.id}`]] as const) {
        const res = await t.api(url, { method, ...(method === "POST" ? { json: { name: "Zz" } } : {}) });
        expect(res.status, `${mode} ${method}`).toBe(403);
        expect(await errorOf(res)).toEqual({ code: "forbidden", message: "The API token can't see or change read-only tokens. Use the app in your browser." });
      }
      expect(await rows(t)).toHaveLength(1);
      if (mode === "password") expect((await send(t, "/api/tokens")).status).toBe(401);
    }
  });

  it("is in the activity log by name, with no undo", async () => {
    const t = await app();
    const made = await makeToken(t);
    const me = await person(t);
    await me(`/api/tokens/${made.id}`, { method: "DELETE" });
    const text = await (await me("/api/activity")).text();
    const { items } = JSON.parse(text) as { items: { summary: string; undoable: boolean; source: string }[] };
    expect(items.map((i) => [i.summary, i.undoable, i.source])).toEqual([
      ["Removed the API token Dashboard", false, "ui"],
      ["Made the API token Dashboard", false, "ui"],
    ]);
    expect(text).not.toContain(made.token.slice(4));
    expect(text).not.toContain(hashOf(made.token));
  });
});

describe("the token stays out of the log", () => {
  const listen = () => {
    const logged: string[] = [];
    for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => void logged.push(a.map((x) => (x instanceof Error ? `${x.message} ${x.stack} ${String(x.cause)}` : String(x))).join(" ")));
    return () => logged.join("\n");
  };

  it("when saving a new one fails", async () => {
    const t = await app();
    const me = await person(t);
    await t.db.execute(sql`alter table api_tokens add constraint zz_no_token check (hint = '')`);
    const logged = listen();
    expect((await me("/api/tokens", { method: "POST", json: { name: "Zz" } })).status).toBe(500);
    expect(logged()).toContain("zz_no_token");
    expect(logged()).not.toMatch(/[A-Za-z0-9_-]{43}/);
  });

  it("when looking one up fails", async () => {
    const t = await app();
    const { token } = await makeToken(t);
    await t.db.execute(sql`alter table api_tokens rename to api_tokens_gone`);
    const logged = listen();
    expect((await read(t, token, "/api/counts")).status).toBe(500);
    expect(logged()).toContain("api_tokens");
    expect(logged()).not.toContain(token.slice(4));
    expect(logged()).not.toContain(hashOf(token));
  });
});

describe("tokens and the rest of the data", () => {
  it("are not in a backup or an export", async () => {
    const t = await app();
    await fill(t);
    const { token } = await makeToken(t);
    const me = await person(t);
    for (const url of ["/api/backup", "/api/activity/export.csv", "/api/profile", "/api/settings"]) {
      const text = await (await me(url)).text();
      for (const secret of [token.slice(4), hashOf(token)]) expect(text, url).not.toContain(secret);
    }
    const backup = JSON.stringify(await exportBackup(t.db));
    for (const word of [token.slice(4), hashOf(token), "apiTokens", "api_tokens", "tokenHash"]) expect(backup).not.toContain(word);
    // The ZIP is stored, not compressed, so a search of its bytes finds anything in it.
    const zip = Buffer.from(await new Response(await exportZip(t.db, { today: "2026-12-12", timeZone: "UTC", dataDir: "/nonexistent" })).arrayBuffer());
    expect(zip.includes(Buffer.from("Zz Token Game"))).toBe(true);
    for (const word of [token.slice(4), hashOf(token), "tokenHash"]) expect(zip.includes(Buffer.from(word))).toBe(false);
  });

  it("survive a restore and Start fresh", async () => {
    const t = await app();
    await fill(t);
    const file = JSON.parse(JSON.stringify(await exportBackup(t.db)));
    const { token } = await makeToken(t);
    const before = await rows(t);
    await restoreBackup(t.db, file, "ui");
    expect(await rows(t)).toEqual(before);
    await resetAllData(t.db, "ui");
    expect(await rows(t)).toEqual(before);
    expect((await read(t, token, "/api/counts")).status).toBe(200);

    // A backup brings none with it to another server.
    const other = await app();
    await restoreBackup(other.db, file, "ui");
    expect(await rows(other)).toEqual([]);
    expect((await read(other, token, "/api/counts")).status).toBe(401);
  });

  it("keeps the API_TOKEN's writes as they were", async () => {
    const t = await app();
    await makeToken(t);
    expect((await t.api("/api/games", { method: "POST", json: { title: "Zz Still Writes" } })).status).toBeLessThan(300);
    expect((await read(t, TEST_TOKEN, "/api/settings")).status).toBe(200);
  });
});
