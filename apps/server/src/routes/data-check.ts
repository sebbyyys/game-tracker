import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { ArtPrefsModel, errorResponses, json, mutation } from "../http/schemas.ts";
import { markFinding, runDataCheck } from "../services/index.ts";

const TAG = "Data";

const CheckGame = z.object({
  id: z.number().int(),
  title: z.string(),
  status: z.enum(["backlog", "playing", "completed"]),
  artVersion: z.number().int(),
  artKinds: z.array(z.enum(["hero", "header", "logo"])),
  artPrefs: ArtPrefsModel.nullable().optional(),
});

const Finding = z
  .object({
    check: z.enum(["length", "duplicate", "order", "future", "hours", "nohours", "platform", "year"]),
    key: z.string().openapi({ description: "Send to POST /api/data/check/fine. It changes when the values behind the finding change." }),
    game: CheckGame,
    other: CheckGame.optional().openapi({ description: "The second game of a possible duplicate." }),
    match: z.enum(["same", "similar"]).optional(),
    issues: z.array(z.record(z.string(), z.unknown())).openapi({ description: "What exactly is wrong (dates, run names, minutes). Empty for a missing value and for duplicates." }),
    section: z.enum(["game", "play", "completion", "runs", "achievements"]).openapi({ description: "Where in the game's drawer the value can be put right." }),
  })
  .openapi("DataFinding");

const DataCheck = z
  .object({
    checked: z.number().int().openapi({ description: "Games looked at." }),
    findings: z.array(Finding),
    hidden: z.array(Finding).openapi({ description: "Findings marked as fine that are still there." }),
  })
  .openapi("DataCheck");

const FineBody = z
  .object({ key: z.string().min(1).max(80), fine: z.boolean().openapi({ description: "true hides the finding, false shows it again." }) })
  .openapi("DataCheckFine");

export function registerDataCheckRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/data/check",
      tags: [TAG],
      summary: "Check the data",
      description:
        "Things that look missing or wrong: owned backlog games with no main-story length, possible duplicates, finish dates before start dates, dates in the future, " +
        "runs far over their 100% length or finished with no hours, and games with no platform or release year. Only reads.",
      responses: { 200: json(DataCheck), 401: errorResponses[401] },
    }),
    async (c) => c.json(await runDataCheck(c.get("deps").db, c.get("deps").today()) as unknown as z.infer<typeof DataCheck>, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/data/check/fine",
      tags: [TAG],
      summary: "Mark a finding as fine",
      description: "Hides one finding of GET /api/data/check, or shows it again. One undoable activity. It comes back by itself when the values behind it change.",
      request: { body: { required: true, content: { "application/json": { schema: FineBody } } } },
      responses: {
        200: json(mutation(z.object({ hidden: z.number().int().openapi({ description: "How many marks are kept." }) }))),
        400: errorResponses[400],
        401: errorResponses[401],
        404: errorResponses[404],
      },
    }),
    async (c) => {
      const { key, fine } = c.req.valid("json");
      return c.json(await markFinding(c.get("deps").db, key, fine, c.get("deps").today(), sourceOf(c.get("auth"))), 200);
    },
  );
}
