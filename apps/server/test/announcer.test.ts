/**
 * Telling a webhook and Discord about games started and finished (notify/announcer.ts). Nothing leaves the test: the
 * notifier's fetch is a fake. The app's "today" and the activity log's times are real, so the announcer's clock is the
 * real one, moved ahead past the two minutes a change has to wait.
 */
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { addDays, todayIn } from "@gt/core";
import { createApp } from "../src/app.ts";
import type { DbHandle } from "../src/db/client.ts";
import { loadEnv } from "../src/env.ts";
import { progressMessage, startAnnouncer } from "../src/notify/announcer.ts";
import { Notifier, notifierConfigFromEnv, type FetchLike, type WebhookPayload } from "../src/notify/notifier.ts";
import { resetAllData } from "../src/services/data.ts";
import { testDb } from "./helpers.ts";

const TOKEN = "test-token-0123456789abcdef";
const HOOK = "http://hooks.lan.example/secret-path";
const SECRET = "test-signing-secret";
const DISCORD = "https://discord.com/api/webhooks/123/secret-hook";
const MINUTE = 60_000;

const handles: DbHandle[] = [];
const stops: (() => void)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  for (const h of handles.splice(0)) await h.close();
});

interface Call {
  url: string;
  headers: Headers;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  raw: string;
}

async function setup(o: { hook?: boolean; discord?: boolean; progress?: boolean; secret?: boolean; respond?: (c: Call) => Response | Promise<Response> } = {}) {
  const { hook = true, discord = true, progress = true, secret = true } = o;
  const handle = await testDb();
  handles.push(handle);
  const calls: Call[] = [];
  const logs: string[] = [];
  const fetch: FetchLike = async (url, init) => {
    const raw = String(init?.body);
    const c = { url, headers: new Headers(init?.headers), body: JSON.parse(raw), raw };
    calls.push(c);
    return o.respond ? o.respond(c) : new Response("ok");
  };
  const clock = { ahead: 0 };
  const now = () => new Date(Date.now() + clock.ahead);
  const notifier = new Notifier({
    db: handle.db,
    webhookUrl: hook ? HOOK : null,
    webhookSecret: secret ? SECRET : null,
    discordUrl: discord ? DISCORD : null,
    appUrl: "https://games.example.com",
    fetch,
    now,
    retryDelayMs: 1,
    log: (m) => logs.push(m),
  });
  const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none" } as NodeJS.ProcessEnv);
  const app = createApp({ db: handle.db, env, ping: handle.ping, today: () => todayIn("UTC"), version: "t", notifier });
  const api = async (method: string, path: string, json?: unknown) => {
    const headers = new Headers({ authorization: `Bearer ${TOKEN}`, "x-gt-client": "1" });
    if (json !== undefined) headers.set("content-type", "application/json");
    const res = await app.request(path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
    const body = (await res.json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${JSON.stringify(body)}`);
    return body;
  };
  if (progress) await api("PUT", "/api/settings", { notify: { progress: true } });
  const start = async () => {
    const a = startAnnouncer({ db: handle.db, notifier, timeZone: "UTC", now, log: (m) => logs.push(m) });
    stops.push(a.stop);
    await a.runNow(); // finds the end of the log
    return a;
  };
  /** Three minutes later: what has waited long enough goes out. */
  const later = async (a: Awaited<ReturnType<typeof start>>, minutes = 3) => {
    clock.ahead += minutes * MINUTE;
    return a.runNow();
  };
  const add = async (title: string, extra: object = {}) => (await api("POST", "/api/games", { title, status: "backlog", ...extra })).result.id as number;
  const hooks = () => calls.filter((c) => c.url === HOOK).map((c) => c.body as WebhookPayload);
  const embeds = () => calls.filter((c) => c.url === DISCORD).map((c) => c.body.embeds[0] as { title: string; description?: string; url?: string });
  const forget = () => (calls.length = 0);
  return { db: handle.db, api, notifier, calls, logs, start, later, add, hooks, embeds, forget, clock };
}

const today = todayIn("UTC");

describe("what gets told", () => {
  it("a start, after two minutes: a signed webhook and a Discord message", async () => {
    const t = await setup();
    const a = await t.start();
    const id = await t.add("Hades", { platform: "PC" });
    const run = (await t.api("POST", `/api/games/${id}/start`, { target: "Main" })).result.playthrough;
    expect(await t.later(a, 1)).toBe(0);
    expect(t.calls).toHaveLength(0);
    expect(await t.later(a, 2)).toBe(1);

    const [hook] = t.calls.filter((c) => c.url === HOOK);
    expect(hook!.body).toEqual({
      id: expect.stringMatching(new RegExp(`^\\d+:p${run.id}:\\d+$`)),
      event: "game.started",
      at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      game: { id, title: "Hades", platform: "PC", steamAppId: null },
      run: { id: run.id, name: null, startedOn: today, endedOn: null, playedMin: 0, storyOn: null, storyMin: null, score: null, hundredPercent: null, resumed: false },
    });
    expect(hook!.headers.get("x-gametracker-event")).toBe("game.started");
    expect(hook!.headers.get("content-type")).toBe("application/json");
    const [, stamp, mac] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(hook!.headers.get("x-gametracker-signature")!)!;
    expect(mac).toBe(createHmac("sha256", SECRET).update(`${stamp}.${hook!.raw}`).digest("hex"));
    expect(t.embeds()).toEqual([{ title: "Started Hades", url: `https://games.example.com/?game=${id}` }]);
    expect(t.calls.find((c) => c.url === DISCORD)!.body.allowed_mentions).toEqual({ parse: [] });
    // Once only.
    expect(await t.later(a)).toBe(0);
    expect(t.calls).toHaveLength(2);
  });

  it("signs the way the docs say (a known value)", async () => {
    const calls: Headers[] = [];
    const n = new Notifier({
      db: {} as never,
      webhookUrl: HOOK,
      webhookSecret: SECRET,
      now: () => new Date("2026-12-12T12:00:00Z"),
      fetch: async (_url, init) => (calls.push(new Headers(init?.headers)), new Response("ok")),
    });
    await n.sendWebhook({ id: "1:p1", event: "game.started", at: "2026-12-12T12:00:00.000Z", game: null, run: null });
    expect(calls[0]!.get("x-gametracker-signature")).toBe("t=1797076800,v1=87ec73e88d3eecf8f4cacc26660976e79653d61eaa699203c5046d2be705a6b0");
  });

  it("the story, finishing, dropping and shelving, without anything private", async () => {
    const t = await setup();
    const a = await t.start();
    const [hades, celeste, tunic] = [await t.add("Hades"), await t.add("Celeste"), await t.add("Tunic")];
    const run = (await t.api("POST", `/api/games/${hades}/start`, { target: "Main" })).result.playthrough;
    await t.api("POST", `/api/games/${celeste}/start`, { target: "Main" });
    await t.api("POST", `/api/games/${tunic}/start`, { target: "Main" });
    await t.later(a);
    t.forget();

    await t.api("PATCH", `/api/playthroughs/${run.id}`, { playedMin: 1920 });
    await t.api("PATCH", `/api/playthroughs/${run.id}`, { storyOn: today, storyMin: 1860 });
    expect(await t.later(a)).toBe(1);
    expect(t.hooks()[0]).toMatchObject({ event: "game.story_finished", run: { storyOn: today, storyMin: 1860, playedMin: 1920 } });
    expect(t.embeds()).toEqual([expect.objectContaining({ title: "Finished the story of Hades", description: "31h" })]);
    t.forget();

    // Changing the story day afterwards is not finishing the story again.
    await t.api("PATCH", `/api/playthroughs/${run.id}`, { storyMin: 1800 });
    expect(await t.later(a)).toBe(0);

    await t.api("POST", `/api/games/${hades}/complete`, { score: 9, hundredPercent: true, notes: "private words", playedWith: ["Sam"] });
    await t.api("POST", `/api/games/${celeste}/end-run`, { result: "dropped" });
    await t.api("POST", `/api/games/${tunic}/end-run`, { result: "shelved" });
    expect(await t.later(a)).toBe(3);
    expect(t.hooks().map((h) => h.event)).toEqual(["game.completed", "game.dropped", "game.shelved"]);
    expect(t.hooks()[0]!.run).toMatchObject({ startedOn: today, endedOn: today, playedMin: 1920, score: 9, hundredPercent: true, storyMin: 1800, resumed: false });
    expect(t.embeds().map((e) => [e.title, e.description])).toEqual([
      ["Finished Hades", "32h, 9/10, 100%"],
      ["Dropped Celeste", undefined],
      ["Shelved Tunic", undefined],
    ]);
    expect(t.calls.map((c) => c.raw).join(" ")).not.toMatch(/private words|Sam\b|paid|playedWith|notes|review/);
  });

  it("going back to a run, and continuing for 100%, are starts marked resumed", async () => {
    const t = await setup();
    const a = await t.start();
    const long = addDays(today, -60);
    const hades = await t.add("Hades");
    const celeste = await t.add("Celeste");
    await t.api("POST", `/api/games/${hades}/start`, { target: "Main", startedOn: long });
    await t.api("POST", `/api/games/${hades}/end-run`, { result: "shelved", endedOn: long });
    await t.api("POST", `/api/games/${celeste}/complete`, { completedOn: long });
    // All of that is dated two months back: filling in the past stays quiet.
    expect(await t.later(a)).toBe(0);
    expect(t.calls).toHaveLength(0);

    await t.api("POST", `/api/games/${hades}/start`, { target: "Main", mode: "continue" });
    await t.api("POST", `/api/games/${celeste}/continue-100`);
    expect(await t.later(a)).toBe(2);
    expect(t.hooks().map((h) => [h.event, h.run!.resumed, h.run!.startedOn])).toEqual([
      ["game.started", true, long],
      ["game.started", true, null],
    ]);
    expect(t.embeds().map((e) => e.title)).toEqual(["Back to Hades", "Back to Celeste for 100%"]);
    t.forget();

    // Finishing the carried-on run changes the old completion, and is news.
    await t.api("POST", `/api/games/${celeste}/complete`, { hundredPercent: true });
    expect(await t.later(a)).toBe(1);
    expect(t.hooks()[0]).toMatchObject({ event: "game.completed", run: { endedOn: today, hundredPercent: true } });
  });

  it("an Undo within two minutes stops it, and so does moving it straight back", async () => {
    const t = await setup();
    const a = await t.start();
    const [hades, celeste] = [await t.add("Hades"), await t.add("Celeste")];
    const started = await t.api("POST", `/api/games/${hades}/start`, { target: "Main" });
    await t.api("POST", `/api/activity/${started.activityId}/undo`);
    await t.api("POST", `/api/games/${celeste}/start`, { target: "Main" });
    await t.api("POST", `/api/games/${celeste}/backlog`);
    expect(await t.later(a)).toBe(0);
    expect(t.calls).toHaveLength(0);
  });

  it("a change dated over a week ago says nothing; a week ago still counts", async () => {
    const t = await setup({ hook: true, discord: false });
    const a = await t.start();
    await t.api("POST", `/api/games/${await t.add("Hades")}/complete`, { completedOn: addDays(today, -8) });
    await t.api("POST", `/api/games/${await t.add("Celeste")}/complete`, { completedOn: addDays(today, -7) });
    await t.later(a);
    expect(t.hooks().map((h) => h.game!.title)).toEqual(["Celeste"]);
  });

  it("nothing from before it started, from adding a game, or from a deleted one", async () => {
    const t = await setup();
    await t.api("POST", `/api/games/${await t.add("Hades")}/start`, { target: "Main" });
    const a = await t.start();
    await t.add("Celeste", { status: "playing" });
    await t.add("Tunic", { status: "completed" });
    const gone = await t.add("Stray");
    await t.api("POST", `/api/games/${gone}/start`, { target: "Main" });
    await t.api("DELETE", `/api/games/${gone}`);
    expect(await t.later(a)).toBe(0);
    expect(t.calls).toHaveLength(0);
  });

  it("a bulk action is one Discord message and one webhook per game", async () => {
    const t = await setup();
    const ids: number[] = [];
    for (const title of ["Hades", "Celeste", "Tunic"]) {
      const id = await t.add(title);
      await t.api("POST", `/api/games/${id}/start`, { target: "Main" });
      ids.push(id);
    }
    const a = await t.start();
    await t.api("POST", "/api/games/bulk-run", { ids, action: "complete" });
    expect(await t.later(a)).toBe(3);
    expect(t.hooks().map((h) => [h.event, h.game!.title])).toEqual([
      ["game.completed", "Hades"],
      ["game.completed", "Celeste"],
      ["game.completed", "Tunic"],
    ]);
    expect(new Set(t.hooks().map((h) => h.id)).size).toBe(3);
    expect(t.embeds()).toEqual([{ title: "Finished 3 games", description: "Hades\nCeleste\nTunic" }]);
  });

  it("lists at most 20 titles, and keeps a title from being read as formatting", () => {
    const item = (title: string) => ({ forAll: false, payload: { id: "1:p1", event: "game.dropped" as const, at: "", game: { id: 1, title, platform: null, steamAppId: null }, run: { id: 1, name: null, startedOn: null, endedOn: null, playedMin: null, storyOn: null, storyMin: null, score: null, hundredPercent: null, resumed: false } } });
    const many = progressMessage(Array.from({ length: 23 }, (_, i) => item(`Game ${i + 1}`)));
    expect(many.title).toBe("Dropped 23 games");
    expect(many.body.split("\n")).toHaveLength(21);
    expect(many.body).toMatch(/Game 20\nand 3 more$/);
    expect(progressMessage([item("*Tunic* [demo](x) _2_")]).title).toBe("Dropped \\*Tunic\\* \\[demo\\]\\(x\\) \\_2\\_");
    expect(progressMessage([item("- Inside"), item("1. Control")]).body).toBe("\\- Inside\n1\\. Control");
  });
});

describe("where it goes", () => {
  it("leaves Discord alone when the switch is off", async () => {
    const t = await setup({ progress: false });
    const a = await t.start();
    await t.api("POST", `/api/games/${await t.add("Hades")}/start`, { target: "Main" });
    await t.later(a);
    expect(t.hooks()).toHaveLength(1);
    expect(t.embeds()).toEqual([]);
  });

  it("with nothing to send to, moves on, so switching on later sends nothing old", async () => {
    const t = await setup({ hook: false, progress: false });
    const a = await t.start();
    await t.api("POST", `/api/games/${await t.add("Hades")}/start`, { target: "Main" });
    expect(await t.later(a)).toBe(0);
    await t.api("PUT", "/api/settings", { notify: { progress: true } });
    expect(await t.later(a)).toBe(0);
    await t.api("POST", `/api/games/${await t.add("Celeste")}/start`, { target: "Main" });
    expect(await t.later(a)).toBe(1);
    expect(t.embeds().map((e) => e.title)).toEqual(["Started Celeste"]);
  });

  it("nothing from it is kept under the bell", async () => {
    const t = await setup();
    const a = await t.start();
    await t.api("POST", `/api/games/${await t.add("Hades")}/start`, { target: "Main" });
    await t.later(a);
    expect((await t.api("GET", "/api/notifications")).items).toEqual([]);
  });

  it("a target that fails doesn't stop the next, and no address or secret is logged", async () => {
    const t = await setup({
      respond: (c) => {
        if (c.url === HOOK && c.body.game.title === "Hades") throw new Error(`connect failed ${HOOK} ${SECRET}`);
        return new Response("no", { status: c.url === HOOK ? 500 : 404 });
      },
    });
    const ids = [await t.add("Hades"), await t.add("Celeste")];
    for (const id of ids) await t.api("POST", `/api/games/${id}/start`, { target: "Main" });
    const a = await t.start();
    await t.api("POST", "/api/games/bulk-run", { ids, action: "shelve" });
    expect(await t.later(a)).toBe(2);
    expect([...new Set(t.hooks().map((h) => h.game!.title))]).toEqual(["Hades", "Celeste"]);
    expect(t.embeds()).toHaveLength(1);
    expect(t.logs).toEqual(["Webhook notification not sent (couldn't be reached).", "Webhook notification not sent (answered 500).", "Discord notification not sent (answered 404)."]);
    expect(await t.later(a)).toBe(0);
  });

  it("carries on after Start fresh replaces the log", async () => {
    const t = await setup({ discord: false });
    await t.add("Celeste");
    const a = await t.start();
    await resetAllData(t.db, "ui");
    await t.api("POST", `/api/games/${await t.add("Hades")}/start`, { target: "Main" });
    expect(await t.later(a)).toBe(1);
    expect(t.hooks()[0]!.game!.title).toBe("Hades");
  });

  it("the test button reaches the webhook too; other notifications don't", async () => {
    const t = await setup({ discord: false });
    expect((await t.api("GET", "/api/notifications/channels"))).toEqual({ ntfy: false, discord: false, webhook: true });
    expect((await t.api("POST", "/api/notifications/test")).result).toMatchObject({ sent: ["webhook"], failed: [] });
    expect(t.hooks()).toEqual([{ id: expect.stringMatching(/^test:/), event: "test", at: expect.any(String), game: null, run: null }]);
    t.forget();
    await t.notifier.notify({ kind: "price_drop", title: "Sale", body: "Below your target." });
    await t.api("POST", "/api/notifications/test-digest");
    expect(t.calls).toHaveLength(0);
  });

  it("takes an http or https address from the environment, and never repeats a bad one", () => {
    const warned: string[] = [];
    expect(notifierConfigFromEnv({ WEBHOOK_URL: HOOK, WEBHOOK_SECRET: SECRET })).toMatchObject({ webhookUrl: HOOK, webhookSecret: SECRET });
    expect(notifierConfigFromEnv({ WEBHOOK_URL: "ftp://hooks.lan.example/secret-path", WEBHOOK_SECRET: SECRET }, (m) => warned.push(m))).not.toHaveProperty("webhookUrl");
    expect(warned).toEqual(["WEBHOOK_URL isn't a valid http(s) address, so the webhook is off."]);
  });

  it("sends no signature without a secret", async () => {
    const t = await setup({ secret: false, discord: false });
    await t.api("POST", "/api/notifications/test");
    expect(t.calls[0]!.headers.has("x-gametracker-signature")).toBe(false);
  });
});
