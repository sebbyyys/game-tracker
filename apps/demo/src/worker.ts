import "./polyfill.ts";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import { todayIn } from "@gt/core";
import { createApp } from "../../server/src/app.ts";
import type { Db } from "../../server/src/db/client.ts";
import * as schema from "../../server/src/db/schema.ts";
import { ensureUsers } from "../../server/src/auth/users.ts";
import { loadEnv } from "../../server/src/env.ts";
import { knownGames, mountLookups, type SeedFile } from "./lookup.ts";
import { runMigrations } from "./migrate.ts";
import { demoNews } from "./news.ts";
import { NOT_IN_DEMO, type FromWorker, type Restart, type ToWorker } from "./protocol.ts";
import { DEMO_SEED_VERSION, seedAsOf, seedDemoIfEmpty } from "./seed.ts";

/**
 * The real Game Tracker server, in a worker: Hono routes over PGlite (Postgres compiled to WebAssembly), stored in
 * this browser's IndexedDB. Nothing is sent anywhere; the page reaches it through the fetch bridge (bridge.ts).
 */
const DB_NAME = "game-tracker-demo";
const LOCK = "game-tracker-demo-db";

/** The few browser globals a worker uses (this file is type-checked without the DOM library, as the server code is). */
interface IdbRequest { onsuccess: (() => void) | null; onerror: (() => void) | null; onblocked: (() => void) | null }
const g = globalThis as unknown as {
  postMessage(m: unknown, transfer?: ArrayBuffer[]): void;
  onmessage: ((ev: { data: ToWorker }) => void | Promise<void>) | null;
  indexedDB: { databases?: () => Promise<{ name?: string }[]>; deleteDatabase: (name: string) => IdbRequest };
  navigator?: { locks?: { request: (name: string, opts: { signal: AbortSignal }, cb: () => Promise<never>) => Promise<unknown> } };
};
const send = (m: FromWorker, transfer: ArrayBuffer[] = []) => g.postMessage(m, transfer);

/** Things that need the real server (other sites, files on a disk, a Postgres admin). They answer with a plain note. */
const NOT_AVAILABLE: [method: RegExp, path: RegExp][] = [
  [/^(GET|POST)$/, /^\/api\/import\/steam(\/|$)/],
  [/^POST$/, /^\/api\/steam\/sync$/],
  [/^POST$/, /^\/api\/games\/\d+\/achievements\/sync$/],
  [/^POST$/, /^\/api\/games\/\d+\/steam-sync$/],
  [/^POST$/, /^\/api\/wishlist\/prices\/refresh$/],
  [/^POST$/, /^\/api\/games\/\d+\/price\/refresh$/],
  [/^GET$/, /^\/api\/igdb\/cover\//],
  // Search (the Add window's and the wishlist's) and Steam links are answered from the bundled list (lookup.ts).
  [/^(GET|POST)$/, /^\/api\/gameinfo\/(?!search$|from-link$)/],
  [/^(POST|PUT|PATCH|DELETE)$/, /^\/api\/enrich(\/|$)/],
  [/^(POST|PUT|PATCH|DELETE)$/, /^\/api\/games\/\d+\/art\/.+$/],
  [/^POST$/, /^\/api\/notifications\/test$/],
  [/^GET$/, /^\/api\/import\/template(\.xlsx|\/)/],
  // Downloading a backup works (GET /api/backup); copies kept on a disk, their checks and restoring do not.
  [/^.*$/, /^\/api\/(backup\/|(backups|restore)(\/|$))/],
  [/^POST$/, /^\/api\/import\/sheet$/],
  [/^POST$/, /^\/api\/data\/reset$/],
  // The demo has no sign-in and no disk: the profile can change the names, but not the password or the picture.
  [/^(POST|DELETE)$/, /^\/api\/profile\/(avatar|password|sessions\/.*)$/],
  // A list can use a game's art; a picture of your own needs a disk.
  [/^POST$/, /^\/api\/lists\/\d+\/cover$/],
  // A calendar app can't reach a browser, so there's no link to subscribe to; the one-off file downloads as usual.
  [/^.*$/, /^\/api\/calendar\/(link$|feed\/)/],
  // Nor could a dashboard, so there are no read-only tokens.
  [/^.*$/, /^\/api\/tokens(\/|$)/],
  // Uploaded platform icons need a disk; the built-in icons work as usual.
  [/^(PUT|DELETE)$/, /^\/api\/platforms\/icon$/],
  [/^GET$/, /^\/api\/docs/],
];

function notAvailable(): Response {
  return Response.json({ error: { code: "demo", message: NOT_IN_DEMO } }, { status: 503 });
}

async function openDatabase(): Promise<{ client: PGlite; persistent: boolean }> {
  // Two tabs on one IndexedDB database would corrupt it: the second tab gets a throwaway in-memory copy instead.
  let own = true;
  const locks = g.navigator?.locks;
  if (locks) {
    own = await new Promise<boolean>((resolve) => {
      locks
        .request(LOCK, { signal: AbortSignal.timeout(2500) }, () => {
          resolve(true);
          return new Promise<never>(() => {}); // held until this worker is gone
        })
        .catch(() => resolve(false));
    });
  }
  if (own) {
    try {
      const client = new PGlite(`idb://${DB_NAME}`);
      await client.waitReady;
      return { client, persistent: true };
    } catch {
      /* storage blocked (private window): fall through to memory */
    }
  }
  const client = new PGlite();
  await client.waitReady;
  return { client, persistent: false };
}

const CREATE_DEMO_META = `create table if not exists demo_meta (key text primary key, value text not null)`;

async function setDemoMeta(client: PGlite, key: "seed_version" | "seed_day", value: string) {
  await client.query(`insert into demo_meta (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value`, [key, value]);
}

/** A demo seeded this many days ago starts over, so that its current week is never empty. */
const STALE_DAYS = 7;

/**
 * Seeds an empty database, and starts over (drops every table, migrates and seeds again) when the stored data came
 * from another seed version, or was seeded STALE_DAYS or more ago. A database with no stored version or day is from
 * before they existed, so it counts as outdated. Both are stored with each fresh seed, so this cannot loop.
 */
async function ensureSeed(client: PGlite, db: Db, tz: string): Promise<Restart> {
  await client.exec(CREATE_DEMO_META);
  const seeded = (await client.query(`select 1 from meta where key = 'demo_seeded'`)).rows.length > 0;
  const rows = (await client.query<{ key: string; value: string }>(`select key, value from demo_meta`)).rows;
  const stored = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const today = todayIn(tz);
  const age = (Date.parse(today) - Date.parse(stored.seed_day ?? "")) / 86_400_000; // NaN without a stored day
  const restart: Restart = !seeded ? null : stored.seed_version !== DEMO_SEED_VERSION ? "version" : age < STALE_DAYS ? null : "age";
  if (restart) {
    await client.exec(`drop schema public cascade; create schema public;`);
    await client.exec(CREATE_DEMO_META);
    await runMigrations(client);
  }
  if (await seedDemoIfEmpty(db, tz)) {
    await setDemoMeta(client, "seed_version", DEMO_SEED_VERSION);
    await setDemoMeta(client, "seed_day", today);
  }
  return restart;
}

async function start() {
  const { client, persistent } = await openDatabase();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/London";
  const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none", ENRICH: "off", TZ: tz, DATA_DIR: "/data" } as unknown as NodeJS.ProcessEnv);
  const db = drizzle(client, { schema }) as unknown as Db;
  await runMigrations(client);
  const restarted = await ensureSeed(client, db, tz);
  // The profile shows a made-up demo person (their own edits are kept).
  await ensureUsers(db, env);
  await client.query(`update users set display_name = 'Demo player', username = 'demo', username_key = 'demo', avatar_path = 'demo' where id = (select min(id) from users) and display_name = 'Player' and username = 'admin'`);

  const api = createApp({
    db,
    env,
    ping: async () => void (await client.query("select 1")),
    today: () => todayIn(tz),
    version: "demo",
  });
  const app = new Hono();
  app.use("*", async (c, next) => {
    const path = new URL(c.req.url).pathname;
    if (NOT_AVAILABLE.some(([m, p]) => m.test(c.req.method) && p.test(path))) return notAvailable();
    await next();
    // The profile picture is a bundled file. An <img> doesn't pass through the fetch bridge, so answers name it directly.
    if (!c.res.headers.get("content-type")?.includes("json")) return;
    const text = await c.res.clone().text();
    if (text.includes("/api/profile/avatar?")) c.res = new Response(text.replace(/"\/api\/profile\/avatar\?v=\d+"/g, '"art/avatar.svg"'), c.res);
  });
  // Used by the e2e test to pretend this browser holds an older seed (nothing else calls these two).
  app.put("/api/demo/seed-version", async (c) => {
    await setDemoMeta(client, "seed_version", String((await c.req.json<{ version: string }>()).version));
    return c.json({ ok: true });
  });
  app.put("/api/demo/seed-day", async (c) => {
    const { day } = await c.req.json<{ day: string | null }>(); // null: as in a demo from before the day was stored
    if (day === null) await client.query(`delete from demo_meta where key = 'seed_day'`);
    else await setDemoMeta(client, "seed_day", day);
    return c.json({ ok: true });
  });
  // Game search, and details for a listed game however it was added.
  const day = (await client.query<{ value: string }>(`select value from demo_meta where key = 'seed_day'`)).rows[0]?.value ?? todayIn(tz);
  mountLookups(app, db, knownGames((await seedAsOf(day)) as SeedFile));
  // Made-up Steam news for a couple of games; this answers before the server's own route (which is off here).
  app.get("/api/games/:id/news", async (c) => c.json({ items: await demoNews(db, Number(c.req.param("id")), todayIn(tz)) }));
  app.route("/", api as unknown as Hono);
  return { app, client, persistent, restarted };
}

const booting = start().then(
  (s) => {
    send({ type: "ready", persistent: s.persistent, restarted: s.restarted });
    return s;
  },
  (e: unknown) => {
    const cause = (e as { cause?: unknown })?.cause;
    const message = cause instanceof Error ? cause.message : e instanceof Error ? e.message : String(e);
    console.error("[demo] start failed:", message, e);
    send({ type: "failed", message });
    return null;
  },
);

/** Deletes this demo's IndexedDB database (PGlite names it after the data dir). */
async function deleteStorage() {
  const names = ((await g.indexedDB.databases?.().catch(() => [])) ?? []).map((d) => d.name ?? "").filter((n) => n.includes(DB_NAME));
  for (const name of names.length ? names : [`/pglite/${DB_NAME}`]) {
    await new Promise<void>((resolve) => {
      const r = g.indexedDB.deleteDatabase(name);
      r.onsuccess = r.onerror = r.onblocked = () => resolve();
    });
  }
}

/** Requests being answered. Reset waits for them, so the database is never closed under a running query. */
const running = new Set<Promise<unknown>>();
let resetting = false;

g.onmessage = async (ev) => {
  const msg = ev.data;
  if (msg.type === "reset") {
    resetting = true;
    const s = await booting;
    await Promise.allSettled(running);
    await s?.client.close().catch(() => {});
    await deleteStorage();
    send({ type: "reset-done" });
    return;
  }
  const s = await booting;
  if (resetting) return; // the page reloads as soon as the reset is done
  if (!s) {
    const body = new TextEncoder().encode(JSON.stringify({ error: { code: "demo", message: "The demo couldn't start in this browser." } })).buffer as ArrayBuffer;
    send({ type: "response", id: msg.id, status: 503, statusText: "Unavailable", headers: [["content-type", "application/json"]], body }, [body]);
    return;
  }
  const hasBody = msg.method !== "GET" && msg.method !== "HEAD" && msg.body !== null;
  const answer = Promise.resolve(s.app.fetch(new Request(`http://demo.local${msg.path}`, { method: msg.method, headers: msg.headers, body: hasBody ? msg.body : undefined }))).then(async (res) => ({ res, body: res.status === 204 || res.status === 304 ? null : await res.arrayBuffer() }));
  running.add(answer);
  const { res, body } = await answer.finally(() => running.delete(answer));
  send({ type: "response", id: msg.id, status: res.status, statusText: res.statusText, headers: [...(res.headers as unknown as Iterable<[string, string]>)], body }, body ? [body] : []);
};
