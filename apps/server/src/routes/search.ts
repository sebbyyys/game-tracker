import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { AppEnv } from "../http/context.ts";
import { errorResponses, json } from "../http/schemas.ts";
import * as schema from "../db/schema.ts";

const { achievements, playthroughs, games } = schema;
const LIMIT = 8;

const Hit = z.object({ gameId: z.number().int(), gameTitle: z.string(), name: z.string() });
const SearchExtrasModel = z
  .object({
    achievements: z.array(Hit.extend({ id: z.number().int() })),
    runs: z.array(Hit.extend({ playthroughId: z.number().int() })),
  })
  .openapi("SearchExtras");

/** The text with LIKE wildcards and the escape character made literal. */
const likeOf = (q: string) => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

export function registerSearchRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/search/extras",
      tags: ["Search"],
      summary: "Find achievements and named runs",
      description: "What the search box finds besides games: achievements by name and runs you gave a name (not the default \"Run 2\"), up to 8 of each. Games of deleted games are left out.",
      request: { query: z.object({ q: z.string().trim().min(2).max(100).openapi({ param: { name: "q", in: "query" }, description: "Text in the name (case-insensitive)." }) }) },
      responses: { 200: json(SearchExtrasModel), 400: errorResponses[400], 401: errorResponses[401] },
    }),
    async (c) => {
      const { db } = c.get("deps");
      const like = likeOf(c.req.valid("query").q);
      const [ach, runs] = await Promise.all([
        db
          .select({ id: achievements.id, gameId: achievements.gameId, gameTitle: games.title, name: achievements.name })
          .from(achievements)
          .innerJoin(games, eq(games.id, achievements.gameId))
          .where(and(isNull(games.deletedAt), sql`${achievements.name} ilike ${like}`))
          // Unlocked first, then by name: what you have earned is what you are most likely looking for.
          .orderBy(desc(isNotNull(achievements.unlockedOn)), asc(achievements.name), asc(achievements.id))
          .limit(LIMIT),
        db
          .select({ playthroughId: playthroughs.id, gameId: playthroughs.gameId, gameTitle: games.title, name: playthroughs.name })
          .from(playthroughs)
          .innerJoin(games, eq(games.id, playthroughs.gameId))
          .where(and(isNull(games.deletedAt), isNotNull(playthroughs.name), sql`${playthroughs.name} ilike ${like}`))
          .orderBy(asc(playthroughs.name), asc(playthroughs.id))
          .limit(LIMIT),
      ]);
      return c.json({ achievements: ach, runs: runs.map((r) => ({ ...r, name: r.name! })) }, 200);
    },
  );
}
