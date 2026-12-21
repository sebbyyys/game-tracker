import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main as cli } from "../src/cli.ts";
import { base32Decode, base32Encode, generateSecret, findRecovery, hotp, makeRecoveryCodes, matchTotp, otpauthUri, totpAt } from "../src/auth/totp.ts";
import { connect } from "../src/db/client.ts";
import { users } from "../src/db/schema.ts";
import { resetLoginLimiter } from "../src/routes/auth.ts";
import { exportBackup } from "../src/backup/json.ts";
import { TEST_PASSWORD, testApp } from "./app-helpers.ts";

afterEach(() => resetLoginLimiter());

describe("TOTP primitives", () => {
  const key = Buffer.from("12345678901234567890");
  it("matches the RFC 6238 SHA-1 test vectors", () => {
    const vectors: [number, string][] = [
      [59, "94287082"],
      [1111111109, "07081804"],
      [1111111111, "14050471"],
      [1234567890, "89005924"],
      [2000000000, "69279037"],
      [20000000000, "65353130"],
    ];
    for (const [t, want] of vectors) expect(hotp(key, Math.floor(t / 30), 8)).toBe(want);
  });

  it("round-trips base32 and builds the otpauth address", () => {
    expect(base32Encode(key)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Decode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ").equals(key)).toBe(true);
    const uri = otpauthUri("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", "sam smith");
    expect(uri).toBe("otpauth://totp/Game%20Tracker:sam%20smith?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Game%20Tracker&algorithm=SHA1&digits=6&period=30");
  });

  it("accepts the previous, current and next step, and nothing else", () => {
    const secret = base32Encode(key);
    const now = 1_700_000_000_000;
    const step = Math.floor(now / 30000);
    for (const d of [-1, 0, 1]) expect(matchTotp(secret, totpAt(secret, now + d * 30000), now)).toBe(step + d);
    expect(matchTotp(secret, totpAt(secret, now + 2 * 30000), now)).toBeNull();
    expect(matchTotp(secret, totpAt(secret, now - 2 * 30000), now)).toBeNull();
    expect(matchTotp(secret, "12345", now)).toBeNull();
    expect(matchTotp(secret, "abcdef", now)).toBeNull();
  });

  it("makes ten distinct recovery codes whose hashes match them, with or without the dash", () => {
    const { codes, hashes } = makeRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    expect(codes[0]).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    expect(findRecovery(hashes, codes[3]!)).toBe(3);
    expect(findRecovery(hashes, codes[3]!.replace("-", "").toLowerCase())).toBe(3);
    expect(findRecovery(hashes, "AAAAA-AAAAA")).toBe(-1);
    expect(hashes.join()).not.toContain(codes[0]!.replace("-", ""));
  });
});

type T = Awaited<ReturnType<typeof testApp>>;
const H = { "content-type": "application/json" };
const post = (t: T, path: string, json: unknown, cookie?: string, ip?: string) =>
  t.app.request(path, { method: "POST", headers: { ...H, "x-gt-client": "web", ...(cookie ? { cookie } : {}), ...(ip ? { "x-forwarded-for": ip } : {}) }, body: JSON.stringify(json) });
const code = (secret: string, steps = 0) => totpAt(secret, Date.now() + steps * 30_000);
const body = async (r: Response) => (await r.json()) as Record<string, any>;

async function passwordLogin(t: T) {
  const r = await post(t, "/api/auth/login", { username: "admin", password: TEST_PASSWORD });
  return { r, j: await body(r.clone()) };
}
const cookieOf = (r: Response) => r.headers.get("set-cookie")!.split(";")[0]!;

/** Sign in, set up and enable two-step sign-in (with the previous step's code, so later steps stay fresh). */
async function enable(t: T) {
  const { r } = await passwordLogin(t);
  const cookie = cookieOf(r);
  const setup = await body(await post(t, "/api/profile/totp/setup", {}, cookie));
  const on = await post(t, "/api/profile/totp/enable", { code: code(setup.secret, -1) }, cookie);
  expect(on.status).toBe(200);
  const { recoveryCodes } = await body(on);
  return { cookie, secret: setup.secret as string, recoveryCodes: recoveryCodes as string[] };
}

describe("two-step sign-in", () => {
  it("sets up, enables only with a correct code, and shows ten recovery codes once", async () => {
    const t = await testApp();
    const { r } = await passwordLogin(t);
    const cookie = cookieOf(r);
    const profile = async () => body(await t.app.request("/api/profile", { headers: { cookie } }));
    expect(await profile()).toMatchObject({ totpEnabled: false, recoveryCodesLeft: 0 });
    const setup = await body(await post(t, "/api/profile/totp/setup", {}, cookie));
    expect(setup.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setup.uri).toContain(`secret=${setup.secret}`);
    expect(await profile()).toMatchObject({ totpEnabled: false });
    const wrong = await post(t, "/api/profile/totp/enable", { code: "000000" }, cookie);
    expect(wrong.status).toBe(400);
    expect(await profile()).toMatchObject({ totpEnabled: false });
    const ok = await post(t, "/api/profile/totp/enable", { code: code(setup.secret, -1) }, cookie);
    expect(ok.status).toBe(200);
    const { recoveryCodes } = await body(ok);
    expect(recoveryCodes).toHaveLength(10);
    const p = await profile();
    expect(p).toMatchObject({ totpEnabled: true, recoveryCodesLeft: 10 });
    expect(JSON.stringify(p)).not.toContain(setup.secret);
    expect((await post(t, "/api/profile/totp/setup", {}, cookie)).status).toBe(409);
    await t.close();
  });

  it("asks for a code after the password, and finishes with a correct one", async () => {
    const t = await testApp();
    const { secret } = await enable(t);
    const { r, j } = await passwordLogin(t);
    expect(r.headers.get("set-cookie")).toBeNull();
    expect(j).toMatchObject({ ok: false, needsCode: true, challenge: expect.any(String) });
    const bad = await post(t, "/api/auth/login/code", { challenge: j.challenge, code: "123456" });
    expect(bad.status).toBe(401);
    expect(bad.headers.get("set-cookie")).toBeNull();
    const good = await post(t, "/api/auth/login/code", { challenge: j.challenge, code: code(secret, 0) });
    expect(good.status).toBe(200);
    const cookie = cookieOf(good);
    expect(await body(await t.app.request("/api/auth/status", { headers: { cookie } }))).toMatchObject({ signedIn: true });
    // The challenge is single use.
    expect((await post(t, "/api/auth/login/code", { challenge: j.challenge, code: code(secret, 1) })).status).toBe(401);
    await t.close();
  });

  it("never accepts the same code twice", async () => {
    const t = await testApp();
    const { secret } = await enable(t);
    const first = (await passwordLogin(t)).j.challenge;
    expect((await post(t, "/api/auth/login/code", { challenge: first, code: code(secret, 0) })).status).toBe(200);
    const second = (await passwordLogin(t)).j.challenge;
    expect((await post(t, "/api/auth/login/code", { challenge: second, code: code(secret, 0) })).status).toBe(401);
    expect((await post(t, "/api/auth/login/code", { challenge: second, code: code(secret, 1) })).status).toBe(200);
    await t.close();
  });

  it("lets a recovery code in once", async () => {
    const t = await testApp();
    const { recoveryCodes, cookie } = await enable(t);
    const c1 = (await passwordLogin(t)).j.challenge;
    expect((await post(t, "/api/auth/login/code", { challenge: c1, code: recoveryCodes[0]!.toLowerCase() })).status).toBe(200);
    const c2 = (await passwordLogin(t)).j.challenge;
    expect((await post(t, "/api/auth/login/code", { challenge: c2, code: recoveryCodes[0] })).status).toBe(401);
    const c3 = (await passwordLogin(t)).j.challenge;
    expect((await post(t, "/api/auth/login/code", { challenge: c3, code: recoveryCodes[1]!.replace("-", "") })).status).toBe(200);
    expect(await body(await t.app.request("/api/profile", { headers: { cookie } }))).toMatchObject({ recoveryCodesLeft: 8 });
    await t.close();
  });

  it("drops a challenge after 5 wrong codes, and blocks the account after 10", async () => {
    const t = await testApp();
    const { secret } = await enable(t);
    const j = (await passwordLogin(t)).j;
    for (let i = 0; i < 5; i++) expect((await post(t, "/api/auth/login/code", { challenge: j.challenge, code: "000000" })).status).toBe(401);
    // Even the right code can't use the dead challenge.
    const dead = await post(t, "/api/auth/login/code", { challenge: j.challenge, code: code(secret, 0) });
    expect(dead.status).toBe(401);
    const j2 = (await passwordLogin(t)).j;
    for (let i = 0; i < 5; i++) await post(t, "/api/auth/login/code", { challenge: j2.challenge, code: "000000" });
    const j3 = (await passwordLogin(t)).j;
    const blocked = await post(t, "/api/auth/login/code", { challenge: j3.challenge, code: code(secret, 0) });
    expect(blocked.status).toBe(429);
    await t.close();
  });

  it("expires a challenge after 5 minutes and rejects made-up ones", async () => {
    const t = await testApp();
    const { secret } = await enable(t);
    const j = (await passwordLogin(t)).j;
    const real = Date.now;
    Date.now = () => real() + 6 * 60_000;
    try {
      expect((await post(t, "/api/auth/login/code", { challenge: j.challenge, code: code(secret, 0) })).status).toBe(401);
    } finally {
      Date.now = real;
    }
    expect((await post(t, "/api/auth/login/code", { challenge: "nope", code: code(secret, 1) })).status).toBe(401);
    await t.close();
  });

  it("disabling needs the password and a code; regenerating needs a code", async () => {
    const t = await testApp();
    const { cookie, secret, recoveryCodes } = await enable(t);
    expect((await post(t, "/api/profile/totp/recovery-codes", { code: "000000" }, cookie)).status).toBe(400);
    expect((await post(t, "/api/profile/totp/recovery-codes", { code: recoveryCodes[0] }, cookie)).status).toBe(400); // a recovery code can't mint more
    const regen = await post(t, "/api/profile/totp/recovery-codes", { code: code(secret, 0) }, cookie);
    expect(regen.status).toBe(200);
    const fresh = (await body(regen)).recoveryCodes as string[];
    expect(fresh).toHaveLength(10);
    // The old codes are dead.
    expect(findRecovery([], recoveryCodes[0]!)).toBe(-1);
    const c = (await passwordLogin(t)).j.challenge;
    expect((await post(t, "/api/auth/login/code", { challenge: c, code: recoveryCodes[2] })).status).toBe(401);

    const noPw = await post(t, "/api/profile/totp/disable", { currentPassword: "wrong wrong", code: code(secret, 1) }, cookie);
    expect(noPw.status).toBe(400);
    const noCode = await post(t, "/api/profile/totp/disable", { currentPassword: TEST_PASSWORD, code: "000000" }, cookie);
    expect(noCode.status).toBe(400);
    expect((await body(noPw)).error.message).toBe((await body(noCode)).error.message);
    const off = await post(t, "/api/profile/totp/disable", { currentPassword: TEST_PASSWORD, code: code(secret, 1) }, cookie);
    expect(off.status).toBe(200);
    expect(await body(await t.app.request("/api/profile", { headers: { cookie } }))).toMatchObject({ totpEnabled: false });
    // Plain password sign-in again.
    expect((await passwordLogin(t)).j).toEqual({ ok: true });
    await t.close();
  });

  it("leaves the bearer API token alone, and AUTH_MODE=none", async () => {
    const t = await testApp();
    await enable(t);
    expect((await t.api("/api/profile")).status).toBe(200);
    expect((await t.api("/api/settings")).status).toBe(200);
    expect((await t.api("/api/profile/totp/setup", { method: "POST" })).status).toBe(400); // setup only from a signed-in browser
    await t.close();
    const n = await testApp({ AUTH_MODE: "none", APP_PASSWORD: "" });
    const r = await n.app.request("/api/profile/totp/setup", { method: "POST", headers: { "x-gt-client": "web" } });
    expect(r.status).toBe(400);
    await n.close();
  });

  it("keeps the secret, recovery codes and last step out of backups", async () => {
    const t = await testApp();
    const { secret, recoveryCodes } = await enable(t);
    const [u] = await t.db.select().from(users);
    expect(u!.totpSecret).toBe(secret);
    expect(u!.lastTotpStep).not.toBeNull();
    const text = JSON.stringify(await exportBackup(t.db));
    expect(text).not.toContain(secret);
    expect(text).not.toContain(u!.recoveryCodes![0]!);
    expect(text).not.toMatch(/totp|recovery/i);
    expect(recoveryCodes.length).toBe(10);
    await t.close();
  });

  it("the reset-2fa command turns it off", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gt-2fa-"));
    const prev = process.env.DATABASE_URL;
    process.env.DATABASE_URL = `pglite://${dir}`;
    try {
      const lines: string[] = [];
      await cli(["create-user", "sam"], () => {}, async () => "first password");
      expect(await cli(["reset-2fa", "sam"], (s) => lines.push(s), async () => "")).toBe(0);
      expect(lines.at(-1)).toMatch(/doesn't have two-step/);
      const h = await connect(`pglite://${dir}`);
      await h.db.update(users).set({ totpSecret: generateSecret(), totpEnabledAt: new Date(), recoveryCodes: ["a$b"], lastTotpStep: 5 });
      await h.close();
      await expect(cli(["reset-2fa", "ghost"], () => {}, async () => "")).rejects.toThrow(/no account/);
      expect(await cli(["reset-2fa", "SAM"], (s) => lines.push(s), async () => "")).toBe(0);
      expect(lines.at(-1)).toMatch(/is off for "sam"/);
      const h2 = await connect(`pglite://${dir}`);
      const [u] = await h2.db.select().from(users);
      expect(u).toMatchObject({ totpSecret: null, totpEnabledAt: null, recoveryCodes: null, lastTotpStep: null });
      await h2.close();
    } finally {
      if (prev === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prev;
      await rm(dir, { recursive: true, force: true });
    }
  });
});
