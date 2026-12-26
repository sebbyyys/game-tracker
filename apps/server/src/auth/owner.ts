import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../http/context.ts";
import { NotFoundError } from "../services/errors.ts";
import { hasValidToken } from "./middleware.ts";
import { findUserById, type UserRow } from "./users.ts";

/**
 * The account asking, for things that belong to the person: signed in, or anyone at all with AUTH_MODE=none. Never an API
 * token, which stands for a script; `refused` is what it is told.
 */
export async function owner(c: Context<AppEnv>, refused: string): Promise<UserRow> {
  const { db, env } = c.get("deps");
  const auth = c.get("auth");
  // With AUTH_MODE=none a token isn't needed to get in, so the header is looked at too.
  if (auth.via === "token" || auth.via === "readonly" || hasValidToken(c, env.API_TOKEN)) throw new HTTPException(403, { message: refused });
  const u = auth.userId != null ? await findUserById(db, auth.userId) : null;
  if (!u) throw new NotFoundError("There's no account for this request.");
  return u;
}
