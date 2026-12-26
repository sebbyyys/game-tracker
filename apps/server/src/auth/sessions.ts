import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt, ne } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { authSessions } from "../db/schema.ts";

/** Sessions (and read-only API tokens) are stored by the SHA-256 of their token, so a database leak doesn't hand out live ones. */
export const digest = (token: string) => createHash("sha256").update(token).digest("base64url");

export async function createSession(db: Db, days: number, userAgent: string | null, userId: number): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + days * 86_400_000);
  await db.insert(authSessions).values({ id: digest(token), expiresAt, userAgent: userAgent?.slice(0, 200) ?? null, userId });
  return { token, expiresAt };
}

/** Returns the session id and its user when the token is valid; slides the expiry when less than half is left. Sessions with no user (from before accounts) are not valid. */
export async function validateSession(db: Db, token: string, days: number): Promise<{ id: string; userId: number } | null> {
  const id = digest(token);
  const now = new Date();
  const [row] = await db.select().from(authSessions).where(and(eq(authSessions.id, id), gt(authSessions.expiresAt, now)));
  if (!row || row.userId == null) return null;
  if (row.expiresAt.getTime() - now.getTime() < (days * 86_400_000) / 2) {
    await db.update(authSessions).set({ expiresAt: new Date(now.getTime() + days * 86_400_000) }).where(eq(authSessions.id, id));
  }
  return { id, userId: row.userId };
}

export async function deleteSession(db: Db, token: string): Promise<void> {
  await db.delete(authSessions).where(eq(authSessions.id, digest(token)));
}

export async function purgeExpiredSessions(db: Db): Promise<void> {
  await db.delete(authSessions).where(lt(authSessions.expiresAt, new Date()));
}

/** Remove every session of a user except `keepId` (all of them when it's null). Returns how many were removed. */
export async function deleteOtherSessions(db: Db, userId: number, keepId: string | null): Promise<number> {
  const rows = await db
    .delete(authSessions)
    .where(keepId ? and(eq(authSessions.userId, userId), ne(authSessions.id, keepId)) : eq(authSessions.userId, userId))
    .returning({ id: authSessions.id });
  return rows.length;
}
