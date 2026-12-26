/**
 * Read-only API tokens (Settings → Account → API and about): "gtr_" and 32 random bytes, shown once. Only its SHA-256 is
 * kept, as for a session. What one may read is in auth/readonly.ts.
 */
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { apiTokens } from "../db/schema.ts";
import { isServiceError } from "../services/errors.ts";
import { digest } from "./sessions.ts";

export const READ_TOKEN = /^gtr_[A-Za-z0-9_-]{43}$/;

export function newReadToken(): { token: string; tokenHash: string; hint: string } {
  const token = `gtr_${randomBytes(32).toString("base64url")}`;
  return { token, tokenHash: digest(token), hint: token.slice(-4) };
}

/** A failed query's error repeats its values, the hash among them, and errors are logged: only the reason goes on. */
export async function withoutValues<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (isServiceError(e)) throw e;
    throw new Error(`${what}: ${((e as Error).cause as Error | undefined)?.message ?? "the database refused it"}`);
  }
}

export interface ReadToken {
  id: number;
  userId: number;
  lastUsedAt: Date | null;
}

export async function findReadToken(db: Db, token: string): Promise<ReadToken | null> {
  const [row] = await withoutValues("Couldn't check the API token", () =>
    db.select({ id: apiTokens.id, userId: apiTokens.userId, lastUsedAt: apiTokens.lastUsedAt }).from(apiTokens).where(eq(apiTokens.tokenHash, digest(token))),
  );
  return row ?? null;
}

/** How fresh "last used" is kept: enough to tell whether a token still is, without a write on every request. */
const USED_EVERY_MS = 10 * 60_000;

/** Never fails the request it belongs to. */
export async function markReadTokenUsed(db: Db, row: ReadToken, now: Date): Promise<void> {
  if (row.lastUsedAt && now.getTime() - row.lastUsedAt.getTime() < USED_EVERY_MS) return;
  try {
    await db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, row.id));
  } catch (e) {
    console.warn(`Couldn't note that API token ${row.id} was used: ${((e as Error).cause as Error | undefined)?.message ?? "the database refused it"}`);
  }
}
