import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { AppEnv } from "../http/context.ts";
import { errorResponses, IsoDate, json } from "../http/schemas.ts";
import { listRecent, listUpcoming } from "../notify/releases.ts";

const UpcomingModel = z
  .object({
    gameId: z.number().int(),
    title: z.string(),
    releaseDate: z.string().nullable().openapi({ description: "yyyy-mm-dd, or null when only the year is known." }),
    releaseYear: z.number().int().nullable(),
    owned: z.boolean(),
    status: z.enum(["backlog", "playing", "completed"]),
  })
  .openapi("UpcomingRelease");

export function registerReleaseRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/releases/upcoming",
      tags: ["Releases"],
      summary: "Games not out yet",
      description:
        "Tracked games (not deleted or completed) releasing today or later, soonest first, then games with no exact date whose release year is this year or later (earliest year first). With `recentDays`, `recent` also lists the ones that came out in that many days before today.",
      request: {
        query: z.object({
          recentDays: z.coerce
            .number()
            .int()
            .min(1)
            .max(365)
            .optional()
            .openapi({ param: { name: "recentDays", in: "query" }, description: "Also return `recent`: games that came out in this many days before today.", example: 30 }),
        }),
      },
      responses: {
        200: json(
          z.object({
            today: IsoDate.openapi({ description: "The server's date (in its TZ) the lists were made for." }),
            items: z.array(UpcomingModel),
            recent: z.array(UpcomingModel).optional().openapi({ description: "Only with `recentDays`: newest first, not including today." }),
          }),
        ),
        400: errorResponses[400],
        401: errorResponses[401],
      },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const { recentDays } = c.req.valid("query");
      const day = today();
      const items = await listUpcoming(db, day);
      return c.json({ today: day, items, ...(recentDays ? { recent: await listRecent(db, day, recentDays) } : {}) }, 200);
    },
  );
}
