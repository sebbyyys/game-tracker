import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { LOOKUP_STATUSES, PRIORITIES } from "@gt/core";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { apiError } from "../http/errors.ts";
import { GameModel, LookupItemModel } from "../http/models.ts";
import { errorResponses, IdParam, json, mutation, NullableDurationInput } from "../http/schemas.ts";
import {
  createLookup,
  createLookupItems,
  deleteLookup,
  fillLookup,
  listLookup,
  promoteLookup,
  updateLookup,
} from "../services/index.ts";

const TAG = "Lookup";

/** Shown in the API reference next to the Lookup tag. */
export const LOOKUP_TAG_DESCRIPTION = `The HLTB lookup list: names of games you might want to play, waiting for HowLongToBeat times before they join the backlog.

Typical workflow (e.g. for an assistant like Hermes):

1. **List** the items waiting for times: \`GET /api/lookup?status=Pending\`.
2. **Fill** each one with the times found on HowLongToBeat: \`POST /api/lookup/{id}/fill\` with \`main\`, \`extra\` and \`completionist\` (minutes, or strings like \`"23h 50m"\`), plus \`matchedAs\` / \`matchPct\` for the HLTB title it matched. If HLTB has no entry, send \`{"status": "Not Found"}\` instead.
3. **Promote** a filled item into the backlog: \`POST /api/lookup/{id}/promote\`. The new game takes the item's times (and \`matchedAs\` as its title when set). If a game with the same title is already in the tracker, nothing is created: the item gets status **Duplicate** and is linked to the existing game (\`duplicate: true\` in the response).

Statuses: Pending → Filled or Not Found → Added (promoted) or Duplicate.`;

const ItemInput = z
  .object({ name: z.string().openapi({ example: "Hollow Knight" }), notes: z.string().nullable().optional() })
  .openapi("LookupItemCreate");

const CreateBody = z
  .object({
    name: z.string().optional().openapi({ description: "Name of one game to add.", example: "Hollow Knight" }),
    notes: z.string().nullable().optional(),
    items: z.array(ItemInput).optional().openapi({ description: "Several games at once (one activity entry, undone together). Use instead of `name`." }),
  })
  .openapi("LookupCreate", { description: "One item (`name`, `notes`), or `items: [...]` to add several at once." });

const LookupPatch = z
  .object({
    name: z.string().optional(),
    status: z.enum(LOOKUP_STATUSES).optional(),
    hltbMainMin: NullableDurationInput.optional(),
    hltbExtraMin: NullableDurationInput.optional(),
    hltb100Min: NullableDurationInput.optional(),
    matchedAs: z.string().nullable().optional(),
    matchPct: z.number().min(0).max(100).nullable().optional(),
    hltbUrl: z.string().nullable().optional().openapi({ description: "HowLongToBeat page, e.g. https://howlongtobeat.com/game/26286" }),
    notes: z.string().nullable().optional(),
  })
  .openapi("LookupItemPatch");

const FillBody = z
  .object({
    main: NullableDurationInput.optional().openapi({ description: "HLTB Main Story. Minutes, or a string like \"23h 50m\"." }),
    extra: NullableDurationInput.optional().openapi({ description: "HLTB Main + Extras." }),
    completionist: NullableDurationInput.optional().openapi({ description: "HLTB Completionist (100%)." }),
    matchedAs: z.string().nullable().optional().openapi({ description: "The HLTB title that matched; becomes the game title on promote." }),
    matchPct: z.number().min(0).max(100).nullable().optional().openapi({ description: "How confident the match is, 0–100." }),
    hltbUrl: z
      .string()
      .nullable()
      .optional()
      .openapi({ description: "The matched HowLongToBeat page (https://howlongtobeat.com/game/<id>). Copied to the game on promote, so its HLTB button opens the exact page." }),
    status: z
      .enum(["Filled", "Not Found"])
      .optional()
      .openapi({ description: 'Default "Filled". Send "Not Found" when HLTB has no entry; the times are then ignored.' }),
  })
  .openapi("LookupFill");

const PromoteBody = z
  .object({
    releaseYear: z.number().int().min(1950).max(2100).nullable().optional(),
    platform: z.string().nullable().optional(),
    owned: z.boolean().optional(),
    priority: z.enum(PRIORITIES).nullable().optional(),
  })
  .openapi("LookupPromote");

const PromoteResult = z
  .object({
    duplicate: z.boolean().openapi({ description: "True when a game with the same title already existed; the item was linked to it and marked Duplicate." }),
    game: GameModel,
    item: LookupItemModel,
  })
  .openapi("LookupPromoteResult");

export function registerLookupRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/lookup",
      tags: [TAG],
      summary: "List lookup items",
      description: "All items, or only those with the given status (e.g. `Pending` for items still waiting for HLTB times). Ordered by id.",
      request: { query: z.object({ status: z.enum(LOOKUP_STATUSES).optional().openapi({ param: { name: "status", in: "query" }, example: "Pending" }) }) },
      responses: { 200: json(z.array(LookupItemModel)), 400: errorResponses[400], 401: errorResponses[401] },
    }),
    async (c) => {
      const { status } = c.req.valid("query");
      return c.json(await listLookup(c.get("deps").db, { status }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/lookup",
      tags: [TAG],
      summary: "Add names to the lookup list",
      description: 'Send `{"name": "…"}` for one item (the result is the item) or `{"items": [{"name": "…"}, …]}` for several (the result is a list). New items start as Pending.',
      request: { body: { required: true, content: { "application/json": { schema: CreateBody } } } },
      responses: {
        201: json(z.union([mutation(LookupItemModel), mutation(z.array(LookupItemModel))]), "Created"),
        400: errorResponses[400],
        401: errorResponses[401],
      },
    }),
    async (c) => {
      const body = c.req.valid("json");
      const { db } = c.get("deps");
      const source = sourceOf(c.get("auth"));
      if (body.items !== undefined) return c.json(await createLookupItems(db, body.items, source), 201);
      if (body.name === undefined) {
        return c.json(apiError("validation", 'Give a "name", or "items" with a list of names to add several.'), 400);
      }
      return c.json(await createLookup(db, { name: body.name, notes: body.notes }, source), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/lookup/{id}",
      tags: [TAG],
      summary: "Edit a lookup item",
      description: "Change any field. Durations accept minutes or strings like \"23h 50m\"; `null` clears a field.",
      request: { params: IdParam, body: { required: true, content: { "application/json": { schema: LookupPatch } } } },
      responses: { 200: json(mutation(LookupItemModel)), ...errorResponses },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      return c.json(await updateLookup(c.get("deps").db, id, c.req.valid("json"), sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/lookup/{id}",
      tags: [TAG],
      summary: "Remove a lookup item",
      description: "Deletes the item. Can be undone from the activity log.",
      request: { params: IdParam },
      responses: { 200: json(mutation(LookupItemModel)), ...errorResponses },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      return c.json(await deleteLookup(c.get("deps").db, id, sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/lookup/{id}/fill",
      tags: [TAG],
      summary: "Store HowLongToBeat times for an item",
      description:
        'Sets the three HLTB times (missing ones become empty) and marks the item Filled. With `{"status": "Not Found"}` only the status changes.',
      request: { params: IdParam, body: { required: true, content: { "application/json": { schema: FillBody } } } },
      responses: { 200: json(mutation(LookupItemModel)), ...errorResponses },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      const { db } = c.get("deps");
      const source = sourceOf(c.get("auth"));
      if (body.status === "Not Found") return c.json(await updateLookup(db, id, { status: "Not Found" }, source), 200);
      const r = await fillLookup(
        db,
        id,
        {
          hltbMainMin: body.main ?? null,
          hltbExtraMin: body.extra ?? null,
          hltb100Min: body.completionist ?? null,
          matchedAs: body.matchedAs,
          matchPct: body.matchPct,
          hltbUrl: body.hltbUrl,
        },
        source,
      );
      return c.json(r, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/lookup/{id}/promote",
      tags: [TAG],
      summary: "Move a lookup item into the backlog",
      description:
        "Creates a backlog game from the item (title = `matchedAs` or the name, with the item's HLTB times) and marks the item Added. " +
        "If a game with the same title already exists, no game is created: the item becomes Duplicate, is linked to that game, and `duplicate` is true. " +
        "Promoting an item that is already in the backlog is refused with 409.",
      request: { params: IdParam, body: { required: false, content: { "application/json": { schema: PromoteBody } } } },
      responses: { 200: json(mutation(PromoteResult)), ...errorResponses },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { db, today } = c.get("deps");
      const r = await promoteLookup(db, id, { ...c.req.valid("json"), today: today() }, sourceOf(c.get("auth")));
      return c.json(r, 200);
    },
  );
}
