/** Related games: others in your library from the same series or developer (see core/calc/related.ts). */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { ART_KINDS, STATUSES, relatedGames, type ArtKind, type Game } from "@gt/core";
import { isNull } from "drizzle-orm";
import { artPrefsOf } from "../db/mappers.ts";
import { games } from "../db/schema.ts";
import type { AppEnv } from "../http/context.ts";
import { ArtPrefsModel, errorResponses, IdParam, json } from "../http/schemas.ts";
import { NotFoundError } from "../services/errors.ts";

const { 400: e400, 401: e401, 404: e404 } = errorResponses;

const DEFAULT_LIMIT = 6;
const MAX_LIMIT = 500;

const RelatedGameModel = z
  .object({
    id: z.number().int(),
    title: z.string(),
    status: z.enum(STATUSES),
    owned: z.boolean().openapi({ description: "false with status backlog: a wishlist game." }),
    releaseYear: z.number().int().nullable(),
    steamAppId: z.number().int().nullable(),
    artVersion: z.number().int(),
    artKinds: z.array(z.enum(ART_KINDS)),
    artPrefs: ArtPrefsModel.nullable(),
  })
  .openapi("RelatedGame");

const group = (of: string) =>
  z.object({
    name: z.string().nullable().openapi({ description: `The ${of} these games share with this one; null when there is none to name.` }),
    total: z.number().int().openapi({ description: "How many there are; `games` holds at most `limit` of them." }),
    games: z.array(RelatedGameModel),
  });

const RelatedModel = z.object({ series: group("series"), developer: group("developer") }).openapi("RelatedGames");

export function registerRelatedRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/games/{id}/related",
      tags: ["Games"],
      summary: "Related games",
      description:
        "Other games of yours from the same series (a shared IGDB series name, or a title that differs only in its number or subtitle) and by the same developer (those not already in the series). Ordered: backlog you own, wishlist, now playing, completed; then by release year and title. Deleted games are left out.",
      request: { params: IdParam, query: z.object({ limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional().openapi({ description: `Most games per group (default ${DEFAULT_LIMIT}).` }) }) },
      responses: { 200: json(RelatedModel), 400: e400, 401: e401, 404: e404 },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const limit = c.req.valid("query").limit ?? DEFAULT_LIMIT;
      const rows = await c
        .get("deps")
        .db.select({
          id: games.id,
          title: games.title,
          status: games.status,
          owned: games.owned,
          releaseYear: games.releaseYear,
          developers: games.developers,
          series: games.series,
          steamAppId: games.steamAppId,
          artVersion: games.artVersion,
          artKinds: games.artKinds,
          customCover: games.customCover,
          customBanner: games.customBanner,
          coverFocus: games.coverFocus,
          bannerFocus: games.bannerFocus,
          artFetched: games.artFetched,
        })
        .from(games)
        .where(isNull(games.deletedAt));
      const library = rows.map((r) => ({ ...r, status: r.status as Game["status"] }));
      const game = library.find((g) => g.id === id);
      if (!game) throw new NotFoundError("That game doesn't exist (it may have been deleted).");
      const related = relatedGames(game, library);
      const slim = (g: (typeof library)[number]) => ({
        id: g.id,
        title: g.title,
        status: g.status,
        owned: g.owned,
        releaseYear: g.releaseYear,
        steamAppId: g.steamAppId,
        artVersion: g.artVersion,
        artKinds: g.artKinds as ArtKind[],
        artPrefs: artPrefsOf(g),
      });
      const out = (r: (typeof related)["series"]) => ({ name: r.name, total: r.games.length, games: r.games.slice(0, limit).map(slim) });
      return c.json({ series: out(related.series), developer: out(related.developer) }, 200);
    },
  );
}
