import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { AppEnv } from "../http/context.ts";
import { errorResponses, json } from "../http/schemas.ts";
import { setupView, updateSetup } from "../services/setup.ts";

const TAG = "Settings";

const SetupModel = z
  .object({
    hidden: z.boolean(),
    steps: z.array(
      z.object({
        id: z.enum(["games", "steam", "goal", "examples"]).openapi({ description: "games: add one of your own; steam: set up Steam; goal: save a yearly goal; examples: clear the example games (listed only while some remain)." }),
        done: z.boolean(),
        optional: z.boolean(),
      }),
    ),
    examples: z.array(z.object({ id: z.number().int(), title: z.string(), changed: z.boolean().openapi({ description: "You have changed or played it since it was added." }) })),
    exampleLookupIds: z.array(z.number().int()).openapi({ description: "Example entries still on the lookup list." }),
  })
  .openapi("Setup");

const SetupState = z
  .object({ setup: SetupModel.nullable().openapi({ description: "null unless this install started with the example games." }) })
  .openapi("SetupState");

const SetupUpdate = z
  .object({
    hidden: z.literal(true).optional().openapi({ description: "Hide the Get started card for good." }),
    keep: z.array(z.number().int().positive()).max(100).optional().openapi({ description: "Example game ids you are keeping." }),
  })
  .openapi("SetupUpdate");

const steamSetUp = (env: { STEAM_API_KEY?: string; STEAM_ID?: string }) => !!env.STEAM_API_KEY && !!env.STEAM_ID;

export function registerSetupRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/setup",
      tags: [TAG],
      summary: "Get started steps (new installs)",
      description: "The steps of the dashboard's Get started card, with what is done, and the example games still in the tracker.",
      responses: { 200: json(SetupState), 401: errorResponses[401] },
    }),
    async (c) => {
      const { db, env } = c.get("deps");
      return c.json({ setup: await setupView(db, steamSetUp(env)) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/setup",
      tags: [TAG],
      summary: "Hide the Get started card, or keep example games",
      request: { body: { content: { "application/json": { schema: SetupUpdate } }, required: true } },
      responses: { 200: json(SetupState), 400: errorResponses[400], 401: errorResponses[401] },
    }),
    async (c) => {
      const { db, env } = c.get("deps");
      await updateSetup(db, c.req.valid("json"));
      return c.json({ setup: await setupView(db, steamSetUp(env)) }, 200);
    },
  );
}
