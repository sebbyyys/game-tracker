import { readFile } from "node:fs/promises";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq, isNull, sql } from "drizzle-orm";
import { ART_KINDS, shapeOf, slotForShape, type ArtSlot } from "@gt/core";
import type { Db } from "../db/client.ts";
import { games } from "../db/schema.ts";
import { toGame } from "../db/mappers.ts";
import { artFileForGame, fetchedKinds, fetchedShapes, kindsWithOwn, ownArt, sortOne } from "../enrich/art-slots.ts";
import { enrichCounts } from "../enrich/enricher.ts";
import { imageSize } from "../enrich/image-size.ts";
import type { AppEnv } from "../http/context.ts";
import { GameModel } from "../http/models.ts";
import { errorResponses, IdParam, json } from "../http/schemas.ts";
import { ConflictError, NotFoundError, ValidationError } from "../services/errors.ts";
import { readArtReport } from "../enrich/art-report.ts";
import { forgetPictures } from "./gameinfo.ts";
import { checkBytes, CustomArtError, downloadCustomImage, removeCustomArt, removeCustomFile, writeCustomArt, type CustomExt } from "../enrich/custom-art.ts";

const { 400: e400, 401: e401, 404: e404, 409: e409 } = errorResponses;

const ArtParams = IdParam.extend({
  kind: z.enum(ART_KINDS).openapi({ param: { name: "kind", in: "path" }, description: "hero: wide banner; header: 460×215 store image; logo: transparent title logo." }),
});

const EnrichBody = z
  .object({
    steamAppId: z
      .number()
      .int()
      .positive()
      .nullable()
      .optional()
      .openapi({ description: "Pin this Steam app (the number in a store.steampowered.com/app/<id> link). null: search by title again. Omit to keep the current match." }),
    notOnSteam: z.boolean().optional().openapi({ description: "true: no art for this game; only look for a Backloggd link." }),
  })
  .openapi("EnrichRequest");

const EnrichStatus = z
  .object({
    enabled: z.boolean().openapi({ description: "False when ENRICH=off: nothing is fetched." }),
    paused: z.boolean().openapi({ description: "Lookups are paused after a network failure or rate limit, and resume by themselves." }),
    current: z.number().int().nullable().openapi({ description: "Game being looked up right now." }),
    lastError: z.string().nullable(),
    queued: z.number().int(),
    found: z.number().int(),
    notFound: z.number().int(),
    skipped: z.number().int(),
    error: z.number().int(),
    missingBackloggd: z.number().int(),
    missingHltb: z.number().int(),
  })
  .openapi("EnrichStatus");

const EnrichSources = z
  .object({
    enrich: z.boolean().openapi({ description: "Outside lookups are on (ENRICH is not off)." }),
    steam: z.boolean().openapi({ description: "STEAM_API_KEY and STEAM_ID are both set." }),
    igdb: z.boolean().openapi({ description: "IGDB_CLIENT_ID and IGDB_CLIENT_SECRET are both set." }),
    steamgriddb: z.boolean(),
    itad: z.boolean().openapi({ description: "IsThereAnyDeal key set." }),
    ggdeals: z.boolean().openapi({ description: "GG.deals key set." }),
    wikipedia: z.boolean().openapi({ description: "Keyless; on whenever lookups are on." }),
  })
  .openapi("EnrichSources");

const ArtReportModel = z
  .object({
    report: z
      .object({
        steam: z.string(),
        steamgriddb: z.string(),
        igdb: z.string(),
        wikipedia: z.string(),
        checkedAt: z.string(),
      })
      .nullable()
      .openapi({ description: "What each source said at the last lookup, in short phrases (\"found\", \"no match\", \"no key\", \"blocked (HTTP 403)\"...). Null before the first lookup." }),
    custom: z.boolean().openapi({ description: "A cover you set yourself is in use." }),
  })
  .openapi("ArtReport");

const SlotQuery = z.object({
  slot: z.enum(["cover", "banner"]).optional().openapi({ param: { name: "slot", in: "query" }, description: "cover: the tall picture; banner: the wide one." }),
});

const COLUMNS = { cover: { file: "customCover", focus: "coverFocus" }, banner: { file: "customBanner", focus: "bannerFocus" } } as const;

/** Sorts a single cover from before the slots (when readable) and returns the game as it then is. */
async function sortedRow(db: Db, dataDir: string, id: number) {
  const where = and(eq(games.id, id), isNull(games.deletedAt));
  let [row] = await db.select().from(games).where(where);
  if (!row) throw new NotFoundError("That game doesn't exist.");
  if (await sortOne(db, dataDir, row)) [row] = await db.select().from(games).where(where);
  return row!;
}

const CustomCoverBody = z.object({ url: z.string().min(1).max(2048) }).openapi("CustomCoverRequest");

/** The picture a request carries: a link to download, an uploaded file or the image itself. One set of limits and checks. */
export async function readPicture(c: Context): Promise<{ bytes: Uint8Array; ext: CustomExt }> {
  const ct = (c.req.header("content-type") ?? "").toLowerCase();
  try {
    if (ct.includes("application/json")) {
      const parsed = CustomCoverBody.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new CustomArtError("Paste an image link, or choose a file.");
      return await downloadCustomImage(parsed.data.url);
    }
    if (ct.includes("multipart/form-data")) {
      const file = (await c.req.formData().catch(() => null))?.get("file");
      if (!(file instanceof File)) throw new CustomArtError("Choose an image file to upload.");
      if (file.size > 8 * 1024 * 1024) throw new CustomArtError("That image is larger than 8 MB. Use a smaller one.");
      return checkBytes(new Uint8Array(await file.arrayBuffer()));
    }
    if (ct.startsWith("image/")) return checkBytes(new Uint8Array(await c.req.arrayBuffer()));
    throw new CustomArtError("Send an image link as JSON, or an image file.");
  } catch (e) {
    if (e instanceof CustomArtError) throw new ValidationError(e.message);
    throw e;
  }
}

/** An image file as a response; `immutable` when the address names the current art version. */
export async function image(c: Context, f: { file: string; type: string }, immutable: boolean) {
  return c.body(await readFile(f.file), 200, {
    "content-type": f.type,
    "cache-control": immutable ? "private, max-age=31536000, immutable" : "private, no-cache",
    "x-content-type-options": "nosniff",
  }) as never;
}

const OFF_MESSAGE = "Art and link lookup is off (ENRICH=off in the server's settings).";

export function registerEnrichRoutes(app: OpenAPIHono<AppEnv>) {
  // Registered before /art/{kind} so "report" and "custom" are never read as an art kind.
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/games/{id}/art/report",
      tags: ["Art"],
      summary: "Where a game's art came from",
      description: "What each art source (Steam, SteamGridDB, IGDB, Wikipedia) answered at the last lookup, so a missing cover can be explained. Never includes keys or addresses.",
      request: { params: IdParam },
      responses: { 200: json(ArtReportModel), 401: e401, 404: e404 },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { db, env } = c.get("deps");
      const [g] = await db.select({ id: games.id, customCover: games.customCover, customBanner: games.customBanner }).from(games).where(and(eq(games.id, id), isNull(games.deletedAt)));
      if (!g) throw new NotFoundError("That game doesn't exist.");
      const custom = (await ownArt(env.DATA_DIR, g)).any;
      return c.json({ report: await readArtReport(env.DATA_DIR, id), custom }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/games/{id}/art/custom",
      tags: ["Art"],
      summary: "Your own picture of one slot",
      description: "The file you set for the slot (cover: tall, banner: wide). Add ?v=<artVersion> for a long cache. 404 when the slot has none.",
      request: { params: IdParam, query: z.object({ slot: z.enum(["cover", "banner"]).openapi({ param: { name: "slot", in: "query" } }), v: z.string().optional() }) },
      responses: { 200: { description: "The image", content: { "image/jpeg": { schema: z.string().openapi({ format: "binary" }) } } }, 401: e401, 404: e404 },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { slot, v } = c.req.valid("query");
      const { db, env } = c.get("deps");
      const [g] = await db
        .select({ id: games.id, customCover: games.customCover, customBanner: games.customBanner, artVersion: games.artVersion })
        .from(games)
        .where(and(eq(games.id, id), isNull(games.deletedAt)));
      const f = g ? (await ownArt(env.DATA_DIR, g))[slot] : null;
      if (!g || !f) throw new NotFoundError("This game has no picture of yours there.");
      return image(c, f, v !== undefined && v === String(g.artVersion));
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/art/custom",
      tags: ["Art"],
      summary: "Set your own cover or banner",
      description:
        "Send JSON {\"url\": \"https://...\"} (the server downloads it: http/https only, never a private or local address, at most 3 redirects, 8 MB, 15 s) or the image itself as multipart/form-data (field \"file\") or a raw image/* body. JPEG, PNG, WebP, AVIF or GIF, checked by content. " +
        "?slot=cover sets the tall picture, ?slot=banner the wide one; without it the picture's shape decides (wider than 1.2:1 is a banner). Your pictures are never replaced by lookups. Not an undoable activity (activityId is not returned); DELETE removes them.",
      request: { params: IdParam, query: SlotQuery },
      responses: { 200: json(GameModel, "The game with its new art version"), 400: e400, 401: e401, 404: e404 },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { db, env } = c.get("deps");
      let row = await sortedRow(db, env.DATA_DIR, id);
      const img = await readPicture(c);
      const size = imageSize(img.bytes);
      const slot: ArtSlot = c.req.valid("query").slot ?? (size ? slotForShape(shapeOf(size.width, size.height)) : "cover");
      const { legacy } = await ownArt(env.DATA_DIR, row);
      const previous = row[COLUMNS[slot].file];
      const name = await writeCustomArt(env.DATA_DIR, id, slot, img);
      if (previous && previous !== name) await removeCustomFile(env.DATA_DIR, id, previous);
      // An old single cover whose size can't be read stays in use: as the other slot's picture.
      const other = slot === "cover" ? "banner" : "cover";
      const fetched = await fetchedKinds(env.DATA_DIR, row);
      await db
        .update(games)
        .set({
          [COLUMNS[slot].file]: name,
          [COLUMNS[slot].focus]: null,
          ...(legacy ? { [COLUMNS[other].file]: legacy.name } : {}),
          artStatus: "found",
          artKinds: kindsWithOwn(fetched),
          artFetched: await fetchedShapes(env.DATA_DIR, row),
          artVersion: sql`${games.artVersion} + 1`,
          enrichError: null,
        })
        .where(eq(games.id, id));
      [row] = (await db.select().from(games).where(eq(games.id, id))) as [typeof row];
      return c.json(toGame(row), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/games/{id}/art/custom",
      tags: ["Art"],
      summary: "Remove your own pictures",
      description: "Deletes your picture of the slot (?slot=cover or banner), or both without it, and queues the game for another art lookup (when lookups are on).",
      request: { params: IdParam, query: SlotQuery },
      responses: { 200: json(GameModel, "The game after removal"), 401: e401, 404: e404 },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { slot } = c.req.valid("query");
      const { db, env, enricher } = c.get("deps");
      const row = await sortedRow(db, env.DATA_DIR, id);
      const gone: { customCover?: null; coverFocus?: null; customBanner?: null; bannerFocus?: null } = {};
      for (const s of slot ? [slot] : (["cover", "banner"] as const)) {
        const name = row[COLUMNS[s].file];
        if (name == null) continue;
        await removeCustomFile(env.DATA_DIR, id, name);
        Object.assign(gone, { [COLUMNS[s].file]: null, [COLUMNS[s].focus]: null });
      }
      if (!slot) await removeCustomArt(env.DATA_DIR, id);
      const own = await ownArt(env.DATA_DIR, { ...row, ...gone });
      const fetched = await fetchedKinds(env.DATA_DIR, row);
      const kinds = own.any ? kindsWithOwn(fetched) : fetched;
      await db
        .update(games)
        .set({
          ...gone,
          artStatus: enricher ? null : kinds.length > 0 ? "found" : row.notOnSteam ? "skipped" : "not_found",
          artKinds: kinds,
          artFetched: own.any ? await fetchedShapes(env.DATA_DIR, row) : null,
          artVersion: sql`${games.artVersion} + 1`,
          enrichError: null,
        })
        .where(eq(games.id, id));
      enricher?.kick();
      const [after] = await db.select().from(games).where(eq(games.id, id));
      return c.json(toGame(after!), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/games/{id}/art/{kind}",
      tags: ["Art"],
      summary: "Game art image",
      description:
        "A cached Steam (or SteamGridDB, IGDB or Wikipedia) image for the game. Header and hero are wide: your banner comes first, then fetched wide art, then your cover. ?fetched=wide or tall leaves your own pictures out and asks for fetched art of that shape. " +
        "Add ?v=<artVersion> (from the game) and the response may be cached for a year; the version changes whenever the art does.",
      request: { params: ArtParams, query: z.object({ v: z.string().optional(), fetched: z.enum(["wide", "tall"]).optional() }) },
      responses: {
        200: { description: "The image", content: { "image/jpeg": { schema: z.string().openapi({ format: "binary" }) } } },
        401: e401,
        404: e404,
      },
    }),
    async (c) => {
      const { id, kind } = c.req.valid("param");
      const { v, fetched } = c.req.valid("query");
      const { db, env, enricher } = c.get("deps");
      const [g] = await db
        .select({ id: games.id, steamAppId: games.steamAppId, artKinds: games.artKinds, artVersion: games.artVersion, customCover: games.customCover, customBanner: games.customBanner })
        .from(games)
        .where(and(eq(games.id, id), isNull(games.deletedAt)));
      if (!g || !g.artKinds.includes(kind)) throw new NotFoundError("This game has no art of that kind.");
      const f = await artFileForGame(env.DATA_DIR, g, kind, fetched);
      if (!f) {
        // The game says it has this one but the file is gone: fetch it again. This request still finds nothing.
        if (!fetched) await enricher?.heal(id);
        throw new NotFoundError("This game has no art of that kind.");
      }
      return image(c, f, v !== undefined && v === String(g.artVersion));
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/enrich",
      tags: ["Art"],
      summary: "Look up art and links again",
      description:
        "Queues the game for another Steam art + Backloggd lookup (Backloggd only fills an empty link). Returns at once; poll the game for artStatus. 409 when ENRICH=off.",
      request: { params: IdParam, body: { content: { "application/json": { schema: EnrichBody } }, required: false } },
      responses: { 202: json(GameModel, "Queued"), 400: e400, 401: e401, 404: e404, 409: e409 },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const body = (c.req.header("content-type")?.includes("json") ? c.req.valid("json") : {}) ?? {};
      const { db, enricher } = c.get("deps");
      if (!enricher) throw new ConflictError(OFF_MESSAGE);
      const [g] = await db.select({ id: games.id, steamAppId: games.steamAppId }).from(games).where(and(eq(games.id, id), isNull(games.deletedAt)));
      if (!g) throw new NotFoundError("That game doesn't exist.");
      await enricher.refetch(id, { steamAppId: body.steamAppId, notOnSteam: body.notOnSteam });
      const [row] = await db.select().from(games).where(eq(games.id, id));
      for (const app of [g.steamAppId, row!.steamAppId]) if (app != null) forgetPictures(app);
      return c.json(toGame(row!), 202);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/enrich",
      tags: ["Art"],
      summary: "Art and link lookup status",
      description: "Counts by art status, plus how many games still need a Backloggd or HowLongToBeat link.",
      responses: { 200: json(EnrichStatus), 401: e401 },
    }),
    async (c) => {
      const { enricher } = c.get("deps");
      if (!enricher) {
        return c.json({ enabled: false, paused: false, current: null, lastError: null, ...(await enrichCounts(c.get("deps").db)) }, 200);
      }
      return c.json({ enabled: true, paused: enricher.paused, current: enricher.current, lastError: enricher.lastError, ...(await enricher.counts()) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/enrich/missing",
      tags: ["Art"],
      summary: "Look up every game without art again",
      description: "Re-queues games whose last lookup found nothing or failed. 409 when ENRICH=off.",
      responses: { 200: json(z.object({ queued: z.number().int() })), 401: e401, 409: e409 },
    }),
    async (c) => {
      const { enricher } = c.get("deps");
      if (!enricher) throw new ConflictError(OFF_MESSAGE);
      return c.json({ queued: await enricher.queueMissing() }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/enrich/sources",
      tags: ["Art"],
      summary: "Which outside sources are set up",
      description: "True or false per source, from the server's environment. Never returns a key.",
      responses: { 200: json(EnrichSources), 401: e401 },
    }),
    async (c) => {
      const { env } = c.get("deps");
      const on = !!env.ENRICH;
      return c.json(
        {
          enrich: on,
          steam: !!env.STEAM_API_KEY && !!env.STEAM_ID,
          igdb: !!env.IGDB_CLIENT_ID && !!env.IGDB_CLIENT_SECRET,
          steamgriddb: !!env.STEAMGRIDDB_API_KEY,
          itad: !!env.ITAD_API_KEY,
          ggdeals: !!env.GGDEALS_API_KEY,
          wikipedia: on,
        },
        200,
      );
    },
  );
}
