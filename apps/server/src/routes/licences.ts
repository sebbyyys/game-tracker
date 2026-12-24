import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { isIsoDate, MAX_LICENCE_BYTES, MAX_LICENCE_LIST_APPS, MAX_LICENCE_ROWS } from "@gt/core";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { apiError } from "../http/errors.ts";
import { errorResponses, IsoDate, json, NullableDurationInput } from "../http/schemas.ts";
import { applyLicenceDates, previewLicenceApps, previewLicenceDates } from "../import/steam-licences.ts";
import { ValidationError } from "../services/errors.ts";

const TAG = "Import";
const Skip = z.enum(["demo", "free-weekend"]);
const Check = z.enum(["ok", "already", "wishlist", "after-added", "after-play"]);

const AppBody = z.object({
  appId: z.number().int().positive().max(2_147_483_647),
  date: IsoDate.refine(isIsoDate, "That date doesn't exist."),
  active: z.boolean().openapi({ description: "False when every licence with this app is inactive." }),
});

const PreviewBody = z
  .object({
    text: z.string().min(1).max(MAX_LICENCE_BYTES).optional().openapi({ description: "Text copied from store.steampowered.com/account/licenses, or from the Steam console after `licences_print`. It is read once and not kept." }),
    apps: z.array(AppBody).min(1).max(MAX_LICENCE_LIST_APPS).optional().openapi({ description: "The console list, already read: apps with their purchase dates. Send this or `text`, not both." }),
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
        name: z.string().nullable(),
        appId: z.number().int().optional(),
        inactive: z.literal(true).optional(),
        how: z.enum(["exact", "edition", "app", "weak"]),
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
    notInList: z.number().int().openapi({ description: "Console list only: tracked games with a Steam app that the list doesn't have." }),
    otherApps: z.number().int().openapi({ description: "Console list only: apps you don't track." }),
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
      summary: "Preview purchase dates from Steam",
      description: "Matches licences to tracked games and says which \"Got it on\" dates would change: by name for the licences page, by Steam app for the console list (`apps`, or its text). Licences for games you don't track are only listed by name, or counted: such a game is added only if you choose it, through apply. Nothing is written, stored or logged.",
      request: { body: { content: { "application/json": { schema: PreviewBody } }, required: true } },
      responses: { 200: json(PreviewModel), ...errorResponses },
    }),
    async (c) => {
      const b = c.req.valid("json");
      const { db } = c.get("deps");
      if ((b.text === undefined) === (b.apps === undefined)) throw new ValidationError("Send the text or the list of apps, one of the two.");
      return c.json(b.apps ? await previewLicenceApps(db, b.apps) : await previewLicenceDates(db, b.text!, b.dateOrder), 200);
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
