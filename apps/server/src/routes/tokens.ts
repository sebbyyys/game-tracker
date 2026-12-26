/**
 * Read-only API tokens for dashboards and scripts: list, make and remove them. They belong to the person, so no token may
 * do any of it. How one is checked is in auth/middleware.ts, what it may read in auth/readonly.ts.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, desc, eq } from "drizzle-orm";
import type { Context } from "hono";
import { record } from "../activity.ts";
import { owner as personOf } from "../auth/owner.ts";
import { newReadToken, withoutValues } from "../auth/tokens.ts";
import { apiTokens, users } from "../db/schema.ts";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { errorResponses, IdParam, json } from "../http/schemas.ts";
import { ConflictError, NotFoundError } from "../services/errors.ts";

const TAG = "Tokens";
const MAX_TOKENS = 20;
const NOT_A_TOKEN = "API tokens can't use this.";

const Token = z
  .object({
    id: z.number().int(),
    name: z.string(),
    hint: z.string().openapi({ description: "The token's last four characters, to tell tokens apart." }),
    createdAt: z.string(),
    lastUsedAt: z.string().nullable().openapi({ description: "To within ten minutes; null when it was never used." }),
  })
  .openapi("ReadToken");
const NewToken = Token.extend({ token: z.string().openapi({ description: "The token itself. It is only in this answer and can't be read again." }) }).openapi("NewReadToken");
const TokenInput = z.object({ name: z.string().trim().min(1).max(40) }).openapi("ReadTokenInput");

const notAToken = { ...errorResponses[401], description: NOT_A_TOKEN };

const toToken = (r: typeof apiTokens.$inferSelect) => ({ id: r.id, name: r.name, hint: r.hint, createdAt: r.createdAt.toISOString(), lastUsedAt: r.lastUsedAt?.toISOString() ?? null });

const owner = (c: Context<AppEnv>) => personOf(c, "The API token can't see or change read-only tokens. Use the app in your browser.");

export function registerTokenRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/tokens",
      tags: [TAG],
      summary: "Your read-only tokens",
      description: `Newest first, without the tokens themselves. ${NOT_A_TOKEN}`,
      responses: { 200: json(z.object({ tokens: z.array(Token) })), 401: errorResponses[401], 403: notAToken },
    }),
    async (c) => {
      const u = await owner(c as never);
      const rows = await c.get("deps").db.select().from(apiTokens).where(eq(apiTokens.userId, u.id)).orderBy(desc(apiTokens.id));
      return c.json({ tokens: rows.map(toToken) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/tokens",
      tags: [TAG],
      summary: "Make a read-only token",
      description: `The answer holds the token, the only time it is shown. At most ${MAX_TOKENS} per account, each with its own name. ${NOT_A_TOKEN}`,
      request: { body: { required: true, content: { "application/json": { schema: TokenInput } } } },
      responses: { 200: json(NewToken), 400: errorResponses[400], 401: errorResponses[401], 403: notAToken, 409: errorResponses[409] },
    }),
    async (c) => {
      const u = await owner(c as never);
      const { name } = c.req.valid("json");
      const { token, tokenHash, hint } = newReadToken();
      const row = await withoutValues("Couldn't save the API token", () =>
        c.get("deps").db.transaction(async (tx) => {
          // One at a time for each account, so the limit and the names hold.
          await tx.select({ id: users.id }).from(users).where(eq(users.id, u.id)).for("update");
          const mine = await tx.select({ name: apiTokens.name }).from(apiTokens).where(eq(apiTokens.userId, u.id));
          const same = mine.find((t) => t.name.toLowerCase() === name.toLowerCase());
          if (same) throw new ConflictError(`You already have a token called ${same.name}.`);
          if (mine.length >= MAX_TOKENS) throw new ConflictError(`You already have ${MAX_TOKENS} tokens. Remove one first.`);
          const [made] = await tx.insert(apiTokens).values({ userId: u.id, name, tokenHash, hint }).returning();
          await record(tx, { action: "token.create", summary: `Made the API token ${name}`, undo: null, source: sourceOf(c.get("auth")) });
          return made!;
        }),
      );
      return c.json({ ...toToken(row), token }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/tokens/{id}",
      tags: [TAG],
      summary: "Remove a read-only token",
      description: `Whatever uses it stops working at once. ${NOT_A_TOKEN}`,
      request: { params: IdParam },
      responses: { 200: json(z.object({ ok: z.literal(true) })), 400: errorResponses[400], 401: errorResponses[401], 403: notAToken, 404: errorResponses[404] },
    }),
    async (c) => {
      const u = await owner(c as never);
      const { id } = c.req.valid("param");
      await c.get("deps").db.transaction(async (tx) => {
        const [gone] = await tx.delete(apiTokens).where(and(eq(apiTokens.id, id), eq(apiTokens.userId, u.id))).returning({ name: apiTokens.name });
        if (!gone) throw new NotFoundError("That token doesn't exist (it may have been removed).");
        await record(tx, { action: "token.remove", summary: `Removed the API token ${gone.name}`, undo: null, source: sourceOf(c.get("auth")) });
      });
      return c.json({ ok: true as const }, 200);
    },
  );
}
