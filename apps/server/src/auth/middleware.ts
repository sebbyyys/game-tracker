import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { apiError } from "../http/errors.ts";
import type { AppEnv } from "../http/context.ts";
import { runAs } from "./context.ts";
import { safeEqual } from "./password.ts";
import { validateSession } from "./sessions.ts";
import { ensureUsers, primaryUser } from "./users.ts";

export const SESSION_COOKIE = "gt_session";
/** Header the web UI sends on every request; cross-site forms can't set it (CSRF guard for cookie auth). */
export const CLIENT_HEADER = "x-gt-client";

/** API paths reachable without signing in. */
const PUBLIC_API = new Set(["/api/auth/login", "/api/auth/login/code", "/api/auth/status", "/api/auth/oidc/login", "/api/auth/oidc/callback", "/api/openapi.json"]);
const isPublic = (path: string) => PUBLIC_API.has(path) || path === "/api/docs" || path.startsWith("/api/docs/");
/**
 * The calendar feed: a calendar app can't sign in, so the key in the address is checked by the route instead. Only reading,
 * and only a path of exactly this shape; anything else under /api/calendar still needs sign-in.
 */
const FEED_PATH = /^\/api\/calendar\/feed\/[A-Za-z0-9_-]{43}\.ics$/;

export function hasValidToken(c: Context<AppEnv>, apiToken: string | undefined): boolean {
  const header = c.req.header("authorization");
  if (!header?.toLowerCase().startsWith("bearer ") || !apiToken) return false;
  return safeEqual(header.slice(7).trim(), apiToken);
}

/**
 * Guards /api/*:
 *  - GET and HEAD of the calendar feed: open in every mode, as nobody (no account, cookies and tokens ignored).
 *  - AUTH_MODE=none: no sign-in, but writes still need the x-gt-client header or a valid bearer API_TOKEN (CSRF guard).
 *  - otherwise: a valid `Authorization: Bearer <API_TOKEN>` (Hermes) or a session cookie from /api/auth/login.
 *    Cookie-authenticated writes must carry the x-gt-client header.
 */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const { env, db } = c.get("deps");
  const path = c.req.path.slice(env.BASE_PATH.length) || "/";
  if ((c.req.method === "GET" || c.req.method === "HEAD") && FEED_PATH.test(path)) {
    c.set("auth", { via: "none" });
    return next();
  }
  if (env.AUTH_MODE === "none") {
    // No sign-in, but a website the user visits must not be able to write: a cross-site form post can't set x-gt-client.
    if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method) && !c.req.header(CLIENT_HEADER) && !hasValidToken(c, env.API_TOKEN)) {
      return c.json(apiError("forbidden", "This request is missing the x-gt-client header. API clients should use a bearer token."), 403);
    }
    await ensureUsers(db, env);
    const me = await primaryUser(db);
    c.set("auth", { via: "none", userId: me?.id });
    return runAs(me?.id ?? null, next);
  }
  if (isPublic(path)) {
    c.set("auth", { via: "none" });
    return next();
  }
  const header = c.req.header("authorization");
  if (header?.toLowerCase().startsWith("bearer ")) {
    const token = header.slice(7).trim();
    if (env.API_TOKEN && safeEqual(token, env.API_TOKEN)) {
      // The token acts as the first admin (for the profile); its changes are logged as "api", not as a person.
      await ensureUsers(db, env);
      c.set("auth", { via: "token", userId: (await primaryUser(db))?.id });
      return runAs(null, next);
    }
    return c.json(apiError("unauthorized", "That API token isn't valid. Check API_TOKEN in the server's .env."), 401);
  }
  const cookie = getCookie(c, SESSION_COOKIE);
  const session = cookie ? await validateSession(db, cookie, env.SESSION_DAYS) : null;
  if (!session) return c.json(apiError("unauthorized", "Sign in to continue."), 401);
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method) && !c.req.header(CLIENT_HEADER)) {
    return c.json(apiError("forbidden", "This request is missing the x-gt-client header. API clients should use a bearer token."), 403);
  }
  c.set("auth", { via: "session", sessionId: session.id, userId: session.userId });
  return runAs(session.userId, next);
};

/** Secure cookies when served over HTTPS (directly, or behind a proxy when TRUST_PROXY is set). */
export function isSecureRequest(c: Context<AppEnv>): boolean {
  const { env } = c.get("deps");
  if (env.COOKIE_SECURE !== "auto") return env.COOKIE_SECURE === "true";
  if (env.TRUST_PROXY && c.req.header("x-forwarded-proto")?.split(",")[0]?.trim() === "https") return true;
  return new URL(c.req.url).protocol === "https:";
}

/** Client IP for rate limiting (X-Forwarded-For only when TRUST_PROXY). */
export function clientIp(c: Context<AppEnv>): string {
  const { env } = c.get("deps");
  if (env.TRUST_PROXY) {
    const fwd = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
    if (fwd) return fwd;
  }
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return incoming?.socket?.remoteAddress ?? "unknown";
}
