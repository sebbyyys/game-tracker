import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { exportJWK, generateKeyPair, SignJWT, type JWK, type CryptoKey } from "jose";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resetOidcPending, whyRefused } from "../src/auth/oidc.ts";
import { loadEnv } from "../src/env.ts";
import { resetLoginLimiter } from "../src/routes/auth.ts";
import { TEST_PASSWORD, testApp } from "./app-helpers.ts";

const CLIENT_ID = "game-tracker";
const CLIENT_SECRET = "s3cret-for-tests";

/** A tiny OpenID provider: discovery, JWKS, token endpoint (checks PKCE) and userinfo. Claims and mistakes are set per test. */
class FakeIdp {
  server!: Server;
  issuer = "";
  key!: CryptoKey;
  jwk!: JWK;
  codes = new Map<string, { nonce: string; challenge: string }>();
  claims: Record<string, unknown> = { sub: "user-1", email: "me@example.com", email_verified: true, groups: ["family"] };
  userinfo: Record<string, unknown> | null = null;
  /** Mistakes to make when issuing the ID token. */
  tweak: { nonce?: string; aud?: string; iss?: string; expiresIn?: number; badSignature?: boolean } = {};
  tokenCalls = 0;

  async start() {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    this.key = privateKey;
    this.jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    this.issuer = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  async stop() {
    await new Promise((r) => this.server.close(r));
  }
  private async handle(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) {
    const url = new URL(req.url!, this.issuer);
    const send = (body: unknown, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/.well-known/openid-configuration") {
      return send({
        issuer: this.issuer,
        authorization_endpoint: `${this.issuer}/authorize`,
        token_endpoint: `${this.issuer}/token`,
        jwks_uri: `${this.issuer}/jwks`,
        userinfo_endpoint: `${this.issuer}/userinfo`,
        id_token_signing_alg_values_supported: ["RS256"],
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["client_secret_post"],
      });
    }
    if (url.pathname === "/jwks") return send({ keys: [this.jwk] });
    if (url.pathname === "/userinfo") return send(this.userinfo ?? { sub: this.claims.sub });
    if (url.pathname === "/token" && req.method === "POST") {
      this.tokenCalls++;
      let body = "";
      for await (const chunk of req) body += chunk;
      const form = new URLSearchParams(body);
      const entry = this.codes.get(form.get("code") ?? "");
      this.codes.delete(form.get("code") ?? "");
      const verifier = form.get("code_verifier") ?? "";
      if (!entry || createHash("sha256").update(verifier).digest("base64url") !== entry.challenge) return send({ error: "invalid_grant" }, 400);
      if (form.get("client_secret") !== CLIENT_SECRET) return send({ error: "invalid_client" }, 401);
      const t = this.tweak;
      let jwt = await new SignJWT({ ...this.claims, nonce: t.nonce ?? entry.nonce })
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuer(t.iss ?? this.issuer)
        .setAudience(t.aud ?? CLIENT_ID)
        .setIssuedAt()
        .setExpirationTime(Math.floor(Date.now() / 1000) + (t.expiresIn ?? 300))
        .sign(this.key);
      if (t.badSignature) jwt = jwt.slice(0, -4) + (jwt.endsWith("AAAA") ? "BBBB" : "AAAA");
      return send({ access_token: "at-" + randomBytes(4).toString("hex"), token_type: "Bearer", id_token: jwt, expires_in: 300 });
    }
    send({ error: "not_found" }, 404);
  }
  /** What the provider would do after the person approves: remember the request and hand back a code. */
  approve(authorizeUrl: string): string {
    const q = new URL(authorizeUrl).searchParams;
    const code = randomBytes(8).toString("hex");
    this.codes.set(code, { nonce: q.get("nonce")!, challenge: q.get("code_challenge")! });
    return code;
  }
}

const idp = new FakeIdp();
beforeAll(() => idp.start());
afterAll(() => idp.stop());
afterEach(() => {
  resetLoginLimiter();
  resetOidcPending();
  idp.tweak = {};
  idp.userinfo = null;
  idp.claims = { sub: "user-1", email: "me@example.com", email_verified: true, groups: ["family"] };
  vi.restoreAllMocks();
});

const oidcEnv = (extra: Record<string, string> = {}) => ({
  OIDC_ISSUER: idp.issuer,
  OIDC_CLIENT_ID: CLIENT_ID,
  OIDC_CLIENT_SECRET: CLIENT_SECRET,
  OIDC_ALLOWED_EMAILS: "me@example.com",
  ...extra,
});

type T = Awaited<ReturnType<typeof testApp>>;

/** Starts a sign-in the way the browser would; returns the provider address, the state and the binding cookie. */
async function begin(t: T) {
  const r = await t.app.request("/api/auth/oidc/login");
  expect(r.status).toBe(302);
  const location = r.headers.get("location")!;
  const q = new URL(location).searchParams;
  return { location, state: q.get("state")!, cookie: r.headers.get("set-cookie")!.split(";")[0]!, res: r };
}

async function callback(t: T, state: string, code: string, cookie: string | null) {
  return t.app.request(`/api/auth/oidc/callback?code=${code}&state=${state}`, { headers: cookie ? { cookie } : {} });
}

const sessionCookie = (r: Response) => /gt_session=[^;]+/.exec(r.headers.get("set-cookie") ?? "")?.[0] ?? null;

async function fullLogin(t: T) {
  const b = await begin(t);
  const code = idp.approve(b.location);
  return { b, r: await callback(t, b.state, code, b.cookie) };
}

describe("oidc sign-in", () => {
  it("sends the browser to the provider with PKCE, state and nonce, and a binding cookie", async () => {
    const t = await testApp(oidcEnv());
    const { location, res } = await begin(t);
    const u = new URL(location);
    expect(u.origin + u.pathname).toBe(`${idp.issuer}/authorize`);
    expect(u.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("code_challenge")).toBeTruthy();
    expect(u.searchParams.get("nonce")).toBeTruthy();
    expect(u.searchParams.get("scope")).toBe("openid profile email groups");
    expect(u.searchParams.get("redirect_uri")).toBe("http://localhost/api/auth/oidc/callback");
    expect(res.headers.get("set-cookie")).toMatch(/gt_oidc=.+HttpOnly.*SameSite=Lax/i);
    await t.close();
  });

  it("a good login links the account, signs in and skips the two-step code", async () => {
    const t = await testApp(oidcEnv());
    // Turn two-step on for the account: SSO must not ask for it.
    const { users } = await import("../src/db/schema.ts");
    const { primaryUser, ensureUsers } = await import("../src/auth/users.ts");
    await ensureUsers(t.db, t.env);
    const me = (await primaryUser(t.db))!;
    const { eq } = await import("drizzle-orm");
    await t.db.update(users).set({ totpSecret: "JBSWY3DPEHPK3PXP", totpEnabledAt: new Date() }).where(eq(users.id, me.id));

    const { r } = await fullLogin(t);
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/");
    const cookie = sessionCookie(r)!;
    expect(cookie).toBeTruthy();
    const status = await (await t.app.request("/api/auth/status", { headers: { cookie } })).json();
    expect(status).toMatchObject({ signedIn: true, oidc: { label: "Sign in with SSO" }, passwordLogin: true });
    const profile = await (await t.app.request("/api/profile", { headers: { cookie } })).json();
    expect(profile).toMatchObject({ oidc: { issuer: idp.issuer, email: "me@example.com" } });

    // A later login matches by (issuer, sub).
    const again = (await fullLogin(t)).r;
    expect(again.headers.get("location")).toBe("/");
    expect(sessionCookie(again)).toBeTruthy();
    await t.close();
  });

  it("allows by group and by userinfo when the ID token lacks the claims", async () => {
    const t = await testApp(oidcEnv({ OIDC_ALLOWED_EMAILS: "", OIDC_ALLOWED_GROUPS: "family" }));
    idp.claims = { sub: "user-1" };
    idp.userinfo = { sub: "user-1", groups: ["family"] };
    const { r } = await fullLogin(t);
    expect(sessionCookie(r)).toBeTruthy();
    await t.close();
  });

  it.each([
    ["wrong nonce", { nonce: "not-the-nonce" }],
    ["audience mismatch", { aud: "someone-else" }],
    ["expired token", { expiresIn: -3600 }],
    ["other issuer", { iss: "https://evil.example" }],
    ["bad signature", { badSignature: true }],
  ])("refuses %s", async (_n, tweak) => {
    const t = await testApp(oidcEnv());
    idp.tweak = tweak;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { r } = await fullLogin(t);
    expect(r.headers.get("location")).toBe("/?sso=failed");
    expect(sessionCookie(r)).toBeNull();
    expect(warn).toHaveBeenCalled();
    await t.close();
  });

  it("refuses a state that doesn't match what the provider returned", async () => {
    const t = await testApp(oidcEnv());
    const b = await begin(t);
    const code = idp.approve(b.location);
    const r = await callback(t, "forged-state", code, b.cookie);
    expect(r.headers.get("location")).toBe("/?sso=failed");
    expect(sessionCookie(r)).toBeNull();
    await t.close();
  });

  it("refuses a callback from another browser (no binding cookie)", async () => {
    const t = await testApp(oidcEnv());
    const b = await begin(t);
    const r = await callback(t, b.state, idp.approve(b.location), null);
    expect(r.headers.get("location")).toBe("/?sso=failed");
    expect(sessionCookie(r)).toBeNull();
    await t.close();
  });

  it("refuses a replayed state", async () => {
    const t = await testApp(oidcEnv());
    const b = await begin(t);
    const code = idp.approve(b.location);
    expect(sessionCookie(await callback(t, b.state, code, b.cookie))).toBeTruthy();
    const replay = await callback(t, b.state, idp.approve(b.location), b.cookie);
    expect(replay.headers.get("location")).toBe("/?sso=failed");
    expect(sessionCookie(replay)).toBeNull();
    await t.close();
  });

  it("refuses a pending sign-in older than 10 minutes", async () => {
    const t = await testApp(oidcEnv());
    const b = await begin(t);
    const code = idp.approve(b.location);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11 * 60_000);
    const r = await callback(t, b.state, code, b.cookie);
    expect(r.headers.get("location")).toBe("/?sso=failed");
    await t.close();
  });

  it("refuses an email or group that isn't allowed, and a login with no allow-list at all", async () => {
    let t = await testApp(oidcEnv());
    idp.claims = { sub: "user-1", email: "stranger@example.com", email_verified: true, groups: ["other"] };
    expect(sessionCookie((await fullLogin(t)).r)).toBeNull();
    await t.close();

    t = await testApp(oidcEnv({ OIDC_ALLOWED_EMAILS: "" }));
    idp.claims = { sub: "user-1", email: "me@example.com", email_verified: true, groups: ["family"] };
    expect(sessionCookie((await fullLogin(t)).r)).toBeNull();
    await t.close();

    // An unverified email doesn't count.
    t = await testApp(oidcEnv());
    idp.claims = { sub: "user-1", email: "me@example.com", email_verified: false };
    expect(sessionCookie((await fullLogin(t)).r)).toBeNull();
    await t.close();
  });

  it("never creates a second account: a different SSO user can't take over a linked account", async () => {
    const t = await testApp(oidcEnv({ OIDC_ALLOWED_EMAILS: "me@example.com,other@example.com" }));
    expect(sessionCookie((await fullLogin(t)).r)).toBeTruthy();
    idp.claims = { sub: "user-2", email: "other@example.com", email_verified: true };
    expect(sessionCookie((await fullLogin(t)).r)).toBeNull();
    const { users } = await import("../src/db/schema.ts");
    expect((await t.db.select().from(users)).length).toBe(1);
    await t.close();
  });

  it("unlinks with the password, and not without it", async () => {
    const t = await testApp(oidcEnv());
    const cookie = sessionCookie((await fullLogin(t)).r)!;
    const post = (currentPassword: string) => t.app.request("/api/profile/oidc/unlink", { method: "POST", headers: { cookie, "x-gt-client": "web", "content-type": "application/json" }, body: JSON.stringify({ currentPassword }) });
    expect((await post("wrong password")).status).toBe(400);
    expect((await post(TEST_PASSWORD)).status).toBe(200);
    const profile = await (await t.app.request("/api/profile", { headers: { cookie } })).json();
    expect(profile).toMatchObject({ oidc: null });
    await t.close();
  });

  it("is off, and the routes just go back to the app, when SSO isn't configured", async () => {
    const t = await testApp();
    expect(await (await t.app.request("/api/auth/status")).json()).toMatchObject({ oidc: null, passwordLogin: true });
    const r = await t.app.request("/api/auth/oidc/login");
    expect(r.headers.get("location")).toBe("/?sso=failed");
    await t.close();
  });

  it("PASSWORD_LOGIN=off refuses passwords only when SSO is configured; the API token still works", async () => {
    const t = await testApp(oidcEnv({ PASSWORD_LOGIN: "off" }));
    const body = JSON.stringify({ username: "admin", password: TEST_PASSWORD });
    const login = await t.app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body });
    expect(login.status).toBe(403);
    expect(await (await t.app.request("/api/auth/status")).json()).toMatchObject({ passwordLogin: false, oidc: { label: "Sign in with SSO" } });
    expect((await t.api("/api/settings")).status).toBe(200);
    // SSO itself still signs in.
    expect(sessionCookie((await fullLogin(t)).r)).toBeTruthy();
    await t.close();

    const plain = await testApp({ PASSWORD_LOGIN: "off" });
    expect(await (await plain.app.request("/api/auth/status")).json()).toMatchObject({ passwordLogin: true, oidc: null });
    const ok = await plain.app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body });
    expect(ok.status).toBe(200);
    await plain.close();
  });

  it("uses OIDC_REDIRECT_URL and OIDC_LABEL when set", async () => {
    const t = await testApp(oidcEnv({ OIDC_REDIRECT_URL: "https://games.example.com/api/auth/oidc/callback", OIDC_LABEL: "Sign in with Pocket ID" }));
    expect(new URL((await begin(t)).location).searchParams.get("redirect_uri")).toBe("https://games.example.com/api/auth/oidc/callback");
    expect(await (await t.app.request("/api/auth/status")).json()).toMatchObject({ oidc: { label: "Sign in with Pocket ID" } });
    await t.close();
  });
});

describe("oidc config", () => {
  it("needs the issuer and client id together", () => {
    expect(() => loadEnv({ DATABASE_URL: "pglite://memory", OIDC_ISSUER: "https://id.example.com" } as NodeJS.ProcessEnv)).toThrow(/OIDC_CLIENT_ID/);
  });
  it("whyRefused wants an allow-list and matches emails case-insensitively", () => {
    const e = (emails: string[], groups: string[]) => ({ OIDC_ALLOWED_EMAILS: emails, OIDC_ALLOWED_GROUPS: groups });
    expect(whyRefused(e([], []), { sub: "a", email: "a@b.c" })).toMatch(/neither/);
    expect(whyRefused(e(["A@B.c"], []), { sub: "a", email: "a@b.C", email_verified: true })).toBeNull();
    expect(whyRefused(e(["a@b.c"], []), { sub: "a", email: "a@b.c" })).not.toBeNull();
    expect(whyRefused(e(["a@b.c"], []), { sub: "a", email: "a@b.c", email_verified: false })).not.toBeNull();
    expect(whyRefused(e([], ["g"]), { sub: "a", groups: ["x", "g"] })).toBeNull();
    expect(whyRefused(e([], ["g"]), { sub: "a", groups: "g" })).toBeNull();
    expect(whyRefused(e(["a@b.c"], []), { sub: "a", email: "x@b.c" })).not.toBeNull();
  });
});
