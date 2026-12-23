import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { AppEnv } from "../http/context.ts";
import { apiError } from "../http/errors.ts";
import { ErrorSchema, errorResponses, IdParam, json } from "../http/schemas.ts";
import { requireGameRow } from "../services/games.ts";
import { latestNews } from "../services/news.ts";

const { 400: e400, 401: e401, 404: e404 } = errorResponses;
const e503 = { description: "Lookups are off", content: { "application/json": { schema: ErrorSchema } } };
const e502 = { description: "Steam couldn't be reached", content: { "application/json": { schema: ErrorSchema } } };

const NewsItemModel = z
  .object({
    id: z.string(),
    title: z.string(),
    url: z.string().openapi({ description: "Always https on a Steam host." }),
    date: z.string().openapi({ description: "yyyy-mm-dd in the server's time zone.", example: "2026-12-01" }),
    excerpt: z.string().openapi({ description: "Plain text, cut short." }),
  })
  .openapi("NewsItem");

export function registerNewsRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/games/{id}/news",
      tags: ["Games"],
      summary: "A game's latest Steam announcements",
      description: "Up to 5 posts from the game's Steam announcements, newest first, kept in memory for an hour. Empty for a game with no Steam app. Nothing is stored.",
      request: { params: IdParam },
      responses: { 200: json(z.object({ items: z.array(NewsItemModel) })), 400: e400, 401: e401, 404: e404, 502: e502, 503: e503 },
    }),
    async (c) => {
      const deps = c.get("deps");
      if (!deps.env.ENRICH) return c.json(apiError("unavailable", "Outside lookups are turned off on this server (ENRICH=off), so Steam news isn't available."), 503) as never;
      const game = await requireGameRow(deps.db, c.req.valid("param").id);
      if (game.steamAppId == null) return c.json({ items: [] }, 200);
      const items = await latestNews(game.steamAppId, deps.env.TZ, (deps.now?.() ?? new Date()).getTime());
      if (!items) return c.json(apiError("upstream", "Steam's news couldn't be read just now. Try again in a few minutes."), 502) as never;
      return c.json({ items }, 200);
    },
  );
}
