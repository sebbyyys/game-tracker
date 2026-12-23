import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { AppEnv } from "../http/context.ts";
import { errorResponses, json } from "../http/schemas.ts";
import * as schema from "../db/schema.ts";

const { achievements, playthroughs, games } = schema;
const LIMIT = 8;
const MAX_LIMIT = 200;

const Hit = z.object({ gameId: z.number().int(), gameTitle: z.string(), name: z.string() });
const SearchExtrasModel = z
  .object({
    achievements: z.array(Hit.extend({ id: z.number().int() })),
    runs: z.array(Hit.extend({ playthroughId: z.number().int() })),
    achievementsTotal: z.number().int().openapi({ description: "How many achievements match, also those past the limit." }),
    runsTotal: z.number().int().openapi({ description: "How many runs match, also those past the limit." }),
  })
  .openapi("SearchExtras");

/** The text with LIKE wildcards and the escape character made literal. */
const literal = (q: string) => q.replace(/[\\%_]/g, (m) => `\\${m}`);
/** Every row carries how many matched before the limit cut the list. */
const total = sql<number>`count(*) over()`.mapWith(Number);

export function registerSearchRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/search/extras",
      tags: ["Search"],
      summary: "Find achievements and named runs",
      description: `What the search box finds besides games: achievements by name and runs you gave a name (not the default "Run 2"), up to \`limit\` of each (${LIMIT} unless you ask for more, at most ${MAX_LIMIT}), with the number that match in all. Names that start with the text come first. Games of deleted games are left out.`,
      request: {
        query: z.object({
          q: z.string().trim().min(2).max(100).openapi({ param: { name: "q", in: "query" }, description: "Text in the name (case-insensitive)." }),
          limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(LIMIT).openapi({ param: { name: "limit", in: "query" }, description: "Most rows of each kind to return." }),
        }),
      },
      responses: { 200: json(SearchExtrasModel), 400: errorResponses[400], 401: errorResponses[401] },
    }),
    async (c) => {
      const { db } = c.get("deps");
      const { q, limit } = c.req.valid("query");
      const like = `%${literal(q)}%`;
      const start = `${literal(q)}%`;
      const [ach, runs] = await Promise.all([
        db
          .select({ id: achievements.id, gameId: achievements.gameId, gameTitle: games.title, name: achievements.name, total })
          .from(achievements)
          .innerJoin(games, eq(games.id, achievements.gameId))
          .where(and(isNull(games.deletedAt), sql`${achievements.name} ilike ${like}`))
          // Names that start with the text, then unlocked first: what you have earned is what you are most likely looking for.
          .orderBy(desc(sql`${achievements.name} ilike ${start}`), desc(isNotNull(achievements.unlockedOn)), asc(achievements.name), asc(achievements.id))
          .limit(limit),
        db
          .select({ playthroughId: playthroughs.id, gameId: playthroughs.gameId, gameTitle: games.title, name: playthroughs.name, total })
          .from(playthroughs)
          .innerJoin(games, eq(games.id, playthroughs.gameId))
          .where(and(isNull(games.deletedAt), isNotNull(playthroughs.name), sql`${playthroughs.name} ilike ${like}`))
          .orderBy(desc(sql`${playthroughs.name} ilike ${start}`), asc(playthroughs.name), asc(playthroughs.id))
          .limit(limit),
      ]);
      return c.json(
        {
          achievements: ach.map(({ total: _t, ...a }) => a),
          runs: runs.map(({ total: _t, ...r }) => ({ ...r, name: r.name! })),
          achievementsTotal: ach[0]?.total ?? 0,
          runsTotal: runs[0]?.total ?? 0,
        },
        200,
      );
    },
  );
}
