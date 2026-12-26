import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { errorResponses, json, mutation } from "../http/schemas.ts";
import { listPeople, removePerson, renamePerson } from "../services/index.ts";

const TAG = "People";
const PersonModel = z.object({ name: z.string(), games: z.number().int(), runs: z.number().int() }).openapi("Person");
const Affected = z.object({ games: z.number().int() });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } }, required: true } });

export function registerPeopleRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/people",
      tags: [TAG],
      summary: "List who you played with",
      description: "Every name on a run, with how many games and runs have it, most games first. Set names with `playedWith` on a playthrough or completion.",
      responses: { 200: json(z.array(PersonModel)), 401: errorResponses[401] },
    }),
    async (c) => c.json(await listPeople(c.get("deps").db), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/people/rename",
      tags: [TAG],
      summary: "Rename (or merge) a name",
      description: "Renames the person on every run (matching any case). Renaming onto a name that exists merges them. Undoable.",
      request: body(z.object({ from: z.string().min(1).max(64), to: z.string().min(1).max(64) }).openapi("PersonRename")),
      responses: { 200: json(mutation(Affected)), ...errorResponses },
    }),
    async (c) => {
      const { from, to } = c.req.valid("json");
      return c.json(await renamePerson(c.get("deps").db, from, to, sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/people/remove",
      tags: [TAG],
      summary: "Remove a name from every run",
      description: "Undoable.",
      request: body(z.object({ name: z.string().min(1).max(64) }).openapi("PersonRemove")),
      responses: { 200: json(mutation(Affected)), ...errorResponses },
    }),
    async (c) => c.json(await removePerson(c.get("deps").db, c.req.valid("json").name, sourceOf(c.get("auth"))), 200),
  );
}
