/**
 * Two-step sign-in: TOTP (RFC 6238: HMAC-SHA1, 30-second steps, 6 digits) in plain node crypto, plus single-use recovery codes.
 * Nothing here talks to the database; routes/auth.ts and routes/profile.ts do.
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { users } from "../db/schema.ts";
import type { UserRow } from "./users.ts";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const STEP_SECONDS = 30;
export const DIGITS = 6;

export function base32Encode(buf: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.replace(/[\s=-]/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error("Not a base32 string.");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A fresh 160-bit secret, base32 (32 characters). */
export const generateSecret = () => base32Encode(randomBytes(20));

/** The 6-digit code for a counter (RFC 4226). */
export function hotp(key: Buffer, counter: number, digits = DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", key).update(msg).digest();
  const off = h[h.length - 1]! & 15;
  const bin = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!;
  return String(bin % 10 ** digits).padStart(digits, "0");
}

export const stepAt = (nowMs: number) => Math.floor(nowMs / 1000 / STEP_SECONDS);

export function totpAt(secret: string, nowMs: number): string {
  return hotp(base32Decode(secret), stepAt(nowMs));
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The step a code belongs to (current step ±1 for clock drift), or null when it matches none. Compares every step in constant time. */
export function matchTotp(secret: string, code: string, nowMs = Date.now()): number | null {
  const clean = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(clean)) return null;
  const key = base32Decode(secret);
  const now = stepAt(nowMs);
  let found: number | null = null;
  for (const step of [now - 1, now, now + 1]) {
    if (same(hotp(key, step), clean) && found === null) found = step;
  }
  return found;
}

/** Accepts a TOTP code once: a step at or before the last accepted one is refused (replay). Atomic in the database. */
export async function acceptTotp(db: Db, user: Pick<UserRow, "id" | "totpSecret">, code: string, nowMs = Date.now()): Promise<boolean> {
  if (!user.totpSecret) return false;
  const step = matchTotp(user.totpSecret, code, nowMs);
  if (step === null) return false;
  const rows = await db
    .update(users)
    .set({ lastTotpStep: step })
    .where(and(eq(users.id, user.id), or(isNull(users.lastTotpStep), lt(users.lastTotpStep, step))))
    .returning({ id: users.id });
  return rows.length === 1;
}

export function otpauthUri(secret: string, account: string, issuer = "Game Tracker"): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}

// ---- Recovery codes ----

const RC_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const RECOVERY_COUNT = 10;

/** Upper-case, without spaces or dashes, so "abcde-fghij" and "ABCDEFGHIJ" are the same code. */
export const normalizeRecovery = (s: string) => s.replace(/[\s-]/g, "").toUpperCase();

export const looksLikeRecovery = (s: string) => /^[A-Z0-9]{10}$/.test(normalizeRecovery(s)) && !/^\d{6}$/.test(s.replace(/\s/g, ""));

const hashRecovery = (salt: string, code: string) => createHash("sha256").update(`${salt}:${code}`).digest("base64url");

/** Ten new codes ("ABCDE-FGHJK"), plus the salted hashes to store. The codes are shown once and never stored. */
export function makeRecoveryCodes(): { codes: string[]; hashes: string[] } {
  const codes: string[] = [];
  const hashes: string[] = [];
  for (let i = 0; i < RECOVERY_COUNT; i++) {
    let raw = "";
    for (let j = 0; j < 10; j++) raw += RC_ALPHABET[randomInt(RC_ALPHABET.length)];
    const salt = randomBytes(8).toString("base64url");
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5)}`);
    hashes.push(`${salt}$${hashRecovery(salt, raw)}`);
  }
  return { codes, hashes };
}

/** Index of the stored hash this code matches (every hash is compared, in constant time), or -1. */
export function findRecovery(hashes: string[], code: string): number {
  const raw = normalizeRecovery(code);
  let found = -1;
  hashes.forEach((h, i) => {
    const [salt = "", want = ""] = h.split("$");
    if (same(hashRecovery(salt, raw), want) && found < 0) found = i;
  });
  return found;
}

/** Uses up a recovery code. Only succeeds if the stored list is still the one we read, so two requests can't both spend it. */
export async function spendRecovery(db: Db, user: Pick<UserRow, "id" | "recoveryCodes">, code: string): Promise<boolean> {
  const list = user.recoveryCodes ?? [];
  const i = findRecovery(list, code);
  if (i < 0) return false;
  const rest = list.filter((_, k) => k !== i);
  const rows = await db
    .update(users)
    .set({ recoveryCodes: rest })
    .where(and(eq(users.id, user.id), sql`${users.recoveryCodes} = ${JSON.stringify(list)}::jsonb`))
    .returning({ id: users.id });
  return rows.length === 1;
}

/** A code from the sign-in form or the settings: a 6-digit app code or a recovery code. Fresh user row in, true when accepted. */
export async function checkSecondStep(db: Db, user: UserRow, code: string, opts: { allowRecovery: boolean }): Promise<boolean> {
  if (/^\d{6}$/.test(code.replace(/\s/g, ""))) return acceptTotp(db, user, code);
  if (opts.allowRecovery && looksLikeRecovery(code)) return spendRecovery(db, user, code);
  return false;
}

// ---- Sign-in challenges (after a correct password, before the code) ----

const CHALLENGE_MS = 5 * 60_000;
export const MAX_CHALLENGE_TRIES = 5;
const challenges = new Map<string, { userId: number; expires: number; tries: number }>();

/** A random single-use token bound to a user; held in memory only (a restart just asks the person to sign in again). */
export function createChallenge(userId: number, now = Date.now()): string {
  for (const [k, v] of challenges) if (v.expires <= now) challenges.delete(k);
  const token = randomBytes(24).toString("base64url");
  challenges.set(token, { userId, expires: now + CHALLENGE_MS, tries: 0 });
  return token;
}

/** The user the challenge belongs to, or null when it's unknown or expired. */
export function peekChallenge(token: string, now = Date.now()): { userId: number; tries: number } | null {
  const c = challenges.get(token);
  if (!c) return null;
  if (c.expires <= now) {
    challenges.delete(token);
    return null;
  }
  return { userId: c.userId, tries: c.tries };
}

/** Counts a wrong code; the challenge is dropped after MAX_CHALLENGE_TRIES. */
export function failChallenge(token: string): void {
  const c = challenges.get(token);
  if (!c) return;
  if (++c.tries >= MAX_CHALLENGE_TRIES) challenges.delete(token);
}

export const consumeChallenge = (token: string) => void challenges.delete(token);
export const resetChallenges = () => challenges.clear();
