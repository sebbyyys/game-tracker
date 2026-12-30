import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { ART_KINDS, ART_STATUSES, PRIORITIES } from "@gt/core";
import { getSettings } from "../services/settings.ts";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { apiError, } from "../http/errors.ts";
import { GameModel } from "../http/models.ts";
import { ArtPrefsModel, ErrorSchema, errorResponses, IdParam, json, mutation } from "../http/schemas.ts";
import { requireGameRow } from "../services/games.ts";
import { ValidationError } from "../services/errors.ts";
import { IMAGE_ID_RE } from "../wishlist/covers.ts";
import { AuthError, TransientError } from "../wishlist/http.ts";
import type { Wishlist } from "../wishlist/index.ts";
import {
  addToWishlist,
  DuplicateGameError,
  findInTracker,
  getPriceHistory,
  getPriceRow,
  listWishlist,
  setPriceOverride,
  toPriceView,
} from "../wishlist/service.ts";

const TAG = "Wishlist";
const { 400: e400, 401: e401, 404: e404, 409: e409 } = errorResponses;
const e503 = { description: "Lookups are off or not set up", content: { "application/json": { schema: ErrorSchema } } };
const e502 = { description: "The outside service couldn't be reached", content: { "application/json": { schema: ErrorSchema } } };

const TrackerMatchModel = z
  .object({ gameId: z.number().int(), status: z.enum(["backlog", "playing", "completed"]), owned: z.boolean() })
  .nullable()
  .openapi({ description: "The game in your tracker that matches (same IGDB id or normalised title), or null." });

const SearchResultModel = z
  .object({
    igdbId: z.number().int(),
    title: z.string(),
    year: z.number().int().nullable(),
    platforms: z.array(z.string()),
    genres: z.array(z.string()),
    coverImageId: z.string().nullable().openapi({ description: "Use GET /api/igdb/cover/{imageId} for the picture." }),
    alreadyInTracker: TrackerMatchModel,
  })
  .openapi("WishlistSearchResult");

const StoreEntryModel = z
  .object({
    store: z.string(),
    kind: z.enum(["retail", "keyshop"]),
    priceMinor: z.number().int(),
    regularMinor: z.number().int().nullable(),
    cutPct: z.number().int().nullable(),
    url: z.string().nullable(),
    source: z.enum(["itad", "ggdeals", "steam"]),
  })
  .openapi("StoreOffer");

export const PriceModel = z
  .object({
    currentMinor: z.number().int().nullable().openapi({ description: "Lowest current price found, in minor units (pence)." }),
    regularMinor: z.number().int().nullable().openapi({ description: "The same store's regular (undiscounted) price." }),
    lowestMinor: z.number().int().nullable().openapi({ description: "Historical low across stores." }),
    cutPct: z.number().int().nullable(),
    currency: z.string().openapi({ example: "GBP" }),
    store: z.string().nullable(),
    url: z.string().nullable().openapi({ description: "Link to the deal." }),
    source: z.enum(["steam", "itad"]).nullable(),
    checkedAt: z.string().nullable().openapi({ description: "When the price was last checked (ISO time); null: never." }),
    overrideMinor: z.number().int().nullable().openapi({ description: "A price you set by hand. It always wins." }),
    overrideNote: z.string().nullable(),
    effectiveMinor: z.number().int().nullable().openapi({ description: "overrideMinor ?? currentMinor. Show this one." }),
    stores: z.array(StoreEntryModel).openapi({ description: "Every store's latest offer, cheapest first. Key shops (GG.deals) are listed with kind keyshop but never count toward currentMinor." }),
  })
  .openapi("GamePrice");

const WishlistItemModel = z
  .object({
    id: z.number().int(),
    title: z.string(),
    year: z.number().int().nullable(),
    releaseDate: z.string().nullable().openapi({ description: "Exact release date (yyyy-mm-dd) when a source knows it; null otherwise." }),
    releaseNote: z.string().nullable().openapi({ description: "Steam's release text when there is no exact day (\"Q2 2027\", \"Coming soon\"); null otherwise." }),
    earlyAccess: z.boolean().nullable().openapi({ description: "Steam lists it as Early Access; null: not checked." }),
    ongoing: z.boolean(),
    ongoingHint: z.string().nullable(),
    ongoingReviewed: z.boolean(),
    platform: z.string().nullable(),
    priority: z.enum(PRIORITIES).nullable(),
    addedOn: z.string().nullable(),
    hltbMainMin: z.number().int().nullable(),
    igdbId: z.number().int().nullable(),
    steamAppId: z.number().int().nullable(),
    artStatus: z.enum(ART_STATUSES).nullable(),
    artVersion: z.number().int(),
    artKinds: z.array(z.enum(ART_KINDS)),
    artPrefs: ArtPrefsModel.nullable().optional(),
    priceTargetMinor: z.number().int().nullable().openapi({ description: "Price alert target in minor units; null: no alert." }),
    fromSteam: z.boolean().openapi({ description: "Added by Steam wishlist sync." }),
    price: PriceModel,
  })
  .openapi("WishlistItem", { description: "A game with status backlog and owned = false, plus its price." });

const AddBody = z
  .object({
    igdbId: z.number().int().positive().optional().openapi({ description: "Add the game IGDB returned in a search." }),
    title: z.string().min(1).optional().openapi({ description: "Or add by title (no IGDB needed)." }),
    year: z.number().int().min(1950).max(2100).nullable().optional(),
    platform: z.string().nullable().optional(),
  })
  .openapi("WishlistAdd", { description: "Send igdbId, or a title (with optional year and platform)." });

const OverrideBody = z
  .object({
    overrideMinor: z.number().int().min(0).nullable().openapi({ description: "Pence; null clears the override." }),
    overrideNote: z.string().max(200).nullable().optional(),
  })
  .openapi("PriceOverride");

const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } }, required: true as const } });

const unavailable = (c: Context<AppEnv>, wl: Wishlist | undefined, what: "igdb" | "prices") => {
  if (!wl?.enabled) return c.json(apiError("unavailable", "Outside lookups are turned off on this server (ENRICH=off), so this isn't available."), 503);
  return what === "igdb"
    ? c.json(apiError("unavailable", "IGDB search isn't set up. Add IGDB_CLIENT_ID and IGDB_CLIENT_SECRET (free Twitch app keys) to the server's environment."), 503)
    : c.json(apiError("unavailable", "Price lookups aren't available on this server."), 503);
};

function upstream(c: Context<AppEnv>, e: unknown) {
  if (e instanceof AuthError) return c.json(apiError("unavailable", e.message), 503);
  if (e instanceof TransientError) return c.json(apiError("upstream", `${e.message} Try again in a moment.`), 502);
  return c.json(apiError("upstream", `The lookup failed: ${(e as Error).message}`), 502);
}

export function registerWishlistRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/wishlist/status",
      tags: [TAG],
      summary: "Which wishlist sources are set up",
      description: "Worked out from the server's configuration only: no outside calls, and no keys in the answer. search: IGDB search is available. prices: where prices come from (itad, steam, or off when ENRICH=off).",
      responses: { 200: json(z.object({ search: z.boolean(), prices: z.enum(["itad", "steam", "off"]), keyshops: z.boolean().openapi({ description: "GG.deals key-shop prices are set up (GGDEALS_API_KEY)." }) })), 401: e401 },
    }),
    (c) => {
      const wl = c.get("deps").wishlist;
      const on = !!wl?.enabled;
      return c.json({ search: on && !!wl?.igdb, prices: !on ? ("off" as const) : wl!.prices.hasItad ? ("itad" as const) : ("steam" as const), keyshops: on && !!wl?.prices.hasKeyshops }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/wishlist/search",
      tags: [TAG],
      summary: "Search IGDB",
      description:
        "Searches IGDB for games (main games, DLC, expansions, remakes; not bundles or mods) and flags those already in your tracker. " +
        "503 when IGDB keys aren't set or ENRICH=off.",
      request: { query: z.object({ q: z.string().trim().min(2).max(100).openapi({ param: { name: "q", in: "query" }, example: "hollow knight" }) }) },
      responses: { 200: json(z.object({ results: z.array(SearchResultModel) })), 400: e400, 401: e401, 502: e502, 503: e503 },
    }),
    async (c) => {
      const deps = c.get("deps");
      if (!deps.wishlist?.igdb) return unavailable(c, deps.wishlist, "igdb") as never;
      try {
        const found = await deps.wishlist.igdb.search(c.req.valid("query").q);
        const matches = await findInTracker(deps.db, found.map((g) => ({ igdbId: g.igdbId, title: g.title })));
        return c.json(
          {
            results: found.map((g, i) => ({
              igdbId: g.igdbId,
              title: g.title,
              year: g.year,
              platforms: g.platforms,
              genres: g.genres,
              coverImageId: g.coverImageId,
              alreadyInTracker: matches[i] ? ({ ...matches[i]!, status: matches[i]!.status as "backlog" } as never) : null,
            })),
          },
          200,
        );
      } catch (e) {
        return upstream(c, e) as never;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/igdb/cover/{imageId}",
      tags: [TAG],
      summary: "IGDB cover image",
      description: "A cover from a search result, fetched by the server once and cached. JPEG, cached by the browser for a year.",
      request: { params: z.object({ imageId: z.string().openapi({ param: { name: "imageId", in: "path" }, example: "co1r7f" }) }) },
      responses: {
        200: { description: "JPEG image", content: { "image/jpeg": { schema: { type: "string", format: "binary" } } } },
        400: e400,
        401: e401,
        404: e404,
        503: { description: "The picture couldn't be fetched just now; ask again later", content: { "application/json": { schema: ErrorSchema } } },
      },
    }),
    async (c) => {
      const { imageId } = c.req.valid("param");
      if (!IMAGE_ID_RE.test(imageId)) return c.json(apiError("validation", "That isn't a cover image id."), 400) as never;
      const wl = c.get("deps").wishlist;
      let bytes: Buffer | null = null;
      try {
        bytes = (await wl?.covers.get(imageId)) ?? null;
      } catch {
        return c.json(apiError("unavailable", "No picture right now."), 503) as never;
      }
      if (!bytes) return c.json(apiError("not_found", "There's no cover with that id."), 404) as never;
      return c.body(new Uint8Array(bytes), 200, {
        "content-type": "image/jpeg",
        "cache-control": "private, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
      }) as never;
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/wishlist",
      tags: [TAG],
      summary: "List the wishlist",
      description: "Every game that is in the backlog and not owned, by title, with its price. `price.effectiveMinor` is your override or the checked price.",
      responses: { 200: json(z.object({ items: z.array(WishlistItemModel) })), 401: e401 },
    }),
    async (c) => c.json({ items: await listWishlist(c.get("deps").db) }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/wishlist",
      tags: [TAG],
      summary: "Add a game to the wishlist",
      description:
        "Creates a backlog game with owned = false, queues its art and a price check. With igdbId, title, year, platform, genre and type (DLC for DLC/expansions) come from IGDB. " +
        "409 when it's already in the tracker (error.details.gameId). Undo with POST /api/activity/{activityId}/undo. Mark it bought with PATCH /api/games/{id} `{owned: true}`.",
      request: body(AddBody),
      responses: { 201: json(mutation(GameModel), "Created"), 400: e400, 401: e401, 409: e409, 502: e502, 503: e503 },
    }),
    async (c) => {
      const deps = c.get("deps");
      const b = c.req.valid("json");
      let igdb = null;
      if (b.igdbId != null) {
        if (!deps.wishlist?.igdb) return unavailable(c, deps.wishlist, "igdb") as never;
        try {
          igdb = await deps.wishlist.igdb.byId(b.igdbId);
        } catch (e) {
          return upstream(c, e) as never;
        }
        if (!igdb) return c.json(apiError("not_found", "IGDB has no game with that id."), 404) as never;
      } else if (!b.title?.trim()) {
        throw new ValidationError("Send an igdbId or a title.");
      }
      try {
        const r = await addToWishlist(
          deps.db,
          { title: igdb?.title ?? b.title!, year: b.year, platform: b.platform, igdb },
          deps.today(),
          sourceOf(c.get("auth")),
        );
        deps.wishlist?.refresher.enqueue([r.result.id]);
        return c.json(r as never, 201);
      } catch (e) {
        if (e instanceof DuplicateGameError) return c.json(apiError("conflict", e.message, { gameId: e.gameId }), 409) as never;
        throw e;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/games/{id}/price",
      tags: [TAG],
      summary: "Set or clear a price by hand",
      description: "A manual price always wins over the checked one and survives price refreshes. overrideMinor is pence; null clears it. Undoable.",
      request: { params: IdParam, ...body(OverrideBody) },
      responses: { 200: json(mutation(PriceModel)), 400: e400, 401: e401, 404: e404 },
    }),
    async (c) => {
      const b = c.req.valid("json");
      return c.json(await setPriceOverride(c.get("deps").db, c.req.valid("param").id, b, sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/price/refresh",
      tags: [TAG],
      summary: "Check one game's price now",
      description: "Checks IsThereAnyDeal (or Steam when there's no key) right away and returns the saved price. Not an undoable change.",
      request: { params: IdParam },
      responses: { 200: json(PriceModel), 401: e401, 404: e404, 502: e502, 503: e503 },
    }),
    async (c) => {
      const deps = c.get("deps");
      const { id } = c.req.valid("param");
      await requireGameRow(deps.db, id);
      if (!deps.wishlist?.enabled) return unavailable(c, deps.wishlist, "prices") as never;
      try {
        const row = await deps.wishlist.refresher.refreshOne(id);
        return c.json(toPriceView(row ?? (await getPriceRow(deps.db, id))), 200);
      } catch (e) {
        return upstream(c, e) as never;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/wishlist/prices/refresh",
      tags: [TAG],
      summary: "Check every wishlist price",
      description: "Queues a price check for all wishlist games; they're checked in the background, a couple of seconds apart. Returns how many were queued.",
      responses: { 202: json(z.object({ queued: z.number().int() }), "Queued"), 401: e401, 503: e503 },
    }),
    async (c) => {
      const wl = c.get("deps").wishlist;
      if (!wl?.enabled) return unavailable(c, wl, "prices") as never;
      return c.json({ queued: await wl.refresher.enqueueAll() }, 202);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/prices/stores",
      tags: [TAG],
      summary: "Store names for the exclude and shown lists",
      description:
        "Stores IsThereAnyDeal knows for your region, as it spells them, plus \"GG.deals key shops\" when GGDEALS_API_KEY is set. Put names in settings.prices.excludedStores or settings.prices.shownStores.",
      responses: { 200: json(z.object({ stores: z.array(z.string()) })), 401: e401 },
    }),
    async (c) => {
      const deps = c.get("deps");
      const { prices } = await getSettings(deps.db);
      return c.json({ stores: (await deps.wishlist?.prices.stores(prices.region)) ?? [] }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/games/{id}/price-history",
      tags: [TAG],
      summary: "A game's price history per store",
      description:
        "One series per store from the saved price points (one per store per day, plus IsThereAnyDeal's past year loaded on the first check). Points are in the order they were seen; draw them as steps. Empty series: nothing recorded yet.",
      request: { params: IdParam, query: z.object({ days: z.coerce.number().int().min(1).max(3650).default(365).openapi({ param: { name: "days", in: "query" }, example: 365 }) }) },
      responses: {
        200: json(
          z.object({
            currency: z.string(),
            series: z.array(z.object({ store: z.string(), kind: z.enum(["retail", "keyshop"]), points: z.array(z.object({ at: z.string(), priceMinor: z.number().int() })) })),
          }),
        ),
        400: e400,
        401: e401,
        404: e404,
      },
    }),
    async (c) => {
      const deps = c.get("deps");
      const { id } = c.req.valid("param");
      await requireGameRow(deps.db, id);
      return c.json(await getPriceHistory(deps.db, id, c.req.valid("query").days), 200);
    },
  );
}
