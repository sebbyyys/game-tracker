import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { errorResponses, json } from "../http/schemas.ts";
import { COMMAND_EXAMPLES, parseCommand, runCommand } from "../services/command.ts";

const CommandBody = z.object({
  text: z.string().trim().min(1).max(300).openapi({ example: COMMAND_EXAMPLES[0]! }),
  dryRun: z.boolean().default(false).openapi({ description: "Say what would happen and write nothing." }),
});

const CommandReply = z
  .object({
    reply: z.string().openapi({ description: "A short sentence to say aloud.", example: "Added 2 hours to Enshrouded." }),
    action: z.enum(["log", "pick", "playing", "undo"]),
    result: z.record(z.string(), z.unknown()).optional().openapi({
      description: "log: gameId, title, playthroughId, minutes, playedOn (and sessionId once written). pick: suggestions. playing: games. undo: undoneActivityId, summary.",
    }),
    activityId: z.number().int().optional().openapi({ description: "Set when something was written: pass to POST /api/activity/{id}/undo to undo it." }),
  })
  .openapi("CommandReply");

export function registerCommandRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/command",
      tags: ["Hermes"],
      summary: "Run a spoken-style command",
      description:
        `Fixed parsing, no AI. Understands: ${COMMAND_EXAMPLES.map((e) => `\`${e}\``).join(", ")}. ` +
        "Log times take any duration the app takes (a bare number is hours), up to 24h, to the game's run in progress; add \"yesterday\" or \"on yyyy-mm-dd\" for another day. " +
        "Titles match exactly first, then by a unique start or whole words. `undo` takes back only the latest change made through this endpoint. " +
        "An error changes nothing; its `message` can be said aloud.",
      request: { body: { content: { "application/json": { schema: CommandBody } }, required: true as const } },
      responses: { 200: json(CommandReply), ...errorResponses },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const { text, dryRun } = c.req.valid("json");
      const day = today();
      return c.json(await runCommand(parseCommand(text, day), { db, today: day, source: sourceOf(c.get("auth")), dryRun }), 200);
    },
  );
}
