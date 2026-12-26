import { unzipSync } from "node:zlib";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetLimiter } from "../src/auth/limiter.ts";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import { exportZip } from "../src/backup/export.ts";
import { completions, games, playthroughs, users } from "../src/db/schema.ts";
import { TEST_PASSWORD, TEST_TOKEN, testApp } from "./app-helpers.ts";

// "today" is 2026-12-12 in testApp.
type App = Awaited<ReturnType<typeof testApp>>;
const apps: App[] = [];
beforeEach(() => resetLimiter());
afterEach(async () => {
  vi.restoreAllMocks();
  for (const a of apps.splice(0)) await a.close();
});

async function app(env: Parameters<typeof testApp>[0] = {}) {
  const t = await testApp(env);
  apps.push(t);
  return t;
}

/** Only the server's lookups set exact release dates, so tests put games straight into the table. */
async function addGame(t: App, title: string, releaseDate: string | null, patch: Partial<typeof games.$inferInsert> = {}) {
  const [row] = await t.db
    .insert(games)
    .values({ title, titleKey: title.toLowerCase(), releaseDate, releaseYear: releaseDate ? Number(releaseDate.slice(0, 4)) : null, owned: true, status: "backlog", ...patch })
    .returning();
  return row!;
}

/** A signed-in browser: its cookie and the header the web app sends. */
async function signIn(t: App) {
  const res = await t.app.request(`${t.env.BASE_PATH}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "admin", password: TEST_PASSWORD }),
  });
  expect(res.status).toBe(200);
  const cookie = /gt_session=[^;]+/.exec(res.headers.get("set-cookie")!)![0];
  return (path: string, init: RequestInit = {}) => t.app.request(`${t.env.BASE_PATH}${path}`, { ...init, headers: { cookie, "x-gt-client": "test", ...(init.headers as Record<string, string>) } });
}

async function makeKey(t: App) {
  const browser = await signIn(t);
  const res = await browser("/api/calendar/link", { method: "POST" });
  expect(res.status).toBe(200);
  const { key } = (await res.json()) as { key: string };
  return { browser, key };
}

/** As a calendar app asks: no cookie, no token, no special headers. */
const feed = (t: App, key: string, init: RequestInit = {}, query = "") => t.app.request(`${t.env.BASE_PATH}/api/calendar/feed/${key}.ics${query}`, init);
const summaries = (ics: string) => [...ics.replaceAll("\r\n ", "").matchAll(/^SUMMARY:(.*) is out\r$/gm)].map((m) => m[1]);
const wrongKey = (n: number) => `${"x".repeat(40)}${String(n).padStart(3, "0")}`;

describe("the calendar link", () => {
  it("makes a 43 character key, reads it back, replaces it and turns it off", async () => {
    const t = await app();
    const browser = await signIn(t);
    const link = async (method = "GET") => {
      const res = await browser("/api/calendar/link", { method });
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      return (await res.json()) as { key: string | null; appUrl: string | null };
    };
    expect(await link()).toEqual({ key: null, appUrl: null });
    const first = (await link("POST")).key!;
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await link()).key).toBe(first);
    expect((await feed(t, first)).status).toBe(200);

    const second = (await link("POST")).key!;
    expect(second).not.toBe(first);
    expect((await feed(t, first)).status).toBe(404);
    expect((await feed(t, second)).status).toBe(200);

    expect((await link("DELETE")).key).toBeNull();
    expect((await feed(t, second)).status).toBe(404);
    expect((await link()).key).toBeNull();
    // Turning off what is already off changes and logs nothing.
    await link("DELETE");
    const log = (await (await browser("/api/activity")).json()) as { items: { summary: string; undoable: boolean }[] };
    expect(log.items.map((i) => i.summary)).toEqual(["Turned off the calendar link", "Made a new calendar link", "Made a calendar link"]);
    expect(log.items.every((i) => !i.undoable)).toBe(true);
  });

  it("returns APP_URL when it is set", async () => {
    const t = await app({ APP_URL: "https://games.example.com" });
    const browser = await signIn(t);
    expect(await (await browser("/api/calendar/link")).json()).toEqual({ key: null, appUrl: "https://games.example.com" });
  });

  it("is not for the API token, which may still download the file", async () => {
    const t = await app();
    const { key } = await makeKey(t);
    for (const method of ["GET", "POST", "DELETE"]) {
      const res = await t.api("/api/calendar/link", { method });
      expect(res.status, method).toBe(403);
      const text = await res.text();
      expect(JSON.parse(text).error.code).toBe("forbidden");
      expect(text).not.toContain(key);
    }
    expect((await feed(t, key)).status).toBe(200);
    expect((await t.api("/api/calendar/releases.ics")).status).toBe(200);
  });

  it("needs sign-in to make, read or clear, and a write needs the app's header", async () => {
    const t = await app();
    for (const method of ["GET", "POST", "DELETE"]) expect((await t.app.request("/api/calendar/link", { method })).status, method).toBe(401);
    expect((await t.app.request("/api/calendar/releases.ics")).status).toBe(401);
    const res = await t.app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: TEST_PASSWORD }) });
    const cookie = /gt_session=[^;]+/.exec(res.headers.get("set-cookie")!)![0];
    expect((await t.app.request("/api/calendar/link", { method: "POST", headers: { cookie } })).status).toBe(403);
    expect((await t.db.select().from(users))[0]!.calendarKey).toBeNull();
  });

  it("works with AUTH_MODE=none, where the key is still checked and the token still can't see it", async () => {
    const t = await app({ AUTH_MODE: "none" });
    expect((await t.app.request("/api/calendar/link", { method: "POST" })).status).toBe(403); // no x-gt-client
    const res = await t.app.request("/api/calendar/link", { method: "POST", headers: { "x-gt-client": "test" } });
    const { key } = (await res.json()) as { key: string };
    expect((await feed(t, key)).status).toBe(200);
    expect((await feed(t, wrongKey(1))).status).toBe(404);
    for (const method of ["GET", "POST", "DELETE"]) expect((await t.api("/api/calendar/link", { method })).status, method).toBe(403);
  });
});

describe("the feed", () => {
  it("lists tracked games with an exact date from 60 days ago on, and nothing else about them", async () => {
    const t = await app();
    await addGame(t, "Zz Wished", "2027-01-05", { owned: false, notes: "zz private note" });
    await addGame(t, "Zz Owned", "2026-12-20");
    await addGame(t, "Zz Playing", "2026-12-01", { status: "playing" });
    await addGame(t, "Zz Sixty days ago", "2026-10-13");
    await addGame(t, "Zz Sixty one days ago", "2026-10-12");
    await addGame(t, "Zz Completed", "2027-02-01", { status: "completed" });
    await addGame(t, "Zz Deleted", "2027-02-02", { deletedAt: new Date() });
    await addGame(t, "Zz Year only", null, { releaseYear: 2027 });
    await addGame(t, "Zz No date", null);
    const { key } = await makeKey(t);

    const body = await (await feed(t, key)).text();
    expect(summaries(body)).toEqual(["Zz Sixty days ago", "Zz Playing", "Zz Owned", "Zz Wished"]);
    expect(body).toContain("DTSTART;VALUE=DATE:20270105\r\nDTEND;VALUE=DATE:20270106");
    expect([...body.matchAll(/^DESCRIPTION:(.*)\r$/gm)].map((m) => m[1])).toEqual(["In your backlog", "Now playing", "In your backlog", "On your wishlist"]);
    expect(body).not.toContain("private note");

    expect(summaries(await (await feed(t, key, {}, "?only=wishlist")).text())).toEqual(["Zz Wished"]);
    expect((await feed(t, key, {}, "?only=everything")).status).toBe(400);
    expect(summaries(await (await t.api("/api/calendar/releases.ics?only=wishlist")).text())).toEqual(["Zz Wished"]);
    expect((await t.api("/api/calendar/releases.ics?only=nope")).status).toBe(400);
  });

  it("leaves out what a game cost and who you play it with", async () => {
    const t = await app();
    const game = await addGame(t, "Zz Private", "2027-01-05", { status: "playing", paidMinor: 4321, paidCurrency: "GBP" });
    await t.db.insert(playthroughs).values({ gameId: game.id, active: true, playedWith: ["Robin"] });
    await t.db.insert(completions).values({ gameId: game.id, completedOn: "2026-11-01", playedWith: ["Alex"] });
    const { key } = await makeKey(t);

    const files = [await (await feed(t, key)).text(), await (await t.api("/api/calendar/releases.ics")).text()];
    for (const body of files) {
      expect(summaries(body)).toEqual(["Zz Private"]);
      for (const secret of ["4321", "43.21", "GBP", "£", "Robin", "Alex"]) expect(body).not.toContain(secret);
    }
  });

  it("sends calendar headers, and the file is an attachment", async () => {
    const t = await app();
    const { key } = await makeKey(t);
    const res = await feed(t, key);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("private, no-cache");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(res.headers.get("set-cookie")).toBeNull();
    const file = await t.api("/api/calendar/releases.ics");
    expect(file.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    expect(file.headers.get("content-disposition")).toBe('attachment; filename="game-releases.ics"');
    expect(file.headers.get("cache-control")).toBe("no-store");
    expect(await file.text()).toBe(await res.text());
  });

  it("answers HEAD, ignores cookies and tokens, and doesn't touch a session", async () => {
    const t = await app();
    const { key } = await makeKey(t);
    const head = await feed(t, key, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect((await feed(t, key, { headers: { authorization: "Bearer wrong", cookie: "gt_session=nonsense" } })).status).toBe(200);
    expect((await feed(t, wrongKey(1), { headers: { authorization: `Bearer ${TEST_TOKEN}` } })).status).toBe(404);
  });

  it("answers 304 to the ETag it sent, until something in it changes", async () => {
    const t = await app();
    const g = await addGame(t, "Zz Owned", "2026-12-20");
    for (let i = 0; i < 20; i++) await addGame(t, `Zz Long enough to be compressed ${i}`, "2027-03-01");
    const { key } = await makeKey(t);
    const first = await feed(t, key);
    const etag = first.headers.get("etag")!;
    expect(etag).toMatch(/^"[A-Za-z0-9_-]{43}"$/);
    expect((await feed(t, key)).headers.get("etag")).toBe(etag);
    const again = await feed(t, key, { headers: { "if-none-match": etag } });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
    expect(again.headers.get("etag")).toBe(etag);
    // Compression hands the same tag back as a weak one, which still counts.
    const small = await feed(t, key, { headers: { "accept-encoding": "gzip" } });
    expect(small.headers.get("content-encoding")).toBe("gzip");
    expect(small.headers.get("etag")).toBe(`W/${etag}`);
    expect(unzipSync(Buffer.from(await small.arrayBuffer())).toString()).toContain("BEGIN:VCALENDAR");
    expect((await feed(t, key, { headers: { "if-none-match": `"other", W/${etag}`, "accept-encoding": "gzip" } })).status).toBe(304);

    await t.db.update(games).set({ title: "Zz Renamed" }).where(eq(games.id, g.id));
    const changed = await feed(t, key, { headers: { "if-none-match": etag } });
    expect(changed.status).toBe(200);
    expect(changed.headers.get("etag")).not.toBe(etag);
  });

  it("works under BASE_PATH", async () => {
    const t = await app({ BASE_PATH: "/games" });
    await addGame(t, "Zz Owned", "2026-12-20");
    const { key } = await makeKey(t);
    expect(summaries(await (await feed(t, key)).text())).toEqual(["Zz Owned"]);
    expect((await t.app.request(`/games/api/calendar/feed/${key}.ics/x`)).status).toBe(401);
  });

  it("is open only for reading that exact address", async () => {
    const t = await app();
    const { browser, key } = await makeKey(t);
    const path = `/api/calendar/feed/${key}.ics`;
    for (const [method, url] of [
      ["POST", path],
      ["PUT", path],
      ["DELETE", path],
      ["GET", `${path}/`],
      ["GET", `${path}/more`],
      ["GET", `/api/calendar/feed/${key}`],
      ["GET", `/api/calendar/feed/${key}.txt`],
      ["GET", `/api/calendar/feed/${key.slice(1)}.ics`],
      ["GET", `/api/calendar/feed/${key}x.ics`],
      ["GET", `/api/calendar/feed/x/${key}.ics`],
      ["GET", "/api/calendar/feed/"],
      ["GET", `/api/calendar?from=2026-01-01&to=2026-01-02&x=${path}`],
    ] as const) {
      const res = await t.app.request(url, { method });
      expect(res.status, `${method} ${url}`).toBe(401);
      expect(await res.text()).not.toContain(key);
    }
    // Signed in, the same misses are ordinary "no such route" answers that leave the key out.
    for (const url of [`${path}/more`, `/api/calendar/feed/${key}`, `/api/calendar/feed/x/${key}.ics`]) {
      const res = await browser(url);
      expect(res.status, url).toBe(404);
      const text = await res.text();
      expect(text).toContain("/api/calendar/feed/…");
      expect(text).not.toContain(key.slice(0, 12));
    }
    expect((await browser(path, { method: "POST" })).status).toBe(404);
    // A query string doesn't get in the way.
    expect((await feed(t, key, {}, "?x=1")).status).toBe(200);
  });

  it("answers a wrong key with the usual not-found, without repeating it", async () => {
    const t = await app();
    const { key } = await makeKey(t);
    const wrong = key.startsWith("A") ? `B${key.slice(1)}` : `A${key.slice(1)}`;
    const res = await feed(t, wrong);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "not_found", message: "There's no API route for GET /api/calendar/feed/…." } });
    expect(res.headers.get("etag")).toBeNull();
  });

  it("limits wrong keys per client, never the right one, apart from the sign-in limit", async () => {
    const t = await app({ TRUST_PROXY: "true" });
    const { key } = await makeKey(t);
    const from = (ip: string) => ({ headers: { "x-forwarded-for": ip } });
    for (let i = 0; i < 10; i++) expect((await feed(t, wrongKey(i), from("10.0.0.1"))).status).toBe(404);
    const blocked = await feed(t, wrongKey(10), from("10.0.0.1"));
    expect(blocked.status).toBe(429);
    expect((await blocked.json()) as object).toMatchObject({ error: { code: "rate_limited" } });
    expect((await feed(t, key, from("10.0.0.1"))).status).toBe(200);
    expect((await feed(t, wrongKey(11), from("10.0.0.2"))).status).toBe(404);
    const login = await t.app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.1" }, body: JSON.stringify({ username: "admin", password: TEST_PASSWORD }) });
    expect(login.status).toBe(200);
  });
});

describe("the key stays out of everything else", () => {
  it("is not in the profile, the activity log, a backup, the export or the API document", async () => {
    const t = await app();
    await addGame(t, "Zz Owned", "2026-12-20");
    const { browser, key } = await makeKey(t);
    for (const url of ["/api/profile", "/api/auth/status", "/api/activity", "/api/activity/export.csv", "/api/backup", "/api/openapi.json", "/api/settings"]) {
      const res = await browser(url);
      expect(res.status, url).toBe(200);
      const text = await res.text();
      expect(text, url).not.toContain(key);
    }
    const backup = JSON.stringify(await exportBackup(t.db));
    expect(backup).not.toContain(key);
    expect(backup).not.toContain("calendarKey");
    // The ZIP is stored, not compressed, so a search of its bytes finds anything in it.
    const zip = Buffer.from(await new Response(await exportZip(t.db, { today: "2026-12-12", timeZone: "UTC", dataDir: "/nonexistent" })).arrayBuffer());
    expect(zip.includes(Buffer.from("Zz Owned"))).toBe(true);
    expect(zip.includes(Buffer.from(key))).toBe(false);
  });

  it("documents the feed as open and the link as closed to the token", async () => {
    const t = await app();
    const doc = JSON.parse(await (await t.app.request("/api/openapi.json")).text());
    expect(doc.paths["/api/calendar/feed/{key}.ics"].get.security).toEqual([]);
    expect(Object.keys(doc.paths["/api/calendar/link"]).sort()).toEqual(["delete", "get", "post"]);
    expect(doc.paths["/api/calendar/releases.ics"].get.responses["200"].content).toHaveProperty(["text/calendar"]);
  });

  it("is not logged, even when the feed fails", async () => {
    const t = await app();
    const { key } = await makeKey(t);
    const logged: unknown[] = [];
    for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => void logged.push(a.map((x) => (x instanceof Error ? `${x.message} ${x.stack} ${JSON.stringify(x)}` : String(x)))));
    await feed(t, key);
    await feed(t, wrongKey(1));
    await t.db.execute(sql`alter table games rename to games_gone`);
    expect((await feed(t, key)).status).toBe(500);
    const all = JSON.stringify(logged);
    expect(all).toContain("/api/calendar/feed/…");
    expect(all).not.toContain(key);
  });

  it("is not logged when saving a new one fails", async () => {
    const t = await app();
    const browser = await signIn(t);
    await t.db.execute(sql`alter table users add constraint zz_no_key check (calendar_key is null)`);
    const logged: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void logged.push(a.map((x) => (x instanceof Error ? `${x.message} ${x.stack} ${String(x.cause)}` : String(x))).join(" ")));
    expect((await browser("/api/calendar/link", { method: "POST" })).status).toBe(500);
    expect(logged.join("\n")).toContain("zz_no_key");
    expect(logged.join("\n")).not.toMatch(/[A-Za-z0-9_-]{43}/);
  });

  it("stays as it is when a backup is restored, and a restore without one leaves no link", async () => {
    const t = await app();
    await addGame(t, "Zz Owned", "2026-12-20");
    const file = JSON.parse(JSON.stringify(await exportBackup(t.db)));
    const { key } = await makeKey(t);
    await restoreBackup(t.db, file, "ui");
    expect((await t.db.select().from(users))[0]!.calendarKey).toBe(key);
    expect((await feed(t, key)).status).toBe(200);

    const other = await app();
    await restoreBackup(other.db, file, "ui");
    expect((await other.db.select().from(users)).every((u) => u.calendarKey === null)).toBe(true);
  });
});
