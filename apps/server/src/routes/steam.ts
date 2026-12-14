import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { errorResponses, json, mutation } from "../http/schemas.ts";
import { ConflictError } from "../services/errors.ts";

const TAG = "Import";
const OFF = "Steam import isn't set up. Add STEAM_API_KEY and STEAM_ID to the server's .env and restart.";

const Owned = z.object({ appId: z.number().int(), name: z.string(), playtimeMin: z.number().int(), lastPlayedOn: z.string().nullable() });
const SteamAch = z.object({ apiName: z.string(), name: z.string(), description: z.string().nullable(), unlockedOn: z.string(), rarityPct: z.number().nullable() });
const PreviewModel = z
  .object({
    steamId: z.string(),
    owned: z.number().int(),
    add: z.array(Owned.extend({ playedBefore: z.boolean() })),
    tracked: z.array(Owned.extend({ gameId: z.number().int() })),
    link: z.array(z.object({ gameId: z.number().int(), title: z.string(), appId: z.number().int(), steamName: z.string() })),
    achievements: z.array(
      z.object({
        gameId: z.number().int(),
        title: z.string(),
        appId: z.number().int(),
        updates: z.array(z.object({ achievementId: z.number().int(), name: z.string(), unlockedOn: z.string(), rarityPct: z.number().nullable() })),
        unlocked: z.array(SteamAch),
        tracked: z.number().int(),
      }),
    ),
    skipped: z.array(z.object({ title: z.string(), reason: z.string() })),
  })
  .openapi("SteamPreview");
const JobModel = z
  .object({
    id: z.string(),
    state: z.enum(["running", "done", "failed"]),
    progress: z.object({ done: z.number().int(), total: z.number().int(), step: z.string() }),
    result: PreviewModel.nullable(),
    error: z.string().nullable(),
  })
  .openapi("SteamPreviewJob");
const ApplyBody = z
  .object({
    previewId: z.string(),
    add: z.array(z.number().int()).max(5000).default([]).openapi({ description: "App ids from preview.add." }),
    platform: z.string().max(60).nullable().optional().openapi({ description: "Platform for added games." }),
    link: z.array(z.number().int()).max(5000).default([]).openapi({ description: "Game ids from preview.link." }),
    achievements: z
      .array(z.object({ gameId: z.number().int(), updates: z.boolean().default(true), addUnlocked: z.boolean().default(false) }))
      .max(5000)
      .default([]),
  })
  .openapi("SteamApply");

const jobView = (j: { id: string; state: "running" | "done" | "failed"; progress: { done: number; total: number; step: string }; result: unknown; error: string | null }) => ({
  id: j.id,
  state: j.state,
  progress: { ...j.progress },
  result: j.result as z.infer<typeof PreviewModel> | null,
  error: j.error,
});

export function registerSteamRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/import/steam",
      tags: [TAG],
      summary: "Is Steam import set up?",
      responses: { 200: json(z.object({ configured: z.boolean() })), 401: errorResponses[401] },
    }),
    (c) => c.json({ configured: !!c.get("deps").steam }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/import/steam/preview",
      tags: [TAG],
      summary: "Start a Steam import preview",
      description: "Reads your Steam library and achievements in the background; poll GET /api/import/steam/preview/{id}. Nothing changes until you apply.",
      responses: { 202: json(JobModel, "Started"), 401: errorResponses[401], 409: errorResponses[409] },
    }),
    (c) => {
      const steam = c.get("deps").steam;
      if (!steam) throw new ConflictError(OFF);
      return c.json(jobView(steam.startPreview()), 202);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/import/steam/preview/{id}",
      tags: [TAG],
      summary: "Steam import preview progress and result",
      request: { params: z.object({ id: z.string().uuid().openapi({ param: { name: "id", in: "path" } }) }) },
      responses: { 200: json(JobModel), ...errorResponses },
    }),
    (c) => {
      const steam = c.get("deps").steam;
      if (!steam) throw new ConflictError(OFF);
      return c.json(jobView(steam.getJob(c.req.valid("param").id)), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/import/steam/apply",
      tags: [TAG],
      summary: "Apply a Steam import",
      description: "Adds, links and syncs what you picked from a finished preview, as one undoable change.",
      request: { body: { content: { "application/json": { schema: ApplyBody } }, required: true } },
      responses: {
        200: json(mutation(z.object({ added: z.number().int(), linked: z.number().int(), achievementsAdded: z.number().int(), achievementsUpdated: z.number().int() }))),
        ...errorResponses,
      },
    }),
    async (c) => {
      const { steam, today } = c.get("deps");
      if (!steam) throw new ConflictError(OFF);
      return c.json(await steam.apply(c.req.valid("json"), today(), sourceOf(c.get("auth"))), 200);
    },
  );
}
