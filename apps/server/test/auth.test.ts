import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { loadEnv } from "../src/env.ts";
import { resetLoginLimiter } from "../src/routes/auth.ts";
import { TEST_PASSWORD, TEST_TOKEN, testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";

afterEach(() => resetLoginLimiter());

describe("auth", () => {
  it("serves /healthz without auth", async () => {
    const t = await testApp();
    const r = await t.app.request("/healthz");
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ status: "ok", today: "2026-12-12" });
    await t.close();
  });

  it("rejects API calls without credentials and with a wrong token", async () => {
    const t = await testApp();
    expect((await t.app.request("/api/auth/logout", { method: "POST" })).status).toBe(401);
    const r = await t.api("/api/settings", { headers: { authorization: "Bearer nope" } });
    expect(r.status).toBe(401);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("unauthorized");
    await t.close();
  });

  it("logs in with the password, uses the cookie, requires the client header for writes, logs out", async () => {
    const t = await testApp();
    const bad = await t.app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "x" }) });
    expect(bad.status).toBe(401);
    const ok = await t.app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: TEST_PASSWORD }) });
    expect(ok.status).toBe(200);
    const setCookie = ok.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/gt_session=.+HttpOnly/i);
    const cookie = setCookie.split(";")[0]!;
    const status = await t.app.request("/api/auth/status", { headers: { cookie } });
    expect(await status.json()).toMatchObject({ authMode: "password", signedIn: true });
    expect((await t.app.request("/api/auth/logout", { method: "POST", headers: { cookie } })).status).toBe(403);
    expect((await t.app.request("/api/auth/logout", { method: "POST", headers: { cookie, "x-gt-client": "web" } })).status).toBe(200);
    const after = await t.app.request("/api/auth/status", { headers: { cookie } });
    expect(await after.json()).toMatchObject({ signedIn: false });
    await t.close();
  });

  it("rate-limits repeated wrong passwords", async () => {
    const t = await testApp();
    const attempt = () => t.app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "wrong" }) });
    for (let i = 0; i < 10; i++) expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(429);
    await t.close();
  });

  it("is open when AUTH_MODE=none and works under a BASE_PATH", async () => {
    const t = await testApp({ AUTH_MODE: "none", APP_PASSWORD: "", BASE_PATH: "/games" });
    const r = await t.app.request("/games/api/auth/status");
    expect(await r.json()).toMatchObject({ authMode: "none", signedIn: true });
    expect((await t.app.request("/games/healthz")).status).toBe(200);
    await t.close();
  });

  it("only needs a password in the environment to create the first account", async () => {
    expect(loadEnv({ DATABASE_URL: "pglite://memory" } as NodeJS.ProcessEnv).APP_USERNAME).toBe("admin");
    const t = await testApp({ APP_PASSWORD: "" });
    const r = await t.app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "whatever1" }) });
    expect(r.status).toBe(500);
    await t.close();
    expect(() => loadEnv({ DATABASE_URL: "x", AUTH_MODE: "none", API_TOKEN: "short" } as NodeJS.ProcessEnv)).toThrow(/API_TOKEN/);
    expect(() => loadEnv({ DATABASE_URL: "x", AUTH_MODE: "none", TZ: "Mars/Base" } as NodeJS.ProcessEnv)).toThrow(/time zone/);
    // Missing or left empty (as in the deploy/.env template): the plain message, not a type error.
    expect(() => loadEnv({ AUTH_MODE: "none" } as NodeJS.ProcessEnv)).toThrow(/DATABASE_URL is required, e\.g\. postgres:/);
    expect(() => loadEnv({ DATABASE_URL: "", AUTH_MODE: "none" } as NodeJS.ProcessEnv)).toThrow(/DATABASE_URL is required/);
  });
});

describe("error wording", () => {
  it("explains a wrong content type in plain words", async () => {
    const t = await testApp();
    const r = await t.api("/api/lookup", { method: "POST", body: "name=x", headers: { "content-type": "text/plain" } });
    expect(r.status).toBe(415);
    expect(((await r.json()) as { error: { message: string } }).error.message).toMatch(/Content-Type: application\/json/);
    await t.close();
  });
});

describe("AUTH_MODE=none write guard (CSRF)", () => {
  const none = { AUTH_MODE: "none", APP_PASSWORD: "" };

  it("refuses a cross-site style write with no x-gt-client header and no token", async () => {
    const t = await testApp(none);
    const r = await t.app.request("/api/lookup", { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ name: "x" }) });
    expect(r.status).toBe(403);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("forbidden");
    const seed = await t.app.request("/api/import/seed?mode=replace", { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
    expect(seed.status).toBe(403);
    await t.close();
  });

  it("allows writes with the x-gt-client header or a valid bearer token, and reads without either", async () => {
    const t = await testApp(none);
    expect((await t.app.request("/api/settings")).status).toBe(200);
    const withHeader = await t.app.request("/api/games", { method: "POST", headers: { "content-type": "application/json", "x-gt-client": "web" }, body: JSON.stringify({ title: "Header game" }) });
    expect(withHeader.status).toBe(201);
    const withToken = await t.app.request("/api/games", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TEST_TOKEN}` }, body: JSON.stringify({ title: "Token game" }) });
    expect(withToken.status).toBe(201);
    const badToken = await t.app.request("/api/games", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer nope-nope-nope-nope" }, body: JSON.stringify({ title: "Bad" }) });
    expect(badToken.status).toBe(403);
    await t.close();
  });

  it("accepts only JSON or multipart on import/restore bodies", async () => {
    const t = await testApp(none);
    const r = await t.app.request("/api/import/seed?mode=merge&dryRun=true", { method: "POST", headers: { "content-type": "text/plain", "x-gt-client": "web" }, body: "{}" });
    expect(r.status).toBe(415);
    await t.close();
  });
});

describe("healthz", () => {
  it("doesn't leak the database error message", async () => {
    const handle = await testDb();
    const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none" } as NodeJS.ProcessEnv);
    const app = createApp({ db: handle.db, env, ping: async () => { throw new Error("connect ECONNREFUSED 10.0.0.5:5432 password=hunter2"); }, today: () => "2026-12-12", version: "test" });
    const err = console.error;
    console.error = () => {};
    const r = await app.request("/healthz");
    console.error = err;
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ status: "error", message: "Database unreachable" });
    await handle.close();
  });
});
