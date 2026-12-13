import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { errorResponses, json, mutation } from "../http/schemas.ts";
import { listTags, removeTag, renameTag } from "../services/index.ts";

const TAG = "Tags";
const TagCountModel = z.object({ name: z.string(), count: z.number().int() }).openapi("TagCount");
const Affected = z.object({ games: z.number().int() });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } }, required: true } });

export function registerTagRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/tags",
      tags: [TAG],
      summary: "List tags",
      description: "Every tag on a game, with how many games have it, most used first. Set tags with PATCH /api/games/{id} `tags`, or in bulk with `addTags`/`removeTags`.",
      responses: { 200: json(z.array(TagCountModel)), 401: errorResponses[401] },
    }),
    async (c) => c.json(await listTags(c.get("deps").db), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/tags/rename",
      tags: [TAG],
      summary: "Rename (or merge) a tag",
      description: "Renames the tag on every game (matching any case). Renaming onto a tag that exists merges them. Undoable.",
      request: body(z.object({ from: z.string().min(1).max(64), to: z.string().min(1).max(64) }).openapi("TagRename")),
      responses: { 200: json(mutation(Affected)), ...errorResponses },
    }),
    async (c) => {
      const { from, to } = c.req.valid("json");
      return c.json(await renameTag(c.get("deps").db, from, to, sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/tags/remove",
      tags: [TAG],
      summary: "Remove a tag from every game",
      description: "Undoable.",
      request: body(z.object({ name: z.string().min(1).max(64) }).openapi("TagRemove")),
      responses: { 200: json(mutation(Affected)), ...errorResponses },
    }),
    async (c) => c.json(await removeTag(c.get("deps").db, c.req.valid("json").name, sourceOf(c.get("auth"))), 200),
  );
}
