import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { passwordProvider } from "../auth/password.ts";
import { clientIp, isSecureRequest, SESSION_COOKIE } from "../auth/middleware.ts";
import { createSession, deleteSession, validateSession } from "../auth/sessions.ts";
import type { AppEnv } from "../http/context.ts";
import { apiError } from "../http/errors.ts";
import { errorResponses, json } from "../http/schemas.ts";

/** Simple in-memory limiter: 10 failed sign-ins per IP per 15 minutes (single process, single user). */
const WINDOW_MS = 15 * 60_000;
const MAX_FAILS = 10;
const fails = new Map<string, { count: number; first: number }>();

const Status = z
  .object({
    authMode: z.enum(["password", "none"]),
    signedIn: z.boolean(),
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
      const cookie = getCookie(c, SESSION_COOKIE);
      const signedIn = env.AUTH_MODE === "none" || (!!cookie && (await validateSession(db, cookie, env.SESSION_DAYS)) !== null);
      return c.json({ authMode: env.AUTH_MODE, signedIn, version }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/auth/login",
      tags: ["Auth"],
      summary: "Sign in with the app password (sets an httpOnly session cookie)",
      request: { body: { content: { "application/json": { schema: z.object({ password: z.string().min(1, "Enter the password.") }) } } } },
      responses: { 200: json(z.object({ ok: z.literal(true) })), 401: errorResponses[401], 429: errorResponses[400] },
    }),
    async (c) => {
      const { env, db } = c.get("deps");
      if (env.AUTH_MODE === "none") return c.json({ ok: true as const }, 200);
      const ip = clientIp(c);
      const now = Date.now();
      const f = fails.get(ip);
      if (f && now - f.first < WINDOW_MS && f.count >= MAX_FAILS) {
        const mins = Math.ceil((WINDOW_MS - (now - f.first)) / 60_000);
        return c.json(apiError("rate_limited", `Too many wrong passwords. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`), 429);
      }
      const { password } = c.req.valid("json");
      const provider = passwordProvider({ password: env.APP_PASSWORD, passwordHash: env.APP_PASSWORD_HASH });
      if (!(await provider.verify({ password }))) {
        if (!f || now - f.first >= WINDOW_MS) fails.set(ip, { count: 1, first: now });
        else f.count++;
        return c.json(apiError("unauthorized", "That password isn't right."), 401);
      }
      fails.delete(ip);
      const { token, expiresAt } = await createSession(db, env.SESSION_DAYS, c.req.header("user-agent") ?? null);
      setCookie(c, SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: "Lax",
        secure: isSecureRequest(c),
        path: env.BASE_PATH || "/",
        expires: expiresAt,
      });
      return c.json({ ok: true as const }, 200);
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

/** Test helper: clear the limiter between tests. */
export const resetLoginLimiter = () => fails.clear();
