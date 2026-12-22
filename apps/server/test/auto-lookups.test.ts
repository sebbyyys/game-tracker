/** New games get art, details and Linux ratings on their own: the kick chain, its limits and the polling flag. Fake fetch only. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { titleKey } from "@gt/core";
import type { Db } from "../src/db/client.ts";
import { games } from "../src/db/schema.ts";
import { CompatChecker, registerCompat } from "../src/enrich/compat.ts";
import { DetailsFiller, detailsFor, registerDetails } from "../src/enrich/details.ts";
import { Enricher } from "../src/enrich/enricher.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { saveSettings } from "../src/services/index.ts";
import { testApp } from "./app-helpers.ts";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);

interface Web {
  requests: string[];
  /** Status the Steam store answers appdetails with (default 200). */
  storeStatus?: number;
  /** The first request matching this waits for release(). */
  hold?: string;
  release?: () => void;
}

/** A made-up Steam (search, store, images, Deck) and ProtonDB, where "Chain Game" is app 10. */
const fetcher =
  (w: Web): FetchLike =>
  async (url) => {
    w.requests.push(url);
    if (w.hold && url.includes(w.hold)) {
      w.hold = undefined;
      await new Promise<void>((resolve) => (w.release = resolve));
    }
    const u = new URL(url);
    if (u.pathname === "/api/storesearch/") {
      const items = u.searchParams.get("term") === "Chain Game" ? [{ type: "app", id: 10, name: "Chain Game" }] : [];
      return Response.json({ total: items.length, items });
    }
    if (u.pathname === "/api/appdetails") {
      if (w.storeStatus) return new Response("x", { status: w.storeStatus });
      const id = Number(u.searchParams.get("appids"));
      return Response.json({ [id]: { success: true, data: { release_date: { date: "12 Mar, 2021" }, genres: [{ id: "1", description: "Action" }] } } });
    }
    if (u.hostname === "www.protondb.com") return Response.json({ tier: "gold" });
    if (u.pathname.includes("deckapp")) return Response.json({ success: 1, results: { resolved_category: 3 } });
    if (u.pathname.endsWith("header.jpg")) return new Response(JPEG, { headers: { "content-type": "image/jpeg" } });
    return new Response("?", { status: 404 });
  };

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

/** An app with the lookups wired as in main.ts, on short timers. `art: true` also gives it an (unstarted) enricher. */
async function setup(o: { art?: boolean; enabled?: boolean; kickDelayMs?: number; restMs?: number; storeStatus?: number } = {}) {
  const web: Web = { requests: [], storeStatus: o.storeStatus };
  const fetch = fetcher(web);
  const gaps = { "*": 0 };
  let dataDir: string | undefined;
  if (o.art) {
    dataDir = await mkdtemp(path.join(tmpdir(), "gt-auto-"));
    cleanup.push(() => rm(dataDir!, { recursive: true, force: true }));
  }
  const t = await testApp({}, o.art ? { enricher: (db) => new Enricher({ db, dataDir: dataDir!, fetch, gaps, onDone: () => detailsFor(db)?.kick() }) } : {});
  cleanup.push(t.close);
  const timing = { enabled: o.enabled, fetch, gaps, kickDelayMs: o.kickDelayMs ?? 5, restMs: o.restMs };
  const compat = new CompatChecker(t.db, timing);
  const details = new DetailsFiller(t.db, {
    ...timing,
    timeZone: "UTC",
    onSteamGame: () => {
      compat.kick();
      t.enricher?.kick();
    },
  });
  registerCompat(t.db, compat);
  registerDetails(t.db, details);
  cleanup.push(async () => {
    details.stop();
    compat.stop();
    await t.enricher?.stop();
  });
  return { ...t, web, compat, details };
}

const add = async (db: Db, g: Partial<typeof games.$inferInsert> & { title: string }) => (await db.insert(games).values({ titleKey: titleKey(g.title), ...g }).returning())[0]!;
const addMany = (db: Db, n: number) =>
  db.insert(games).values(Array.from({ length: n }, (_, i) => ({ title: `G${i}`, titleKey: titleKey(`G${i}`), steamAppId: 100 + i })));
const get = async (db: Db, id: number) => (await db.select().from(games).where(eq(games.id, id)))[0]!;
const count = async (db: Db, column: "compat_checked_at" | "details_checked_at") =>
  (await db.select({ n: sql<number>`count(*)::int` }).from(games).where(sql`${sql.identifier(column)} is not null`))[0]!.n;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = (f: () => Promise<unknown> | unknown) => vi.waitFor(f, { timeout: 20_000, interval: 20 });
const lookingUp = async (t: Awaited<ReturnType<typeof setup>>, id: number) => ((await (await t.api(`/api/games/${id}`)).json()) as { lookingUp: boolean }).lookingUp;

describe("the kick chain", () => {
  it("a Steam app the art lookup finds late brings details, then Linux ratings", async () => {
    const t = await setup({ art: true });
    const res = await t.api("/api/games", { method: "POST", json: { title: "Chain Game" } });
    const id = ((await res.json()) as { result: { id: number } }).result.id;
    // Details run first and know nothing: there is no Steam app yet.
    await until(async () => expect((await get(t.db, id)).detailsCheckedAt).not.toBeNull());
    expect(await get(t.db, id)).toMatchObject({ steamAppId: null, releaseYear: null, compatCheckedAt: null });
    expect(await lookingUp(t, id)).toBe(true);

    t.enricher!.start();
    await until(async () => expect((await get(t.db, id)).compatCheckedAt).not.toBeNull());
    await until(async () => expect(await lookingUp(t, id)).toBe(false));
    expect(await get(t.db, id)).toMatchObject({ steamAppId: 10, artStatus: "found", releaseDate: "2021-03-12", genre: "Action", protondbTier: "gold", deckStatus: "verified" });
  });

  it("a kick during a compatibility run causes one more run", async () => {
    const t = await setup();
    await add(t.db, { title: "first", steamAppId: 1 });
    t.web.hold = "protondb";
    const running = t.compat.run();
    await until(() => expect(t.web.release).toBeDefined());
    const late = await add(t.db, { title: "late", steamAppId: 2 });
    t.compat.kick();
    t.web.release!();
    expect((await running).checked).toBe(1);
    await until(async () => expect((await get(t.db, late.id)).compatCheckedAt).not.toBeNull());
  });

  it("a kick during a details run causes one more run", async () => {
    const t = await setup();
    await add(t.db, { title: "first", steamAppId: 1 });
    t.web.hold = "appdetails";
    const running = t.details.run();
    await until(() => expect(t.web.release).toBeDefined());
    const late = await add(t.db, { title: "late", steamAppId: 2 });
    t.details.kick();
    t.web.release!();
    expect((await running).checked).toBe(1);
    await until(async () => expect((await get(t.db, late.id)).detailsCheckedAt).not.toBeNull());
  });

  it("with automatic details off, Linux ratings still arrive and the store is not asked", async () => {
    const t = await setup();
    await saveSettings(t.db, { details: { autoFill: false } }, "ui");
    const g = await add(t.db, { title: "quiet", steamAppId: 7 });
    t.details.kick();
    await until(async () => expect((await get(t.db, g.id)).compatCheckedAt).not.toBeNull());
    expect((await get(t.db, g.id)).detailsCheckedAt).toBeNull();
    expect(t.web.requests.filter((u) => u.includes("appdetails"))).toEqual([]);
  });

  it("with ENRICH off, kicks do nothing", async () => {
    const t = await setup({ enabled: false });
    const g = await add(t.db, { title: "offline", steamAppId: 8 });
    t.details.kick();
    t.compat.kick();
    await wait(60);
    expect(t.web.requests).toEqual([]);
    expect(await lookingUp(t, g.id)).toBe(false);
  });
});

describe("limits", () => {
  it.each(["compat", "details"] as const)("a bulk import stays within 40 games before a rest, however often %s is kicked", async (which) => {
    const t = await setup({ restMs: 60_000 });
    await addMany(t.db, 45);
    const column = which === "compat" ? "compat_checked_at" : "details_checked_at";
    if (which === "details") t.compat.stop(); // only the lookup under test
    await t[which].run();
    for (let i = 0; i < 5; i++) t[which].kick();
    await wait(80);
    await t[which].run();
    expect(await count(t.db, column)).toBe(40);
  });

  it("a game added behind a big import is looked up before the rest of it", async () => {
    const t = await setup({ restMs: 60_000 });
    await addMany(t.db, 45);
    const mine = await add(t.db, { title: "Chain Game", steamAppId: 10 });
    expect((await t.details.due(1))[0]).toBe(mine.id);
    expect((await t.compat.due(1))[0]).toBe(mine.id);
  });

  it("the rest of a bulk import follows after the rest", async () => {
    const t = await setup({ restMs: 100 });
    await addMany(t.db, 45);
    expect((await t.compat.run()).checked).toBe(40);
    await until(async () => expect(await count(t.db, "compat_checked_at")).toBe(45));
  });

  it("a busy source is retried after a wait, which kicks do not shorten", async () => {
    const t = await setup({ restMs: 400, storeStatus: 503 });
    await add(t.db, { title: "busy", steamAppId: 9 });
    expect((await t.details.run()).stoppedBecause).toMatch(/busy/);
    const store = () => t.web.requests.filter((u) => u.includes("appdetails")).length;
    expect(store()).toBe(1);
    for (let i = 0; i < 5; i++) t.details.kick();
    await wait(100);
    expect(store()).toBe(1);
    await until(() => expect(store()).toBe(2));
  });
});

describe("lookingUp (what the web polls on)", () => {
  it("is true only for a new game with something still on its way", async () => {
    const t = await setup({ kickDelayMs: 3_600_000 });
    const g = await add(t.db, { title: "new" });
    expect(await lookingUp(t, g.id)).toBe(true); // details not checked yet
    await t.db.update(games).set({ createdAt: new Date(Date.now() - 3 * 60_000) }).where(eq(games.id, g.id));
    expect(await lookingUp(t, g.id)).toBe(false);

    const done = await add(t.db, { title: "done", detailsCheckedAt: new Date() });
    expect(await lookingUp(t, done.id)).toBe(false);
    const linux = await add(t.db, { title: "linux", steamAppId: 5, detailsCheckedAt: new Date() });
    expect(await lookingUp(t, linux.id)).toBe(true); // Steam app, ratings not checked
    await t.db.update(games).set({ compatCheckedAt: new Date() }).where(eq(games.id, linux.id));
    expect(await lookingUp(t, linux.id)).toBe(false);

    await saveSettings(t.db, { details: { autoFill: false } }, "ui");
    const off = await add(t.db, { title: "details off" });
    expect(await lookingUp(t, off.id)).toBe(false);
  });
});
