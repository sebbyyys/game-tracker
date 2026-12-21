import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { oidcEnabled, passwordLoginOn } from "../auth/oidc.ts";
import { clearFails, blockedMinutes, recordFail, resetLimiter } from "../auth/limiter.ts";
import { clientIp, isSecureRequest, SESSION_COOKIE } from "../auth/middleware.ts";
import { checkSecondStep, consumeChallenge, createChallenge, failChallenge, peekChallenge, resetChallenges } from "../auth/totp.ts";
import { createSession, deleteSession, validateSession } from "../auth/sessions.ts";
import { checkPassword, ensureUsers, findUserById, findUserByName, primaryUser, usernameKey, type UserRow } from "../auth/users.ts";
import { users } from "../db/schema.ts";
import { eq } from "drizzle-orm";
import type { AppEnv } from "../http/context.ts";
import { apiError } from "../http/errors.ts";
import { errorResponses, json } from "../http/schemas.ts";

export const SessionUser = z
  .object({
    id: z.number().int(),
    username: z.string(),
    displayName: z.string(),
    avatarUrl: z.string().nullable().openapi({ description: "Same-origin address of the avatar picture, or null for none." }),
  })
  .openapi("SessionUser");

const Status = z
  .object({
    authMode: z.enum(["password", "none"]),
    passwordLogin: z.boolean().openapi({ description: "False when the password form is turned off (PASSWORD_LOGIN=off with SSO configured)." }),
    oidc: z.object({ label: z.string() }).nullable().openapi({ description: "Set when SSO is configured: the text of the sign-in button." }),
    signedIn: z.boolean(),
    user: SessionUser.nullable().openapi({ description: "Who is signed in; null when nobody is." }),
    version: z.string(),
  })
  .openapi("AuthStatus");

export function registerAuthRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/auth/status",
      tags: ["Auth"],
      summary: "Whether a login is required and whether this browser is signed in",
      responses: { 200: json(Status) },
    }),
    async (c) => {
      const { env, db, version } = c.get("deps");
      await ensureUsers(db, env);
      let user: UserRow | null = null;
      if (env.AUTH_MODE === "none") user = await primaryUser(db);
      else {
        const cookie = getCookie(c, SESSION_COOKIE);
        const session = cookie ? await validateSession(db, cookie, env.SESSION_DAYS) : null;
        if (session) user = await findUserById(db, session.userId);
      }
      return c.json({ authMode: env.AUTH_MODE, passwordLogin: passwordLoginOn(env), oidc: oidcEnabled(env) && env.AUTH_MODE === "password" ? { label: env.OIDC_LABEL } : null, signedIn: user !== null, user: user ? sessionUser(user, env.BASE_PATH) : null, version }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/auth/login",
      tags: ["Auth"],
      summary: "Sign in with a username and password (sets an httpOnly session cookie)",
      request: { body: { content: { "application/json": { schema: z.object({ username: z.string().min(1, "Enter your username.").max(100), password: z.string().min(1, "Enter the password.").max(1000) }) } } } },
      responses: { 200: json(z.union([z.object({ ok: z.literal(true) }), z.object({ ok: z.literal(false), needsCode: z.literal(true), challenge: z.string() })]).openapi({ description: "ok:true when signed in; needsCode:true with a challenge when the account has two-step sign-in (finish with /api/auth/login/code)." })), 401: errorResponses[401], 403: errorResponses[401], 429: errorResponses[400] },
    }),
    async (c) => {
      const { env, db } = c.get("deps");
      if (env.AUTH_MODE === "none") return c.json({ ok: true as const }, 200);
      if (!passwordLoginOn(env)) return c.json(apiError("forbidden", "Password sign-in is turned off. Use single sign-on."), 403);
      await ensureUsers(db, env);
      const { username, password } = c.req.valid("json");
      const ipKey = `ip:${clientIp(c)}`;
      const nameKey = `user:${usernameKey(username)}`;
      const wait = Math.max(blockedMinutes(ipKey), blockedMinutes(nameKey));
      if (wait > 0) return c.json(apiError("rate_limited", `Too many wrong attempts. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`), 429);
      const user = await findUserByName(db, username);
      if (!user || !(await checkPassword(user, password))) {
        recordFail(ipKey);
        recordFail(nameKey);
        return c.json(apiError("unauthorized", "Wrong username or password."), 401);
      }
      clearFails(ipKey);
      clearFails(nameKey);
      if (user.totpEnabledAt && user.totpSecret) return c.json({ ok: false as const, needsCode: true as const, challenge: createChallenge(user.id) }, 200);
      { await startSession(c, user); return c.json({ ok: true as const }, 200); }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/auth/login/code",
      tags: ["Auth"],
      summary: "Finish a two-step sign-in with the code from your authenticator app, or a recovery code",
      description: "Send the `challenge` that /api/auth/login returned. A challenge lasts 5 minutes, works once and allows 5 tries.",
      request: { body: { content: { "application/json": { schema: z.object({ challenge: z.string().min(1).max(200), code: z.string().min(1, "Enter the code.").max(50) }) } } } },
      responses: { 200: json(z.object({ ok: z.literal(true) })), 401: errorResponses[401], 403: errorResponses[401], 429: errorResponses[400] },
    }),
    async (c) => {
      const { env, db } = c.get("deps");
      if (env.AUTH_MODE === "none") return c.json({ ok: true as const }, 200);
      if (!passwordLoginOn(env)) return c.json(apiError("forbidden", "Password sign-in is turned off. Use single sign-on."), 403);
      const { challenge, code } = c.req.valid("json");
      const ipKey = `ip:${clientIp(c)}`;
      const wait = blockedMinutes(ipKey);
      if (wait > 0) return c.json(apiError("rate_limited", `Too many wrong attempts. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`), 429);
      const pending = peekChallenge(challenge);
      if (!pending) return c.json(apiError("unauthorized", "That sign-in has expired. Enter your password again."), 401);
      const userKey = `totp:${pending.userId}`;
      const userWait = blockedMinutes(userKey);
      if (userWait > 0) return c.json(apiError("rate_limited", `Too many wrong attempts. Try again in ${userWait} minute${userWait === 1 ? "" : "s"}.`), 429);
      const user = await findUserById(db, pending.userId);
      if (!user || !user.totpEnabledAt || !(await checkSecondStep(db, user, code, { allowRecovery: true }))) {
        recordFail(ipKey);
        recordFail(userKey);
        failChallenge(challenge);
        return c.json(apiError("unauthorized", "That code isn't right."), 401);
      }
      consumeChallenge(challenge);
      clearFails(userKey);
      { await startSession(c, user); return c.json({ ok: true as const }, 200); }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/auth/logout",
      tags: ["Auth"],
      summary: "Sign out this browser",
      responses: { 200: json(z.object({ ok: z.literal(true) })) },
    }),
    async (c) => {
      const { env, db } = c.get("deps");
      const cookie = getCookie(c, SESSION_COOKIE);
      if (cookie) await deleteSession(db, cookie);
      deleteCookie(c, SESSION_COOKIE, { path: env.BASE_PATH || "/" });
      return c.json({ ok: true as const }, 200);
    },
  );
}

/** Records the sign-in, creates a session and sets its cookie. Shared by the password, two-step and SSO sign-ins. */
export async function startSession(c: Context<AppEnv>, user: UserRow) {
  const { env, db } = c.get("deps");
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
  const { token, expiresAt } = await createSession(db, env.SESSION_DAYS, c.req.header("user-agent") ?? null, user.id);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: isSecureRequest(c),
    path: env.BASE_PATH || "/",
    expires: expiresAt,
  });
}

/** Test helper: clear the limiter between tests. */
export const resetLoginLimiter = () => {
  resetLimiter();
  resetChallenges();
};

/** How a user is shown to the browser. */
export function sessionUser(u: UserRow, basePath: string) {
  return { id: u.id, username: u.username, displayName: u.displayName, avatarUrl: u.avatarPath ? `${basePath}/api/profile/avatar?v=${u.updatedAt.getTime()}` : null };
}
