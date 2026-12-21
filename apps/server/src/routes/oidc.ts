import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { and, eq, isNull } from "drizzle-orm";
import { blockedMinutes, recordFail } from "../auth/limiter.ts";
import { clientIp, isSecureRequest } from "../auth/middleware.ts";
import { claimEmail, getConfiguration, oidc, OIDC_CALLBACK_PATH, OIDC_COOKIE, OIDC_PENDING_MS, oidcEnabled, startPending, takePending, verifyIdToken, whyRefused, type Claims } from "../auth/oidc.ts";
import { ensureUsers, primaryUser, type UserRow } from "../auth/users.ts";
import { users } from "../db/schema.ts";
import type { AppEnv } from "../http/context.ts";
import { startSession } from "./auth.ts";

/** Where this app is reachable from the browser (for the callback address the provider redirects to). */
function redirectUrl(c: Context<AppEnv>): string {
  const { env } = c.get("deps");
  if (env.OIDC_REDIRECT_URL) return env.OIDC_REDIRECT_URL;
  let origin = env.APP_URL ? new URL(env.APP_URL).origin : new URL(c.req.url).origin;
  if (!env.APP_URL && env.TRUST_PROXY) {
    const proto = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim();
    const host = c.req.header("x-forwarded-host")?.split(",")[0]?.trim();
    if (host && (proto === "https" || proto === "http")) origin = `${proto}://${host}`;
  }
  return `${origin}${env.BASE_PATH}${OIDC_CALLBACK_PATH}`;
}

export function registerOidcRoutes(app: OpenAPIHono<AppEnv>) {
  const cookiePath = (c: Context<AppEnv>) => `${c.get("deps").env.BASE_PATH}/api/auth/oidc`;
  /** Back to the app. The login page shows a generic message for ?sso=failed; the reason only goes to the log. */
  const back = (c: Context<AppEnv>, failed: string | null) => {
    const { env } = c.get("deps");
    if (failed) console.warn(`SSO sign-in refused: ${failed}`);
    deleteCookie(c, OIDC_COOKIE, { path: cookiePath(c) });
    return c.redirect(`${env.BASE_PATH}/${failed ? "?sso=failed" : ""}`, 302);
  };

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/auth/oidc/login",
      tags: ["Auth"],
      summary: "Start single sign-on (redirects to your identity provider)",
      responses: { 302: { description: "Redirect to the provider" } },
    }),
    async (c) => {
      const { env } = c.get("deps");
      if (env.AUTH_MODE !== "password" || !oidcEnabled(env)) return back(c, "SSO isn't configured");
      try {
        const config = await getConfiguration(env);
        const { state, nonce, verifier } = startPending();
        const url = oidc.buildAuthorizationUrl(config, {
          redirect_uri: redirectUrl(c),
          scope: env.OIDC_SCOPES,
          state,
          nonce,
          code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
          code_challenge_method: "S256",
        });
        // Ties the callback to this browser, so a link someone else started can't sign you in to their session.
        setCookie(c, OIDC_COOKIE, state, { httpOnly: true, sameSite: "Lax", secure: isSecureRequest(c), path: cookiePath(c), maxAge: OIDC_PENDING_MS / 1000 });
        return c.redirect(url.href, 302);
      } catch (e) {
        return back(c, `couldn't reach the provider: ${(e as Error).message}`);
      }
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/auth/oidc/callback",
      tags: ["Auth"],
      summary: "Where the identity provider sends you back after sign-in",
      responses: { 302: { description: "Redirect to the app" } },
    }),
    async (c) => {
      const { env, db } = c.get("deps");
      if (env.AUTH_MODE !== "password" || !oidcEnabled(env)) return back(c, "SSO isn't configured");
      const ipKey = `ip:${clientIp(c)}`;
      if (blockedMinutes(ipKey) > 0) return back(c, "too many failed attempts from this address");
      const fail = (why: string) => {
        recordFail(ipKey);
        return back(c, why);
      };
      const query = new URL(c.req.url).searchParams;
      const state = query.get("state") ?? "";
      const bound = getCookie(c, OIDC_COOKIE);
      // Take the pending sign-in first so any outcome, good or bad, uses it up.
      const p = state ? takePending(state) : null;
      if (!p) return fail("unknown, used or expired state");
      if (!bound || bound !== state) return fail("the state doesn't match this browser");
      let claims: Claims;
      try {
        const config = await getConfiguration(env);
        const current = new URL(redirectUrl(c));
        current.search = new URL(c.req.url).search;
        const tokens = await oidc.authorizationCodeGrant(config, current, { pkceCodeVerifier: p.verifier, expectedState: state, expectedNonce: p.nonce, idTokenExpected: true });
        if (!tokens.id_token) return fail("the provider sent no ID token");
        await verifyIdToken(config, tokens.id_token, env, p.nonce);
        const idClaims = tokens.claims();
        if (!idClaims?.sub) return fail("the provider sent no ID token");
        claims = idClaims as Claims;
        // Some providers keep email and groups out of the ID token; ask the userinfo endpoint then.
        const missingEmail = claimEmail(claims) == null && env.OIDC_ALLOWED_EMAILS.length > 0;
        const missingGroups = claims.groups === undefined && env.OIDC_ALLOWED_GROUPS.length > 0;
        if ((missingEmail || missingGroups) && config.serverMetadata().userinfo_endpoint) {
          const info = await oidc.fetchUserInfo(config, tokens.access_token, idClaims.sub);
          claims = { ...info, ...claims, email: claims.email ?? info.email, email_verified: claims.email_verified ?? info.email_verified, groups: claims.groups ?? info.groups };
        }
      } catch (e) {
        return fail(`the provider's answer was rejected: ${(e as Error).message}`);
      }
      const refused = whyRefused(env, claims);
      if (refused) return fail(refused);

      await ensureUsers(db, env);
      const issuer = env.OIDC_ISSUER!;
      let user: UserRow | null = (await db.select().from(users).where(and(eq(users.oidcIssuer, issuer), eq(users.oidcSubject, claims.sub))))[0] ?? null;
      if (!user) {
        // First sign-in: this is a single-user app, so the person links to the one account (once, and only while it's unlinked).
        const first = await primaryUser(db);
        if (!first) return fail("there is no account to link to");
        const [linked] = await db
          .update(users)
          .set({ oidcIssuer: issuer, oidcSubject: claims.sub, oidcEmail: claimEmail(claims) })
          .where(and(eq(users.id, first.id), isNull(users.oidcSubject)))
          .returning();
        if (!linked) return fail("the account is already linked to a different SSO user");
        user = linked;
      }
      // SSO skips the two-step code: the provider has already done its own second step.
      await startSession(c, user);
      deleteCookie(c, OIDC_COOKIE, { path: cookiePath(c) });
      return c.redirect(`${env.BASE_PATH}/`, 302);
    },
  );
}
