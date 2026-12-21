/**
 * SSO with OpenID Connect (Pocket ID, Authelia, Authentik, Keycloak): authorization code flow with PKCE, state and nonce.
 * The `openid-client` library does the discovery and the ID token checks (signature via the provider's JWKS, iss, aud, exp, nonce).
 * This file adds what is specific to the app: the single-use pending sign-ins, who is allowed in, and the config.
 */
import { createRemoteJWKSet, jwtVerify } from "jose";
import * as oidc from "openid-client";
import type { Env } from "../env.ts";

export const OIDC_COOKIE = "gt_oidc";
export const OIDC_PENDING_MS = 10 * 60_000;
export const OIDC_CALLBACK_PATH = "/api/auth/oidc/callback";

export const oidcEnabled = (env: Pick<Env, "OIDC_ISSUER" | "OIDC_CLIENT_ID">): boolean => Boolean(env.OIDC_ISSUER && env.OIDC_CLIENT_ID);
/** Password sign-in is only ever turned off while SSO is configured, so a missing OIDC setup can't lock you out of the form. */
export const passwordLoginOn = (env: Pick<Env, "OIDC_ISSUER" | "OIDC_CLIENT_ID" | "PASSWORD_LOGIN">): boolean => env.PASSWORD_LOGIN || !oidcEnabled(env);

// ---- pending sign-ins (in memory: single process, and a restart only costs a retry) ----

interface Pending {
  verifier: string;
  nonce: string;
  expires: number;
}
const pending = new Map<string, Pending>();
const MAX_PENDING = 200;

export function startPending(now = Date.now()): { state: string; nonce: string; verifier: string } {
  for (const [k, v] of pending) if (v.expires <= now) pending.delete(k);
  if (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value!);
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const verifier = oidc.randomPKCECodeVerifier();
  pending.set(state, { verifier, nonce, expires: now + OIDC_PENDING_MS });
  return { state, nonce, verifier };
}

/** Takes a pending sign-in out of the store (so a state works once). Null when unknown, used, or older than 10 minutes. */
export function takePending(state: string, now = Date.now()): { verifier: string; nonce: string } | null {
  const p = pending.get(state);
  pending.delete(state);
  if (!p || p.expires <= now) return null;
  return { verifier: p.verifier, nonce: p.nonce };
}

export const resetOidcPending = () => {
  pending.clear();
  configs.clear();
  jwkSets.clear();
};

// ---- provider config (discovery, cached for an hour) ----

const configs = new Map<string, { at: number; p: Promise<oidc.Configuration> }>();

export function getConfiguration(env: Env, now = Date.now()): Promise<oidc.Configuration> {
  const key = `${env.OIDC_ISSUER}|${env.OIDC_CLIENT_ID}|${env.OIDC_CLIENT_SECRET ?? ""}`;
  const hit = configs.get(key);
  if (hit && now - hit.at < 3_600_000) return hit.p;
  const issuer = new URL(env.OIDC_ISSUER!);
  const p = oidc.discovery(
    issuer,
    env.OIDC_CLIENT_ID!,
    env.OIDC_CLIENT_SECRET ? { client_secret: env.OIDC_CLIENT_SECRET } : undefined,
    env.OIDC_CLIENT_SECRET ? oidc.ClientSecretPost(env.OIDC_CLIENT_SECRET) : oidc.None(),
    // http:// issuers (a provider on the same Docker network) are allowed only when that's what was configured.
    issuer.protocol === "http:" ? { execute: [oidc.allowInsecureRequests] } : undefined,
  );
  configs.set(key, { at: now, p });
  p.catch(() => configs.delete(key));
  return p;
}

export { oidc };

const jwkSets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
const SIGNING_ALGS = ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA"];

/**
 * openid-client trusts an ID token that arrives straight from the token endpoint over TLS and doesn't check its signature
 * (allowed by the OIDC spec). We check it anyway against the provider's published keys: signature, issuer and audience.
 * (Expiry and nonce are checked again here too, so this stands on its own.)
 */
export async function verifyIdToken(config: oidc.Configuration, idToken: string, env: Pick<Env, "OIDC_CLIENT_ID">, nonce: string): Promise<void> {
  const meta = config.serverMetadata();
  if (!meta.jwks_uri) throw new Error("the provider publishes no jwks_uri");
  let keys = jwkSets.get(meta.jwks_uri);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(meta.jwks_uri));
    jwkSets.set(meta.jwks_uri, keys);
  }
  const { payload } = await jwtVerify(idToken, keys, { issuer: meta.issuer, audience: env.OIDC_CLIENT_ID!, algorithms: SIGNING_ALGS });
  if (payload.nonce !== nonce) throw new Error("the ID token's nonce doesn't match");
}

// ---- who may sign in ----

export interface Claims {
  sub: string;
  email?: unknown;
  email_verified?: unknown;
  groups?: unknown;
}

export function claimEmail(c: Claims): string | null {
  return typeof c.email === "string" && c.email.includes("@") ? c.email.trim().toLowerCase() : null;
}
export function claimGroups(c: Claims): string[] {
  if (Array.isArray(c.groups)) return c.groups.filter((g): g is string => typeof g === "string");
  return typeof c.groups === "string" ? [c.groups] : [];
}

/** Null when this person may sign in, else the reason (for the server log only). Needs at least one allow-list. */
export function whyRefused(env: Pick<Env, "OIDC_ALLOWED_EMAILS" | "OIDC_ALLOWED_GROUPS">, c: Claims): string | null {
  const emails = env.OIDC_ALLOWED_EMAILS.map((e) => e.toLowerCase());
  const groups = env.OIDC_ALLOWED_GROUPS;
  if (emails.length === 0 && groups.length === 0) return "neither OIDC_ALLOWED_EMAILS nor OIDC_ALLOWED_GROUPS is set";
  const email = claimEmail(c);
  if (email && c.email_verified !== false && emails.includes(email)) return null;
  if (claimGroups(c).some((g) => groups.includes(g))) return null;
  return `${email ?? "this account"} is in neither the allowed emails nor the allowed groups`;
}

