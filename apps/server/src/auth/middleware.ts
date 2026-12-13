import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { apiError } from "../http/errors.ts";
import type { AppEnv } from "../http/context.ts";
import { safeEqual } from "./password.ts";
import { validateSession } from "./sessions.ts";

export const SESSION_COOKIE = "gt_session";
/** Header the web UI sends on every request; cross-site forms can't set it (CSRF guard for cookie auth). */
export const CLIENT_HEADER = "x-gt-client";

/** API paths reachable without signing in. */
const PUBLIC_API = new Set(["/api/auth/login", "/api/auth/status", "/api/openapi.json"]);
const isPublic = (path: string) => PUBLIC_API.has(path) || path === "/api/docs" || path.startsWith("/api/docs/");

/**
 * Guards /api/*:
 *  - AUTH_MODE=none: everything is open (LAN-only setup).
 *  - otherwise: a valid `Authorization: Bearer <API_TOKEN>` (Hermes) or a session cookie from /api/auth/login.
 *    Cookie-authenticated writes must carry the x-gt-client header.
 */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const { env, db } = c.get("deps");
  const path = c.req.path.slice(env.BASE_PATH.length) || "/";
  if (env.AUTH_MODE === "none") {
    c.set("auth", { via: "none" });
    return next();
  }
  if (isPublic(path)) {
    c.set("auth", { via: "none" });
    return next();
  }
  const header = c.req.header("authorization");
  if (header?.toLowerCase().startsWith("bearer ")) {
    const token = header.slice(7).trim();
    if (env.API_TOKEN && safeEqual(token, env.API_TOKEN)) {
      c.set("auth", { via: "token" });
      return next();
    }
    return c.json(apiError("unauthorized", "That API token isn't valid. Check API_TOKEN in the server's .env."), 401);
  }
  const cookie = getCookie(c, SESSION_COOKIE);
  const sessionId = cookie ? await validateSession(db, cookie, env.SESSION_DAYS) : null;
  if (!sessionId) return c.json(apiError("unauthorized", "Sign in to continue."), 401);
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method) && !c.req.header(CLIENT_HEADER)) {
    return c.json(apiError("forbidden", "This request is missing the x-gt-client header. API clients should use a bearer token."), 403);
  }
  c.set("auth", { via: "session", sessionId });
  return next();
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
