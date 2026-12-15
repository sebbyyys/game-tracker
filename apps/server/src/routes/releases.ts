import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { AppEnv } from "../http/context.ts";
import { errorResponses, json } from "../http/schemas.ts";
import { listUpcoming } from "../notify/releases.ts";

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
        "Tracked games (not deleted or completed) releasing today or later, soonest first, then games with no exact date whose release year is this year or later (earliest year first).",
      responses: { 200: json(z.object({ items: z.array(UpcomingModel) })), 401: errorResponses[401] },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      return c.json({ items: await listUpcoming(db, today()) }, 200);
    },
  );
}
