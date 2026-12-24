import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { MAX_LICENCE_BYTES, MAX_LICENCE_ROWS } from "@gt/core";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { apiError } from "../http/errors.ts";
import { errorResponses, IsoDate, json, NullableDurationInput } from "../http/schemas.ts";
import { applyLicenceDates, previewLicenceDates } from "../import/steam-licences.ts";

const TAG = "Import";
const Skip = z.enum(["demo", "free-weekend"]);
const Check = z.enum(["ok", "already", "wishlist", "after-added", "after-play"]);

const PreviewBody = z
  .object({
    text: z.string().min(1).max(MAX_LICENCE_BYTES).openapi({ description: "Text copied from store.steampowered.com/account/licenses. It is read once and not kept." }),
    dateOrder: z.enum(["dmy", "mdy"]).optional().openapi({ description: "Only for numeric dates that could be read either way." }),
  })
  .openapi("SteamLicencePreviewBody");

const PreviewModel = z
  .object({
    needsDateOrder: z.string().nullable(),
    read: z.number().int(),
    ignoredLines: z.number().int(),
    matches: z.array(
      z.object({
        gameId: z.number().int(),
        date: z.string(),
        name: z.string(),
        how: z.enum(["exact", "edition", "weak"]),
        others: z.number().int(),
        check: Check,
        selected: z.boolean(),
      }),
    ),
    unmatched: z.array(z.object({ name: z.string(), date: z.string(), reason: z.enum(["none", "add-on"]) })),
    skipped: z.array(z.object({ name: z.string(), date: z.string(), why: Skip })),
    games: z.array(
      z.object({ id: z.number().int(), title: z.string(), platform: z.string().nullable(), owned: z.boolean(), addedOn: z.string().nullable(), onWishlist: z.boolean(), wishlistDate: z.boolean(), firstPlayedOn: z.string().nullable() }),
    ),
  })
  .openapi("SteamLicencePreview");

const AddBody = z.object({
  title: z.string().min(1).max(500),
  date: IsoDate.openapi({ description: "The licence date: the new game's \"Got it on\"." }),
  status: z.enum(["backlog", "playing", "completed"]),
  startedOn: IsoDate.optional().openapi({ description: "Now playing: default today. Completed: optional." }),
  completedOn: IsoDate.optional().openapi({ description: "Required when `status` is completed." }),
  score: z.number().int().min(1).max(10).nullable().optional(),
  playedMin: NullableDurationInput.optional().openapi({ description: "Completed only: time played (minutes or \"23h 50m\")." }),
});

const ApplyBody = z
  .object({
    items: z.array(z.object({ gameId: z.number().int().positive().max(2_147_483_647), date: IsoDate })).max(MAX_LICENCE_ROWS),
    add: z.array(AddBody).max(MAX_LICENCE_ROWS).optional().openapi({ description: "Games you don't track and chose to add." }),
  })
  .openapi("SteamLicenceApplyBody");

const ApplyModel = z
  .object({ result: z.object({ updated: z.number().int(), unchanged: z.number().int(), added: z.array(z.number().int()) }), activityId: z.number().int().nullable() })
  .openapi("SteamLicenceApplyResult");

export function registerLicenceRoutes(app: OpenAPIHono<AppEnv>) {
  // JSON escaping can make the body longer than the text in it.
  app.use("/api/import/steam-licences/*", bodyLimit({ maxSize: 3 * MAX_LICENCE_BYTES, onError: (c) => c.json(apiError("too_large", "That's more than 1 MB. Copy only the licences page."), 413) }));

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/import/steam-licences/preview",
      tags: [TAG],
      summary: "Preview purchase dates from Steam's licences page",
      description: "Matches the licences in the pasted text to tracked games and says which \"Got it on\" dates would change. Licences for games you don't track are only listed: such a game is added only if you choose it, through apply. Nothing is written, stored or logged.",
      request: { body: { content: { "application/json": { schema: PreviewBody } }, required: true } },
      responses: { 200: json(PreviewModel), ...errorResponses },
    }),
    async (c) => {
      const b = c.req.valid("json");
      return c.json(await previewLicenceDates(c.get("deps").db, b.text, b.dateOrder), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/import/steam-licences/apply",
      tags: [TAG],
      summary: "Set \"Got it on\" dates and add chosen games",
      description:
        "Sets the date (`addedOn`) of each game in `items`, and nothing else about it, and adds each game in `add` (owned, with the default platform) to the backlog, Now playing or Completed. `items` may be empty when `add` isn't. All or nothing, as one change that Undo takes back. A title you already track is refused.",
      request: { body: { content: { "application/json": { schema: ApplyBody } }, required: true } },
      responses: { 200: json(ApplyModel), ...errorResponses },
    }),
    async (c) => {
      const b = c.req.valid("json");
      return c.json(await applyLicenceDates(c.get("deps").db, b.items, c.get("deps").today(), sourceOf(c.get("auth")), b.add), 200);
    },
  );
}
