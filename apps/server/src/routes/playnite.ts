import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { errorResponses, json } from "../http/schemas.ts";
import { applyPlaynite, MAX_PLAYNITE_BYTES, previewPlaynite } from "../import/playnite.ts";

const TAG = "Import";
const Action = z.enum(["backlog", "playing", "completed"]);

const PreviewBody = z
  .object({
    text: z.string().min(1).max(MAX_PLAYNITE_BYTES).openapi({ description: "The exported file's text: CSV (comma, semicolon, tab or pipe separated) or a JSON list of games." }),
  })
  .openapi("PlaynitePreviewBody");

const PreviewRow = z.object({
  key: z.string(),
  title: z.string(),
  sources: z.array(z.string()),
  steamAppId: z.number().int().nullable(),
  playtimeMin: z.number().int(),
  status: z.string().nullable(),
  finishedInPlaynite: z.boolean(),
  playingInPlaynite: z.boolean(),
  hidden: z.boolean(),
  favorite: z.boolean(),
  releaseYear: z.number().int().nullable(),
  lastActivity: z.string().nullable(),
  platform: z.string().nullable(),
  action: Action,
  playedBefore: z.boolean(),
  match: z.object({ gameId: z.number().int(), title: z.string(), how: z.enum(["steam", "exact", "edition"]), status: z.string() }).nullable(),
  fill: z.array(z.enum(["platform", "releaseYear"])),
});
const PreviewModel = z
  .object({
    format: z.enum(["csv", "json"]),
    delimiter: z.string().nullable(),
    mapped: z.record(z.string(), z.string()),
    ignored: z.array(z.string()),
    notes: z.array(z.string()),
    total: z.number().int(),
    rows: z.array(PreviewRow),
    libraries: z.array(z.object({ name: z.string(), count: z.number().int() })),
    suggested: z.object({ pc: z.string().nullable(), xbox: z.string().nullable() }),
  })
  .openapi("PlaynitePreview");

const ApplyBody = z
  .object({
    rows: z
      .array(
        z.object({
          title: z.string().min(1).max(300),
          steamAppId: z.number().int().positive().nullable().optional(),
          playtimeMin: z.number().int().min(0).max(60_000_000),
          action: Action.default("backlog"),
          platform: z.string().max(60).nullable().optional(),
          releaseYear: z.number().int().min(1950).max(2100).nullable().optional(),
          completedOn: z.string().nullable().optional().openapi({ description: "Completion date for action completed; defaults to today." }),
        }),
      )
      .max(20_000),
  })
  .openapi("PlayniteApplyBody");

export function registerPlayniteRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/import/playnite/preview",
      tags: [TAG],
      summary: "Preview a game library import",
      description: "Reads a list of games (CSV or JSON, such as a Playnite or launcher export) and says what an import would add, fill in or skip. Nothing changes.",
      request: { body: { content: { "application/json": { schema: PreviewBody } }, required: true } },
      responses: { 200: json(PreviewModel), ...errorResponses },
    }),
    async (c) => c.json(await previewPlaynite(c.get("deps").db, c.req.valid("json").text), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/import/playnite/apply",
      tags: [TAG],
      summary: "Apply a game library import",
      description:
        "Adds the games you picked as owned games, as one undoable change. Games already tracked are left alone apart from an empty platform or release year. Importing the same games again adds nothing (activityId is null then).",
      request: { body: { content: { "application/json": { schema: ApplyBody } }, required: true } },
      responses: {
        200: json(z.object({ result: z.object({ added: z.number().int(), playing: z.number().int(), completed: z.number().int(), filled: z.number().int(), skipped: z.number().int() }), activityId: z.number().int().nullable() })),
        ...errorResponses,
      },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      return c.json(await applyPlaynite(db, c.req.valid("json").rows, today(), sourceOf(c.get("auth"))), 200);
    },
  );
}
