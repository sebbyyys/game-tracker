import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import type { DbHandle } from "../src/db/client.ts";
import { notifications, games } from "../src/db/schema.ts";
import { loadEnv } from "../src/env.ts";
import { Notifier, notifierConfigFromEnv, type FetchLike } from "../src/notify/notifier.ts";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import { testDb } from "./helpers.ts";

const TOKEN = "test-token-0123456789abcdef";
const NTFY = "https://ntfy.example/secret-topic";
const NTFY_TOKEN = "tk_supersecrettoken";
const DISCORD = "https://discord.com/api/webhooks/123/secret-hook";
const handles: DbHandle[] = [];
afterEach(async () => {
  for (const h of handles.splice(0)) await h.close();
});

interface Call {
  url: string;
  headers: Headers;
  body: string;
}

async function setup(cfg: { ntfy?: boolean; discord?: boolean; appUrl?: string; respond?: (c: Call, n: number) => Response | Promise<Response> } = {}) {
  const handle = await testDb();
  handles.push(handle);
  const calls: Call[] = [];
  const logs: string[] = [];
  const fetch: FetchLike = async (url, init) => {
    const c = { url, headers: new Headers(init?.headers), body: String(init?.body) };
    calls.push(c);
    return cfg.respond ? cfg.respond(c, calls.filter((x) => x.url === url).length) : new Response("ok");
  };
  const notifier = new Notifier({
    db: handle.db,
    ntfyUrl: cfg.ntfy ? NTFY : null,
    ntfyToken: cfg.ntfy ? NTFY_TOKEN : null,
    discordUrl: cfg.discord ? DISCORD : null,
    appUrl: cfg.appUrl,
    fetch,
    retryDelayMs: 1,
    log: (m) => logs.push(m),
  });
  const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none" } as NodeJS.ProcessEnv);
  const app = createApp({ db: handle.db, env, ping: handle.ping, today: () => "2026-12-12", version: "t", notifier });
  const api = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${TOKEN}`);
    headers.set("x-gt-client", "1");
    return app.request(path, { ...init, headers }) as Promise<Omit<Response, "json"> & { json(): Promise<any> }>; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  return { api, db: handle.db, notifier, calls, logs };
}

describe("notifier", () => {
  it("with no channels, stores in the inbox and sends nothing", async () => {
    const t = await setup();
    const r = await t.notifier.notify({ kind: "test", title: "Hi", body: "There" });
    expect(r.sent).toEqual([]);
    expect(t.calls).toHaveLength(0);
    expect(await t.db.select().from(notifications)).toMatchObject([{ title: "Hi", body: "There", channels: [], readAt: null }]);
  });

  it("sends to ntfy with title, tags, click and token, and to Discord as an embed", async () => {
    const t = await setup({ ntfy: true, discord: true, appUrl: "https://games.example.com/" });
    const r = await t.notifier.notify({ kind: "price_drop", title: "Pokémon — Sale is £5.00", body: "Below your £10.00 target at GOG.", url: "/wishlist" });
    expect(r.sent).toEqual(["ntfy", "discord"]);
    const ntfy = t.calls.find((c) => c.url === NTFY)!;
    expect(ntfy.body).toBe("Below your £10.00 target at GOG.");
    expect(ntfy.headers.get("authorization")).toBe(`Bearer ${NTFY_TOKEN}`);
    expect(ntfy.headers.get("click")).toBe("https://games.example.com/wishlist");
    expect(ntfy.headers.get("tags")).toBe("label");
    expect(ntfy.headers.get("user-agent")).toBe("GameTracker/1.0 (self-hosted game tracker)");
    expect(ntfy.headers.get("title")).toMatch(/^=\?UTF-8\?B\?/); // non-ASCII title is RFC 2047 encoded
    const hook = t.calls.find((c) => c.url === DISCORD)!;
    expect(JSON.parse(hook.body)).toEqual({ embeds: [{ title: "Pokémon — Sale is £5.00", description: "Below your £10.00 target at GOG.", url: "https://games.example.com/wishlist" }], allowed_mentions: { parse: [] } });
    expect(await t.db.select().from(notifications)).toMatchObject([{ channels: ["ntfy", "discord"] }]);
  });

  it("only sends to the channels that are configured; external links need no APP_URL", async () => {
    const t = await setup({ ntfy: true });
    await t.notifier.notify({ kind: "price_drop", title: "A", body: "b", url: "https://store.example/x" });
    await t.notifier.notify({ kind: "release", title: "B", body: "c", url: "/backlog" });
    expect(t.calls.map((c) => c.url)).toEqual([NTFY, NTFY]);
    expect(t.calls[0]!.headers.get("click")).toBe("https://store.example/x");
    expect(t.calls[1]!.headers.has("click")).toBe(false); // in-app path, no APP_URL
  });

  it("stores the notification even when sends fail, retries 5xx once, gives up on 429, and never logs the URL or token", async () => {
    const t = await setup({
      ntfy: true,
      discord: true,
      respond: (c) => (c.url === NTFY ? new Response("down", { status: 503 }) : new Response("slow", { status: 429 })),
    });
    const r = await t.notifier.notify({ kind: "test", title: "T", body: "B" });
    expect(r.sent).toEqual([]);
    expect(r.failed).toEqual(["ntfy", "discord"]);
    expect(t.calls.filter((c) => c.url === NTFY)).toHaveLength(2);
    expect(t.calls.filter((c) => c.url === DISCORD)).toHaveLength(1);
    expect(await t.db.select().from(notifications)).toMatchObject([{ channels: [] }]);
    const log = t.logs.join("\n");
    expect(log).toContain("ntfy notification not sent");
    expect(log).not.toContain("secret");
    expect(log).not.toContain(NTFY_TOKEN);
  });

  it("recovers when the retry works, and survives a network error", async () => {
    const t = await setup({
      ntfy: true,
      discord: true,
      respond: (c, n) => {
        if (c.url === DISCORD) throw new Error(`connect failed to ${DISCORD}`);
        return n === 1 ? new Response("x", { status: 502 }) : new Response("ok");
      },
    });
    const r = await t.notifier.notify({ kind: "test", title: "T", body: "B" });
    expect(r).toMatchObject({ sent: ["ntfy"], failed: ["discord"] });
    expect(t.logs.join("\n")).not.toContain("secret-hook");
  });

  it("keeps at most 200, dropping the oldest read ones first", async () => {
    const t = await setup();
    for (let i = 0; i < 205; i++) await t.db.insert(notifications).values({ kind: "test", title: `n${i}`, body: "b", createdAt: new Date(2026, 0, 1, 0, 0, i), readAt: i < 4 || i % 2 ? new Date() : null });
    await t.notifier.notify({ kind: "test", title: "newest", body: "b" });
    const rows = await t.db.select().from(notifications);
    expect(rows).toHaveLength(200);
    expect(rows.some((r) => r.title === "n0")).toBe(false);
    expect(rows.some((r) => r.title === "newest")).toBe(true);
    expect(rows.filter((r) => r.readAt == null).length).toBe(102); // no unread one was deleted
  });
});

describe("channel config from the environment", () => {
  it("accepts http only for ntfy and warns without printing the value", () => {
    const warns: string[] = [];
    const cfg = notifierConfigFromEnv({ NTFY_URL: "http://192.168.1.5:8081/games", NTFY_TOKEN: "t", DISCORD_WEBHOOK_URL: "http://discord.com/api/webhooks/1/leak", APP_URL: "https://games.example.com/" }, (m) => warns.push(m));
    expect(cfg.ntfyUrl).toBe("http://192.168.1.5:8081/games");
    expect(cfg.discordUrl).toBeUndefined();
    expect(cfg.appUrl).toBe("https://games.example.com");
    expect(warns).toHaveLength(1);
    expect(warns[0]).not.toContain("leak");
    const bad = notifierConfigFromEnv({ NTFY_URL: "not a url", DISCORD_WEBHOOK_URL: "ftp://x" }, (m) => warns.push(m));
    expect(bad.ntfyUrl).toBeUndefined();
    expect(warns).toHaveLength(3);
  });
});

describe("notifications API", () => {
  it("starts empty and the channels endpoint returns booleans only", async () => {
    const t = await setup({ ntfy: true });
    expect(await (await t.api("/api/notifications")).json()).toEqual({ items: [], unread: 0 });
    const res = await t.api("/api/notifications/channels");
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ntfy: true, discord: false, webhook: false });
    expect(text).not.toContain("secret");
    const none = await setup();
    expect(await (await none.api("/api/notifications/channels")).json()).toEqual({ ntfy: false, discord: false, webhook: false });
  });

  it("test sends to the configured channels and lands in the inbox without secrets", async () => {
    const t = await setup({ ntfy: true, discord: true, respond: (c) => (c.url === DISCORD ? new Response("no", { status: 400 }) : new Response("ok")) });
    const res = await t.api("/api/notifications/test", { method: "POST" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result).toMatchObject({ sent: ["ntfy"], failed: ["discord"] });
    expect(body.activityId).toBeNull();
    const list = await (await t.api("/api/notifications")).json();
    expect(list.unread).toBe(1);
    expect(list.items[0]).toMatchObject({ kind: "test", gameId: null, channels: ["ntfy"] });
    expect(JSON.stringify(list)).not.toContain("secret");
    expect(await t.db.select().from(notifications)).toHaveLength(1); // not an activity
    expect((await (await t.api("/api/activity")).json()).items ?? []).toHaveLength(0);
  });

  it("reads one, reads all, filters unread, and 404s a missing id", async () => {
    const t = await setup();
    for (const title of ["one", "two", "three"]) await t.notifier.notify({ kind: "test", title, body: "b" });
    let all = await (await t.api("/api/notifications")).json();
    expect(all.items.map((i: { title: string }) => i.title)).toEqual(["three", "two", "one"]);
    const id = all.items[1].id;
    const r = await t.api(`/api/notifications/${id}/read`, { method: "POST" });
    expect((await r.json()).result.readAt).not.toBeNull();
    const unread = await (await t.api("/api/notifications?unread=1")).json();
    expect(unread.items.map((i: { title: string }) => i.title)).toEqual(["three", "one"]);
    expect(unread.unread).toBe(2);
    const first = (await (await t.api(`/api/notifications/${id}/read`, { method: "POST" })).json()).result.readAt;
    expect(first).toBe((await t.db.select().from(notifications).where(eq(notifications.id, id)))[0]!.readAt!.toISOString());
    expect((await t.api("/api/notifications/9999/read", { method: "POST" })).status).toBe(404);
    const done = await (await t.api("/api/notifications/read-all", { method: "POST" })).json();
    expect(done.result.count).toBe(2);
    all = await (await t.api("/api/notifications")).json();
    expect(all.unread).toBe(0);
    expect((await (await t.api("/api/notifications?unread=1")).json()).items).toEqual([]);
  });

  it("a deleted game's notifications stay (game link cleared)", async () => {
    const t = await setup();
    const [g] = await t.db.insert(games).values({ title: "Temp", titleKey: "temp" }).returning();
    await t.notifier.notify({ kind: "release", gameId: g!.id, title: "Temp is out today", body: "b" });
    await t.db.delete(games).where(eq(games.id, g!.id));
    expect(await t.db.select().from(notifications)).toMatchObject([{ gameId: null }]);
  });
});

describe("backup", () => {
  it("includes the alert columns, restores old backups with nulls, and leaves notifications out", async () => {
    const t = await setup();
    const [g] = await t.db.insert(games).values({ title: "Backed up", titleKey: "backed up", priceTargetMinor: 1500, priceAlertedMinor: 1249, releaseNotifiedAt: new Date("2026-12-01T10:00:00Z") }).returning();
    await t.notifier.notify({ kind: "test", title: "x", body: "y" });
    const backup = await exportBackup(t.db);
    expect(backup).not.toHaveProperty("notifications");
    expect(backup.games[0]).toMatchObject({ priceTargetMinor: 1500, priceAlertedMinor: 1249, releaseNotifiedAt: "2026-12-01T10:00:00.000Z" });
    const old = JSON.parse(JSON.stringify(backup));
    for (const row of old.games) for (const k of ["priceTargetMinor", "priceAlertedMinor", "releaseNotifiedAt"]) delete row[k];
    const other = await setup();
    await restoreBackup(other.db, old, "ui");
    const [back] = await other.db.select().from(games).where(eq(games.id, g!.id));
    expect(back).toMatchObject({ priceTargetMinor: null, priceAlertedMinor: null, releaseNotifiedAt: null });
    const full = await setup();
    await restoreBackup(full.db, JSON.parse(JSON.stringify(backup)), "ui");
    expect((await full.db.select().from(games))[0]).toMatchObject({ priceTargetMinor: 1500, priceAlertedMinor: 1249 });
  });
});
