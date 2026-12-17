import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main as cli } from "../src/cli.ts";
import { hashPassword } from "../src/auth/password.ts";
import { ensureUsers } from "../src/auth/users.ts";
import { authSessions, users } from "../src/db/schema.ts";
import { resetLoginLimiter } from "../src/routes/auth.ts";
import { TEST_PASSWORD, testApp } from "./app-helpers.ts";

afterEach(() => resetLoginLimiter());

const JSON_H = { "content-type": "application/json", "x-gt-client": "web" };
// 1x1 PNG
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

type T = Awaited<ReturnType<typeof testApp>>;
const login = (t: T, username: string, password: string, ip?: string) =>
  t.app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json", ...(ip ? { "x-forwarded-for": ip } : {}) }, body: JSON.stringify({ username, password }) });
async function signIn(t: T, username = "admin", password = TEST_PASSWORD) {
  const r = await login(t, username, password);
  expect(r.status).toBe(200);
  return r.headers.get("set-cookie")!.split(";")[0]!;
}
const call = (t: T, cookie: string, path: string, init: RequestInit & { json?: unknown } = {}) => {
  const headers = new Headers(init.headers);
  headers.set("cookie", cookie);
  headers.set("x-gt-client", "web");
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(init.json);
  }
  return t.app.request(path, { ...init, headers, body });
};

describe("accounts", () => {
  it("creates the first account from APP_USERNAME and the password, then the table wins", async () => {
    const t = await testApp({ APP_USERNAME: "Sam" });
    const cookie = await signIn(t, "sam"); // case-insensitive
    const status = (await (await t.app.request("/api/auth/status", { headers: { cookie } })).json()) as { user: Record<string, unknown>; signedIn: boolean };
    expect(status.signedIn).toBe(true);
    expect(status.user).toEqual({ id: expect.any(Number), username: "Sam", displayName: "Sam", avatarUrl: null });
    // change the password, then a "new" boot with the old env value must not bring it back
    await call(t, cookie, "/api/profile/password", { method: "POST", json: { currentPassword: TEST_PASSWORD, newPassword: "a brand new password" } });
    const rows = await t.db.select().from(users);
    expect(rows).toHaveLength(1);
    const logs: string[] = [];
    // forget the memo by using a fresh db handle wrapper? the env password differs from the stored one: one clear line
    const { testDb } = await import("./helpers.ts");
    const h = await testDb();
    await ensureUsers(h.db, t.env);
    await h.db.update(users).set({ passwordHash: await hashPassword("something else entirely") });
    const h2 = Object.create(h.db) as typeof h.db;
    await ensureUsers(h2, t.env, (m) => logs.push(m));
    expect(logs.join("\n")).toMatch(/ignored/);
    expect(logs.join("\n")).not.toContain(TEST_PASSWORD);
    await h.close();
    expect((await login(t, "sam", TEST_PASSWORD)).status).toBe(401);
    expect((await login(t, "sam", "a brand new password")).status).toBe(200);
    await t.close();
  });

  it("gives the same error for a wrong password and an unknown user", async () => {
    const t = await testApp();
    const wrong = await login(t, "admin", "nope-nope");
    const unknown = await login(t, "nobody", "nope-nope");
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrong.json()).toEqual(await unknown.json());
    expect(((await (await login(t, "nobody", "x")).json()) as { error: { message: string } }).error.message).toBe("Wrong username or password.");
    await t.close();
  });

  it("rate-limits per IP and per username", async () => {
    const t = await testApp();
    for (let i = 0; i < 10; i++) expect((await login(t, "admin", "bad", `10.0.0.${i}`)).status).toBe(401); // different IPs, same username
    expect((await login(t, "admin", TEST_PASSWORD, "10.0.0.99")).status).toBe(429);
    resetLoginLimiter();
    for (let i = 0; i < 10; i++) expect((await login(t, `user${i}`, "bad")).status).toBe(401); // same IP, different usernames
    expect((await login(t, "admin", TEST_PASSWORD)).status).toBe(429);
    await t.close();
  });

  it("sessions from before accounts (no user) no longer sign in", async () => {
    const t = await testApp();
    const cookie = await signIn(t);
    await t.db.update(authSessions).set({ userId: null });
    expect((await call(t, cookie, "/api/profile")).status).toBe(401);
    expect(await (await t.app.request("/api/auth/status", { headers: { cookie } })).json()).toMatchObject({ signedIn: false, user: null });
    await t.close();
  });

  it("changing the password needs the current one, signs other devices out and keeps this one", async () => {
    const t = await testApp();
    const a = await signIn(t);
    const b = await signIn(t);
    const bad = await call(t, a, "/api/profile/password", { method: "POST", json: { currentPassword: "wrong wrong", newPassword: "another good one" } });
    expect(bad.status).toBe(400);
    const short = await call(t, a, "/api/profile/password", { method: "POST", json: { currentPassword: TEST_PASSWORD, newPassword: "short" } });
    expect(short.status).toBe(400);
    const ok = await call(t, a, "/api/profile/password", { method: "POST", json: { currentPassword: TEST_PASSWORD, newPassword: "another good one" } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, signedOut: 1 });
    expect((await call(t, a, "/api/profile")).status).toBe(200);
    expect((await call(t, b, "/api/profile")).status).toBe(401);
    expect((await login(t, "admin", TEST_PASSWORD)).status).toBe(401);
    expect((await login(t, "admin", "another good one")).status).toBe(200);
    const act = (await (await call(t, a, "/api/activity")).json()) as { items: { action: string; summary: string; by: string | null }[] };
    expect(act.items[0]).toMatchObject({ action: "profile.password", summary: "Changed your password", by: "admin" });
    await t.close();
  });

  it("lists sessions and signs out the others", async () => {
    const t = await testApp();
    const a = await signIn(t);
    await signIn(t);
    const p = (await (await call(t, a, "/api/profile")).json()) as { sessions: { current: boolean }[] };
    expect(p.sessions).toHaveLength(2);
    expect(p.sessions.filter((s) => s.current)).toHaveLength(1);
    const r = await call(t, a, "/api/profile/sessions/sign-out-others", { method: "POST" });
    expect(await r.json()).toEqual({ ok: true, signedOut: 1 });
    expect(((await (await call(t, a, "/api/profile")).json()) as { sessions: unknown[] }).sessions).toHaveLength(1);
    await t.close();
  });

  it("keeps usernames unique ignoring case and validates them", async () => {
    const t = await testApp();
    const a = await signIn(t);
    await t.db.insert(users).values({ username: "Other", usernameKey: "other", displayName: "Other", passwordHash: await hashPassword("password one") });
    expect((await call(t, a, "/api/profile", { method: "PATCH", json: { username: "OTHER" } })).status).toBe(409);
    expect((await call(t, a, "/api/profile", { method: "PATCH", json: { username: "no spaces" } })).status).toBe(400);
    expect((await call(t, a, "/api/profile", { method: "PATCH", json: { username: "ab" } })).status).toBe(400);
    expect((await call(t, a, "/api/profile", { method: "PATCH", json: { displayName: "  " } })).status).toBe(400);
    const ok = await call(t, a, "/api/profile", { method: "PATCH", json: { username: "Renamed", displayName: "Ren" } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ username: "Renamed", displayName: "Ren" });
    expect((await login(t, "renamed", TEST_PASSWORD)).status).toBe(200);
    expect((await login(t, "admin", TEST_PASSWORD)).status).toBe(401);
    await t.close();
  });

  it("the bearer token acts as the first admin and logs as the API", async () => {
    const t = await testApp();
    await signIn(t);
    const r = await t.api("/api/profile", { method: "PATCH", headers: { "x-gt-client": "x" }, json: { displayName: "Via token" } });
    expect(r.status).toBe(200);
    const act = (await (await t.api("/api/activity")).json()) as { items: { source: string; by: string | null }[] };
    expect(act.items[0]).toMatchObject({ source: "api", by: null });
    await t.close();
  });

  it("stores an avatar (checked by content, 1 MB max), serves it and removes it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gt-avatar-"));
    const t = await testApp({ DATA_DIR: dir });
    const a = await signIn(t);
    const form = new FormData();
    form.set("file", new File([PNG], "me.png", { type: "image/png" }));
    const up = await call(t, a, "/api/profile/avatar", { method: "POST", body: form });
    expect(up.status).toBe(200);
    const prof = (await up.json()) as { avatarUrl: string };
    expect(prof.avatarUrl).toMatch(/^\/api\/profile\/avatar\?v=\d+$/);
    const got = await call(t, a, "/api/profile/avatar");
    expect(got.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(PNG);
    expect((await t.app.request("/api/profile/avatar")).status).toBe(401);
    // not an image, too big
    const text = new FormData();
    text.set("file", new File(["<svg onload=alert(1)>"], "x.svg", { type: "image/svg+xml" }));
    expect((await call(t, a, "/api/profile/avatar", { method: "POST", body: text })).status).toBe(400);
    const big = new Uint8Array(1024 * 1024 + 1);
    big.set(PNG);
    const bigForm = new FormData();
    bigForm.set("file", new File([big], "big.png", { type: "image/png" }));
    const tooBig = await call(t, a, "/api/profile/avatar", { method: "POST", body: bigForm });
    expect(tooBig.status).toBe(400);
    expect(((await tooBig.json()) as { error: { message: string } }).error.message).toMatch(/1 MB/);
    const del = await call(t, a, "/api/profile/avatar", { method: "DELETE" });
    expect(await del.json()).toMatchObject({ avatarUrl: null });
    expect((await call(t, a, "/api/profile/avatar")).status).toBe(404);
    await t.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("backups list accounts without password hashes or sessions, and restoring leaves accounts alone", async () => {
    const t = await testApp();
    const a = await signIn(t);
    const res = await call(t, a, "/api/backup");
    const text = await res.text();
    const backup = JSON.parse(text) as { users: unknown[] };
    expect(backup.users).toEqual([{ username: "admin", displayName: "admin", isAdmin: true }]);
    expect(text).not.toMatch(/scrypt\$/);
    expect(text).not.toContain("passwordHash");
    await t.db.update(users).set({ displayName: "Changed after backup" });
    const restore = await call(t, a, "/api/restore", { method: "POST", headers: { "content-type": "application/json" }, body: text });
    expect(restore.status).toBe(200);
    const [row] = await t.db.select().from(users);
    expect(row!.displayName).toBe("Changed after backup");
    expect((await login(t, "admin", TEST_PASSWORD)).status).toBe(200);
    await t.close();
  });

  it("AUTH_MODE=none has a profile with the display name Player, and a later password env fills in the password", async () => {
    const t = await testApp({ AUTH_MODE: "none", APP_PASSWORD: "" });
    const s = (await (await t.app.request("/api/auth/status")).json()) as { signedIn: boolean; user: { displayName: string; username: string } };
    expect(s.signedIn).toBe(true);
    expect(s.user).toMatchObject({ displayName: "Player", username: "admin" });
    const patched = await t.app.request("/api/profile", { method: "PATCH", headers: JSON_H, body: JSON.stringify({ displayName: "Sam" }) });
    expect(await patched.json()).toMatchObject({ displayName: "Sam", hasPassword: false });
    expect((await t.app.request("/api/profile/password", { method: "POST", headers: JSON_H, body: JSON.stringify({ currentPassword: "x", newPassword: "yyyyyyyyyy" }) })).status).toBe(400);
    // switching to password mode on the same database: the env password becomes the account's password
    const { env } = t;
    await ensureUsers(Object.create(t.db), { ...env, AUTH_MODE: "password", APP_PASSWORD: "now with a password" } as typeof env);
    const [row] = await t.db.select().from(users);
    expect(row!.passwordHash).toMatch(/^scrypt\$/);
    await t.close();
  });

  it("the CLI creates users and resets passwords (and signs the account out)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gt-cli-"));
    const prev = process.env.DATABASE_URL;
    process.env.DATABASE_URL = `pglite://${dir}`;
    try {
      const lines: string[] = [];
      expect(await cli(["create-user", "sam", "--display-name", "Sam"], (s) => lines.push(s), async () => "first password")).toBe(0);
      await expect(cli(["create-user", "SAM"], () => {}, async () => "first password")).rejects.toThrow(/already taken/);
      await expect(cli(["reset-password", "ghost"], () => {}, async () => "first password")).rejects.toThrow(/no account/);
      await expect(cli(["reset-password", "sam"], () => {}, async () => "short")).rejects.toThrow(/at least 8/);
      expect(await cli(["reset-password", "sam"], (s) => lines.push(s), async () => "second password")).toBe(0);
      const { connect } = await import("../src/db/client.ts");
      const h = await connect(`pglite://${dir}`);
      const [u] = await h.db.select().from(users);
      expect(u).toMatchObject({ username: "sam", displayName: "Sam" });
      const { verifyPasswordHash } = await import("../src/auth/password.ts");
      expect(await verifyPasswordHash("second password", u!.passwordHash!)).toBe(true);
      await h.close();
    } finally {
      if (prev === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prev;
      await rm(dir, { recursive: true, force: true });
    }
  });
});
