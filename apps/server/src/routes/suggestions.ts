import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { GameModel, SuggestionModel } from "../http/models.ts";
import { errorResponses, IdParam, json } from "../http/schemas.ts";
import { acceptSuggestion, dismissSuggestion, listSuggestions } from "../steam/suggestions.ts";

const TAG = "Steam";
const IdOnly = z.object({ id: z.number().int() });

export function registerSuggestionRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/suggestions",
      tags: [TAG],
      summary: "Open suggestions from Steam",
      description: "Things Steam data suggests (start playing a backlog game, mark a game complete), newest first. Resolved suggestions are not listed.",
      responses: { 200: json(z.object({ items: z.array(SuggestionModel) })), 401: errorResponses[401] },
    }),
    async (c) => c.json({ items: await listSuggestions(c.get("deps").db) }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/suggestions/{id}/dismiss",
      tags: [TAG],
      summary: "Dismiss a suggestion",
      description: "Hides it. A dismissed suggestion isn't made again for that game for 30 days (a story achievement: never for the same one).",
      request: { params: IdParam },
      responses: { 200: json(z.object({ result: IdOnly, activityId: z.null() })), ...errorResponses },
    }),
    async (c) => c.json({ result: await dismissSuggestion(c.get("deps").db, c.req.valid("param").id), activityId: null }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/suggestions/{id}/accept",
      tags: [TAG],
      summary: "Accept a suggestion",
      description:
        "start_playing: starts the game (undoable) and puts the pending Steam minutes (with their per-day split) on the run: `mode=continue` reopens the latest run, `mode=new` starts a run holding exactly those minutes. Returns the game. " +
        "mark_complete: only resolves the suggestion (activityId null); the client completes the game through the normal Mark complete call.",
      request: { params: IdParam, query: z.object({ mode: z.enum(["continue", "new"]).optional().openapi({ description: "start_playing: continue the latest run, or start a new run. Default: the Start playing dialog's default." }) }) },
      responses: {
        200: json(z.object({ result: z.union([GameModel, IdOnly]), activityId: z.number().int().nullable() })),
        ...errorResponses,
      },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      return c.json(await acceptSuggestion(db, c.req.valid("param").id, { today: today(), source: sourceOf(c.get("auth")), mode: c.req.valid("query").mode }), 200);
    },
  );
}
