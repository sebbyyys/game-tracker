import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { ACTIVITY_AREAS, activityCsv, listActivity } from "../activity.ts";
import { errorResponses, IdParam, IsoDate, json, mutation } from "../http/schemas.ts";
import { undo } from "../services/index.ts";

const TAG = "Activity";

const ActivityEntryModel = z
  .object({
    id: z.number().int(),
    at: z.string().openapi({ description: "When the change happened (ISO timestamp).", example: "2026-12-12T18:30:00.000Z" }),
    action: z.string().openapi({ example: "lookup.promote" }),
    summary: z.string().openapi({ example: "Added Hollow Knight to the backlog" }),
    source: z.string().openapi({ description: '"ui", "api" (bearer token), "cli", "import", …' }),
    by: z.string().nullable().openapi({ description: "Display name of the person who made the change, when known." }),
    undoneAt: z.string().nullable(),
    undoable: z.boolean().openapi({ description: "Has undo operations and isn't undone yet. Later changes can still block the undo (409)." }),
  })
  .openapi("ActivityEntry");

const ActivityPage = z
  .object({
    items: z.array(ActivityEntryModel),
    nextBefore: z.number().int().nullable().openapi({ description: "Pass as `before` to get the next (older) page; null when there are no more." }),
  })
  .openapi("ActivityPage");

const UndoResultModel = z
  .object({
    undoneActivityId: z.number().int(),
    action: z.string(),
    summary: z.string(),
    message: z.string().optional().openapi({ description: 'What is back, for a toast: "Undone. The priority of Hades is High again."' }),
  })
  .openapi("UndoResult");

const Filters = z.object({
  q: z.string().max(200).optional().openapi({ description: "Text in the summary (case-insensitive)." }),
  source: z.string().max(40).optional().openapi({ description: '"ui", "api", "cli", "import", …' }),
  area: z.enum(ACTIVITY_AREAS).optional().openapi({ description: "Kind of change: the first part of the action name." }),
  from: IsoDate.optional().openapi({ description: "First day (local date in TZ), inclusive." }),
  to: IsoDate.optional().openapi({ description: "Last day (local date in TZ), inclusive." }),
});

export function registerActivityRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/activity",
      tags: [TAG],
      summary: "List recent changes",
      description: "The change log, newest first, optionally filtered. Page through older entries with `before` (the `nextBefore` of the previous page).",
      request: {
        query: Filters.extend({
          limit: z.coerce.number().int().min(1).max(200).default(50).openapi({ param: { name: "limit", in: "query" }, example: 50 }),
          before: z.coerce.number().int().positive().optional().openapi({ param: { name: "before", in: "query" }, description: "Only entries with a smaller id." }),
        }),
      },
      responses: { 200: json(ActivityPage), 400: errorResponses[400], 401: errorResponses[401] },
    }),
    async (c) => {
      const { limit, ...filter } = c.req.valid("query");
      const { db, env } = c.get("deps");
      const rows = await listActivity(db, { ...filter, limit: limit + 1, timeZone: env.TZ });
      const items = rows.slice(0, limit);
      const nextBefore = rows.length > limit ? items[items.length - 1]!.id : null;
      return c.json({ items, nextBefore }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/activity/export.csv",
      tags: [TAG],
      summary: "Download the change log as CSV",
      description: "Every entry matching the same filters as the list (newest first, up to 100 000), as a CSV file. `time` is local (TZ); `time_utc` is ISO.",
      request: { query: Filters },
      responses: { 200: { description: "CSV file", content: { "text/csv": { schema: z.string() } } }, 400: errorResponses[400], 401: errorResponses[401] },
    }),
    async (c) => {
      const filter = c.req.valid("query");
      const { db, env, today } = c.get("deps");
      const items = await listActivity(db, { ...filter, limit: 100_000, timeZone: env.TZ }, true);
      return c.body(activityCsv(items, env.TZ), 200, {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="game-tracker-activity-${today()}.csv"`,
      }) as never;
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/activity/{id}/undo",
      tags: [TAG],
      summary: "Undo a change",
      description:
        "Reverts the change with this activity id (every mutation response carries one as `activityId`). The undo is itself logged. " +
        "Refused with 409 and a plain explanation when the change was already undone, can't be undone, or later changes touched the same data " +
        "(undo those first). Imports and backup restores block undo of anything before them.",
      request: { params: IdParam },
      responses: { 200: json(mutation(UndoResultModel)), ...errorResponses },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      return c.json(await undo(c.get("deps").db, id, sourceOf(c.get("auth"))), 200);
    },
  );
}
