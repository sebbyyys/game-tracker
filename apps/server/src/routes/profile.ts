import { createHash } from "node:crypto";
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { desc, eq } from "drizzle-orm";
import type { Context } from "hono";
import { record } from "../activity.ts";
import { blockedMinutes, clearFails, recordFail } from "../auth/limiter.ts";
import { hashPassword } from "../auth/password.ts";
import { acceptTotp, checkSecondStep, generateSecret, makeRecoveryCodes, otpauthUri } from "../auth/totp.ts";
import { deleteOtherSessions } from "../auth/sessions.ts";
import { checkNewPassword, checkPassword, checkUsername, findUserById, findUserByName, usernameKey, type UserRow } from "../auth/users.ts";
import { authSessions, users } from "../db/schema.ts";
import { checkBytes, CustomArtError, type CustomExt } from "../enrich/custom-art.ts";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { apiError } from "../http/errors.ts";
import { errorResponses, json } from "../http/schemas.ts";
import { ConflictError, NotFoundError, ValidationError } from "../services/errors.ts";
import { SessionUser, sessionUser } from "./auth.ts";

const TAG = "Profile";
export const MAX_AVATAR_BYTES = 1024 * 1024;
const AVATAR_TYPES: Record<CustomExt, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", avif: "image/avif", gif: "image/gif" };
const EXTS = Object.keys(AVATAR_TYPES) as CustomExt[];

const SessionInfo = z
  .object({
    id: z.string().openapi({ description: "Short handle for this session (not the cookie)." }),
    current: z.boolean().openapi({ description: "This is the session making the request." }),
    createdAt: z.string(),
    expiresAt: z.string(),
    userAgent: z.string().nullable(),
  })
  .openapi("ProfileSession");

const Profile = SessionUser.extend({
  isAdmin: z.boolean(),
  createdAt: z.string(),
  lastLoginAt: z.string().nullable(),
  hasPassword: z.boolean().openapi({ description: "False when the account has no password yet (AUTH_MODE=none)." }),
  totpEnabled: z.boolean().openapi({ description: "Two-step sign-in is on for this account." }),
  recoveryCodesLeft: z.number().int().openapi({ description: "Unused recovery codes (0 when two-step sign-in is off)." }),
  oidc: z.object({ issuer: z.string(), email: z.string().nullable() }).nullable().openapi({ description: "The single sign-on account linked to this account, or null." }),
  sessions: z.array(SessionInfo),
}).openapi("Profile");

const avatarDir = (dataDir: string) => path.join(dataDir, "profile");

async function removeAvatarFiles(dataDir: string, userId: number) {
  for (const ext of EXTS) await rm(path.join(avatarDir(dataDir), `avatar-${userId}.${ext}`), { force: true });
}

export function registerProfileRoutes(app: OpenAPIHono<AppEnv>) {
  async function me(c: Context<AppEnv>): Promise<UserRow> {
    const { db } = c.get("deps");
    const { userId } = c.get("auth");
    const u = userId != null ? await findUserById(db, userId) : null;
    if (!u) throw new NotFoundError("There's no account for this request.");
    return u;
  }

  async function view(c: Context<AppEnv>, u: UserRow) {
    const { db, env } = c.get("deps");
    const auth = c.get("auth");
    const rows = await db.select().from(authSessions).where(eq(authSessions.userId, u.id)).orderBy(desc(authSessions.createdAt));
    return {
      ...sessionUser(u, env.BASE_PATH),
      isAdmin: u.isAdmin,
      createdAt: u.createdAt.toISOString(),
      lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
      hasPassword: u.passwordHash != null,
      totpEnabled: u.totpEnabledAt != null,
      recoveryCodesLeft: u.totpEnabledAt != null ? (u.recoveryCodes?.length ?? 0) : 0,
      oidc: u.oidcSubject && u.oidcIssuer ? { issuer: u.oidcIssuer, email: u.oidcEmail } : null,
      sessions: rows.map((s) => ({
        id: createHash("sha256").update(s.id).digest("hex").slice(0, 12),
        current: s.id === auth.sessionId,
        createdAt: s.createdAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
        userAgent: s.userAgent,
      })),
    };
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/profile",
      tags: [TAG],
      summary: "Your profile and active sessions",
      responses: { 200: json(Profile), 401: errorResponses[401] },
    }),
    async (c) => c.json(await view(c as never, await me(c)), 200),
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/profile",
      tags: [TAG],
      summary: "Change your display name or username",
      description: "Usernames are unique ignoring upper and lower case.",
      request: {
        body: {
          content: {
            "application/json": {
              schema: z.object({ displayName: z.string().trim().min(1, "Enter a display name.").max(40, "Use 40 characters or fewer for the display name.").optional(), username: z.string().max(100).optional() }),
            },
          },
        },
      },
      responses: { 200: json(Profile), 400: errorResponses[400], 401: errorResponses[401], 409: errorResponses[409] },
    }),
    async (c) => {
      const { db } = c.get("deps");
      const u = await me(c);
      const body = c.req.valid("json");
      const set: Partial<typeof users.$inferInsert> = {};
      const notes: string[] = [];
      if (body.displayName !== undefined && body.displayName !== u.displayName) {
        set.displayName = body.displayName;
        notes.push(`display name to "${body.displayName}"`);
      }
      if (body.username !== undefined && body.username.trim() !== u.username) {
        const name = checkUsername(body.username);
        const other = await findUserByName(db, name);
        if (other && other.id !== u.id) throw new ConflictError("That username is already taken.");
        set.username = name;
        set.usernameKey = usernameKey(name);
        notes.push(`username to "${name}"`);
      }
      if (notes.length === 0) return c.json(await view(c as never, u), 200);
      try {
        await db.transaction(async (tx) => {
          await tx.update(users).set(set).where(eq(users.id, u.id));
          await record(tx, { action: "profile.update", summary: `Changed your ${notes.join(" and ")}`, undo: null, source: sourceOf(c.get("auth")) });
        });
      } catch (e) {
        if (/users_username_key_idx|unique/i.test((e as Error).message)) throw new ConflictError("That username is already taken.");
        throw e;
      }
      return c.json(await view(c as never, (await findUserById(db, u.id))!), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/profile/password",
      tags: [TAG],
      summary: "Change your password",
      description: "Needs the current password. Signs out every other device. Passwords are at least 8 characters.",
      request: { body: { content: { "application/json": { schema: z.object({ currentPassword: z.string().min(1, "Enter your current password.").max(1000), newPassword: z.string().max(1000) }) } } } },
      responses: { 200: json(z.object({ ok: z.literal(true), signedOut: z.number().int() })), 400: errorResponses[400], 401: errorResponses[401], 429: errorResponses[400] },
    }),
    async (c) => {
      const { db, env } = c.get("deps");
      if (env.AUTH_MODE === "none") throw new ValidationError("Sign-in is turned off (AUTH_MODE=none), so there's no password to change.");
      const u = await me(c);
      const key = `pw:${u.id}`;
      const wait = blockedMinutes(key);
      if (wait > 0) return c.json(apiError("rate_limited", `Too many wrong attempts. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`), 429);
      const { currentPassword, newPassword } = c.req.valid("json");
      if (!(await checkPassword(u, currentPassword))) {
        recordFail(key);
        throw new ValidationError("Your current password isn't right.");
      }
      clearFails(key);
      checkNewPassword(newPassword);
      const hash = await hashPassword(newPassword);
      const sessionId = c.get("auth").sessionId ?? null;
      let signedOut = 0;
      await db.transaction(async (tx) => {
        await tx.update(users).set({ passwordHash: hash }).where(eq(users.id, u.id));
        signedOut = await deleteOtherSessions(tx, u.id, sessionId);
        await record(tx, { action: "profile.password", summary: "Changed your password", undo: null, source: sourceOf(c.get("auth")) });
      });
      return c.json({ ok: true as const, signedOut }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/profile/oidc/unlink",
      tags: [TAG],
      summary: "Unlink your single sign-on account",
      description: "Needs your current password, so an account with no password can't be left with no way in.",
      request: { body: { content: { "application/json": { schema: z.object({ currentPassword: z.string().min(1, "Enter your current password.").max(1000) }) } } } },
      responses: { 200: json(z.object({ ok: z.literal(true) })), 400: errorResponses[400], 429: errorResponses[400] },
    }),
    async (c) => {
      const { db, env } = c.get("deps");
      if (env.AUTH_MODE === "none") throw new ValidationError("Sign-in is turned off (AUTH_MODE=none).");
      const u = await me(c);
      if (!u.oidcSubject) throw new ValidationError("No single sign-on account is linked.");
      const key = `pw:${u.id}`;
      const wait = blockedMinutes(key);
      if (wait > 0) return c.json(apiError("rate_limited", `Too many wrong attempts. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`), 429);
      if (!(await checkPassword(u, c.req.valid("json").currentPassword))) {
        recordFail(key);
        throw new ValidationError("Your current password isn't right.");
      }
      clearFails(key);
      await db.transaction(async (tx) => {
        await tx.update(users).set({ oidcIssuer: null, oidcSubject: null, oidcEmail: null }).where(eq(users.id, u.id));
        await record(tx, { action: "profile.oidc-unlink", summary: "Unlinked single sign-on", undo: null, source: sourceOf(c.get("auth")) });
      });
      return c.json({ ok: true as const }, 200);
    },
  );

  // ---- Two-step sign-in (TOTP). Needs a password sign-in; the secret and recovery codes never leave the server except at setup. ----

  /** Counts wrong codes per account (shared with the sign-in screen); returns a 429 body when blocked. */
  const totpBlocked = (userId: number) => {
    const wait = blockedMinutes(`totp:${userId}`);
    return wait > 0 ? apiError("rate_limited", `Too many wrong attempts. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`) : null;
  };
  const needPasswordMode = (c: Context<AppEnv>) => {
    if (c.get("deps").env.AUTH_MODE === "none") throw new ValidationError("Sign-in is turned off (AUTH_MODE=none), so two-step sign-in isn't available.");
  };
  const CodeBody = z.object({ code: z.string().min(1, "Enter the code.").max(50) });
  const Done = json(z.object({ ok: z.literal(true) }));
  const Codes = json(z.object({ ok: z.literal(true), recoveryCodes: z.array(z.string()) }));

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/profile/totp/setup",
      tags: [TAG],
      summary: "Start setting up two-step sign-in",
      description: "Makes a new secret (not active yet) and returns it with the otpauth address for a QR code. Turn it on with /api/profile/totp/enable and a code from the app. Bearer API tokens can't use this.",
      responses: { 200: json(z.object({ secret: z.string(), uri: z.string() })), 400: errorResponses[400], 401: errorResponses[401], 409: errorResponses[409] },
    }),
    async (c) => {
      const { db } = c.get("deps");
      needPasswordMode(c);
      const u = await me(c);
      if (c.get("auth").via !== "session") throw new ValidationError("Set up two-step sign-in from a signed-in browser.");
      if (u.totpEnabledAt) throw new ConflictError("Two-step sign-in is already on. Turn it off first to set it up again.");
      const secret = generateSecret();
      await db.update(users).set({ totpSecret: secret }).where(eq(users.id, u.id));
      return c.json({ secret, uri: otpauthUri(secret, u.username) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/profile/totp/enable",
      tags: [TAG],
      summary: "Turn on two-step sign-in with a code from the app",
      description: "Returns ten recovery codes. They're shown only this once.",
      request: { body: { content: { "application/json": { schema: CodeBody } } } },
      responses: { 200: Codes, 400: errorResponses[400], 401: errorResponses[401], 429: errorResponses[400] },
    }),
    async (c) => {
      const { db } = c.get("deps");
      needPasswordMode(c);
      const u = await me(c);
      if (u.totpEnabledAt) throw new ValidationError("Two-step sign-in is already on.");
      if (!u.totpSecret) throw new ValidationError("Start the setup first.");
      const blocked = totpBlocked(u.id);
      if (blocked) return c.json(blocked, 429);
      if (!(await acceptTotp(db, u, c.req.valid("json").code))) {
        recordFail(`totp:${u.id}`);
        throw new ValidationError("That code isn't right. Check the code in your app and that your device's clock is correct.");
      }
      clearFails(`totp:${u.id}`);
      const { codes, hashes } = makeRecoveryCodes();
      await db.transaction(async (tx) => {
        await tx.update(users).set({ totpEnabledAt: new Date(), recoveryCodes: hashes }).where(eq(users.id, u.id));
        await record(tx, { action: "profile.totp", summary: "Turned on two-step sign-in", undo: null, source: sourceOf(c.get("auth")) });
      });
      return c.json({ ok: true as const, recoveryCodes: codes }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/profile/totp/disable",
      tags: [TAG],
      summary: "Turn off two-step sign-in",
      description: "Needs your password and a current code (or a recovery code).",
      request: { body: { content: { "application/json": { schema: CodeBody.extend({ currentPassword: z.string().min(1, "Enter your current password.").max(1000) }) } } } },
      responses: { 200: Done, 400: errorResponses[400], 401: errorResponses[401], 429: errorResponses[400] },
    }),
    async (c) => {
      const { db } = c.get("deps");
      needPasswordMode(c);
      const u = await me(c);
      if (!u.totpEnabledAt) throw new ValidationError("Two-step sign-in isn't on.");
      const blocked = totpBlocked(u.id);
      if (blocked) return c.json(blocked, 429);
      const pwKey = `pw:${u.id}`;
      const pwWait = blockedMinutes(pwKey);
      if (pwWait > 0) return c.json(apiError("rate_limited", `Too many wrong attempts. Try again in ${pwWait} minute${pwWait === 1 ? "" : "s"}.`), 429);
      const body = c.req.valid("json");
      // The code is only checked (and so only used up) once the password is right; one generic message covers either being wrong.
      const pwOk = await checkPassword(u, body.currentPassword);
      const codeOk = pwOk && (await checkSecondStep(db, u, body.code, { allowRecovery: true }));
      if (!pwOk || !codeOk) {
        recordFail(`totp:${u.id}`);
        if (!pwOk) recordFail(pwKey);
        throw new ValidationError("Your password or code isn't right.");
      }
      clearFails(`totp:${u.id}`);
      clearFails(pwKey);
      await db.transaction(async (tx) => {
        await tx.update(users).set({ totpSecret: null, totpEnabledAt: null, recoveryCodes: null, lastTotpStep: null }).where(eq(users.id, u.id));
        await record(tx, { action: "profile.totp", summary: "Turned off two-step sign-in", undo: null, source: sourceOf(c.get("auth")) });
      });
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/profile/totp/recovery-codes",
      tags: [TAG],
      summary: "Make ten new recovery codes",
      description: "Needs a current code from the app (a recovery code won't do). The old codes stop working.",
      request: { body: { content: { "application/json": { schema: CodeBody } } } },
      responses: { 200: Codes, 400: errorResponses[400], 401: errorResponses[401], 429: errorResponses[400] },
    }),
    async (c) => {
      const { db } = c.get("deps");
      needPasswordMode(c);
      const u = await me(c);
      if (!u.totpEnabledAt) throw new ValidationError("Two-step sign-in isn't on.");
      const blocked = totpBlocked(u.id);
      if (blocked) return c.json(blocked, 429);
      if (!(await checkSecondStep(db, u, c.req.valid("json").code, { allowRecovery: false }))) {
        recordFail(`totp:${u.id}`);
        throw new ValidationError("That code isn't right.");
      }
      clearFails(`totp:${u.id}`);
      const { codes, hashes } = makeRecoveryCodes();
      await db.transaction(async (tx) => {
        await tx.update(users).set({ recoveryCodes: hashes }).where(eq(users.id, u.id));
        await record(tx, { action: "profile.totp", summary: "Made new recovery codes", undo: null, source: sourceOf(c.get("auth")) });
      });
      return c.json({ ok: true as const, recoveryCodes: codes }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/profile/sessions/sign-out-others",
      tags: [TAG],
      summary: "Sign out every other device",
      responses: { 200: json(z.object({ ok: z.literal(true), signedOut: z.number().int() })), 401: errorResponses[401] },
    }),
    async (c) => {
      const { db } = c.get("deps");
      const u = await me(c);
      const signedOut = await deleteOtherSessions(db, u.id, c.get("auth").sessionId ?? null);
      if (signedOut > 0) await record(db, { action: "profile.sessions", summary: `Signed out ${signedOut} other device${signedOut === 1 ? "" : "s"}`, undo: null, source: sourceOf(c.get("auth")) });
      return c.json({ ok: true as const, signedOut }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/profile/avatar",
      tags: [TAG],
      summary: "Set your avatar",
      description: "Send the picture as multipart/form-data (field \"file\") or a raw image/* body. JPEG, PNG, WebP, AVIF or GIF, checked by content, at most 1 MB (the app shrinks it to a small square first).",
      responses: { 200: json(Profile), 400: errorResponses[400], 401: errorResponses[401] },
    }),
    async (c) => {
      const { db, env } = c.get("deps");
      const u = await me(c);
      const ct = (c.req.header("content-type") ?? "").toLowerCase();
      let img: { bytes: Uint8Array; ext: CustomExt };
      try {
        let bytes: Uint8Array;
        if (ct.includes("multipart/form-data")) {
          const file = (await c.req.formData().catch(() => null))?.get("file");
          if (!(file instanceof File)) throw new CustomArtError("Choose an image file to upload.");
          if (file.size > MAX_AVATAR_BYTES) throw new CustomArtError("That picture is larger than 1 MB. Use a smaller one.");
          bytes = new Uint8Array(await file.arrayBuffer());
        } else if (ct.startsWith("image/")) {
          bytes = new Uint8Array(await c.req.arrayBuffer());
        } else throw new CustomArtError("Send the picture as an image file.");
        if (bytes.byteLength > MAX_AVATAR_BYTES) throw new CustomArtError("That picture is larger than 1 MB. Use a smaller one.");
        img = checkBytes(bytes);
      } catch (e) {
        if (e instanceof CustomArtError) throw new ValidationError(e.message);
        throw e;
      }
      const dir = avatarDir(env.DATA_DIR);
      await mkdir(dir, { recursive: true });
      await removeAvatarFiles(env.DATA_DIR, u.id);
      const name = `avatar-${u.id}.${img.ext}`;
      const tmp = path.join(dir, `${name}.${process.pid}.tmp`);
      await writeFile(tmp, img.bytes);
      await rename(tmp, path.join(dir, name));
      await db.transaction(async (tx) => {
        await tx.update(users).set({ avatarPath: name }).where(eq(users.id, u.id));
        await record(tx, { action: "profile.avatar", summary: "Changed your avatar", undo: null, source: sourceOf(c.get("auth")) });
      });
      return c.json(await view(c as never, (await findUserById(db, u.id))!), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/profile/avatar",
      tags: [TAG],
      summary: "Remove your avatar",
      responses: { 200: json(Profile), 401: errorResponses[401] },
    }),
    async (c) => {
      const { db, env } = c.get("deps");
      const u = await me(c);
      if (u.avatarPath) {
        await removeAvatarFiles(env.DATA_DIR, u.id);
        await db.transaction(async (tx) => {
          await tx.update(users).set({ avatarPath: null }).where(eq(users.id, u.id));
          await record(tx, { action: "profile.avatar", summary: "Removed your avatar", undo: null, source: sourceOf(c.get("auth")) });
        });
      }
      return c.json(await view(c as never, (await findUserById(db, u.id))!), 200);
    },
  );

  app.get("/api/profile/avatar", async (c) => {
    const { env } = c.get("deps");
    const u = await me(c);
    if (!u.avatarPath) return c.json(apiError("not_found", "No avatar set."), 404);
    const file = path.join(avatarDir(env.DATA_DIR), path.basename(u.avatarPath));
    try {
      await access(file);
    } catch {
      return c.json(apiError("not_found", "No avatar set."), 404);
    }
    const ext = path.extname(file).slice(1) as CustomExt;
    return new Response(new Uint8Array(await readFile(file)), {
      headers: { "content-type": AVATAR_TYPES[ext] ?? "application/octet-stream", "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff" },
    });
  });
}
