/**
 * Accounts. One today (username, display name, avatar, password); more can be added later with the CLI.
 * The users table is the source of truth: APP_USERNAME / APP_PASSWORD(_HASH) only create the first account.
 */
import { asc, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import type { Env } from "../env.ts";
import { users } from "../db/schema.ts";
import { ValidationError } from "../services/errors.ts";
import { hashPassword, safeEqual, verifyPasswordHash } from "./password.ts";

export type UserRow = typeof users.$inferSelect;

export const USERNAME_HELP = "Usernames are 3 to 32 letters, numbers, dots, dashes or underscores.";
const USERNAME_RE = /^[A-Za-z0-9._-]{3,32}$/;
export const MIN_PASSWORD = 8;

export const usernameKey = (u: string) => u.trim().toLowerCase();

export function checkUsername(raw: string): string {
  const u = raw.trim();
  if (!USERNAME_RE.test(u)) throw new ValidationError(USERNAME_HELP);
  return u;
}

export function checkNewPassword(p: string): string {
  if (p.length < MIN_PASSWORD) throw new ValidationError(`Use at least ${MIN_PASSWORD} characters for the password.`);
  if (p.length > 200) throw new ValidationError("That password is too long (200 characters at most).");
  return p;
}

export async function findUserByName(db: Db, username: string): Promise<UserRow | null> {
  const [row] = await db.select().from(users).where(eq(users.usernameKey, usernameKey(username)));
  return row ?? null;
}

export async function findUserById(db: Db, id: number): Promise<UserRow | null> {
  const [row] = await db.select().from(users).where(eq(users.id, id));
  return row ?? null;
}

/** The first admin: who the bearer API token and AUTH_MODE=none act as. */
export async function primaryUser(db: Db): Promise<UserRow | null> {
  const [row] = await db.select().from(users).orderBy(asc(users.id)).limit(1);
  return row ?? null;
}

let dummy: Promise<string> | undefined;
/** Verify against a throwaway hash so a wrong username costs the same time as a wrong password. */
export async function burnVerify(password: string): Promise<void> {
  dummy ??= hashPassword("not-a-real-password");
  await verifyPasswordHash(password, await dummy).catch(() => false);
}

/** Check a password for a user row (false when the account has no password yet). */
export async function checkPassword(user: UserRow | null, password: string): Promise<boolean> {
  if (!user?.passwordHash) {
    await burnVerify(password);
    return false;
  }
  return verifyPasswordHash(password, user.passwordHash).catch(() => false);
}

const booted = new WeakMap<Db, Promise<void>>();

/**
 * Makes sure an account exists. With no users yet: creates one from APP_USERNAME and APP_PASSWORD(_HASH)
 * (AUTH_MODE=none needs no password, and gets the display name "Player"). Once users exist the table wins;
 * env passwords are ignored (a log line says so when they no longer match). Safe to call on every request.
 */
export function ensureUsers(db: Db, env: Env, log?: (msg: string) => void): Promise<void> {
  let p = booted.get(db);
  if (!p) {
    p = bootstrap(db, env, log);
    booted.set(db, p);
    p.catch(() => booted.delete(db));
  }
  return p;
}

async function bootstrap(db: Db, env: Env, log?: (msg: string) => void): Promise<void> {
  const first = await primaryUser(db);
  const hasPassword = Boolean(env.APP_PASSWORD_HASH || env.APP_PASSWORD);
  const makeHash = async () => (env.APP_PASSWORD_HASH ? env.APP_PASSWORD_HASH : await hashPassword(env.APP_PASSWORD!));
  if (!first) {
    if (env.AUTH_MODE === "password" && !hasPassword) {
      throw new Error("AUTH_MODE=password needs APP_PASSWORD or APP_PASSWORD_HASH the first time, to create your account. Set one, or set AUTH_MODE=none for a LAN-only setup without a login.");
    }
    const username = checkUsername(env.APP_USERNAME);
    if (env.APP_PASSWORD_HASH) await verifyPasswordHash("x", env.APP_PASSWORD_HASH); // fails early on a malformed hash
    await db
      .insert(users)
      .values({
        username,
        usernameKey: usernameKey(username),
        displayName: env.AUTH_MODE === "none" ? "Player" : username,
        passwordHash: hasPassword ? await makeHash() : null,
        isAdmin: true,
      })
      .onConflictDoNothing();
    if (env.AUTH_MODE === "password") log?.(`Created the account "${username}" from APP_USERNAME and APP_PASSWORD. From now on passwords live in the database: change yours in Settings > Profile.`);
    return;
  }
  if (env.AUTH_MODE === "password" && !first.passwordHash && hasPassword) {
    // An account made while AUTH_MODE=none had no password yet: the env password becomes its password.
    await db.update(users).set({ passwordHash: await makeHash() }).where(eq(users.id, first.id));
    log?.(`The account "${first.username}" had no password; it now uses APP_PASSWORD.`);
    return;
  }
  if (env.AUTH_MODE === "password" && first.passwordHash && hasPassword && log) {
    const same = env.APP_PASSWORD_HASH
      ? safeEqual(env.APP_PASSWORD_HASH, first.passwordHash)
      : await verifyPasswordHash(env.APP_PASSWORD!, first.passwordHash).catch(() => false);
    if (!same) log("APP_PASSWORD / APP_PASSWORD_HASH in the environment is ignored: accounts and passwords now live in the database. Change a password in Settings > Profile, or run the reset-password command.");
  }
}
