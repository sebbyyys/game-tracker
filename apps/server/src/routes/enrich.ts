import { readFile } from "node:fs/promises";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, isNull, sql } from "drizzle-orm";
import { ART_KINDS, type ArtKind } from "@gt/core";
import { games } from "../db/schema.ts";
import { toGame } from "../db/mappers.ts";
import { artFileForGame, enrichCounts } from "../enrich/enricher.ts";
import type { AppEnv } from "../http/context.ts";
import { GameModel } from "../http/models.ts";
import { errorResponses, IdParam, json } from "../http/schemas.ts";
import { ConflictError, NotFoundError, ValidationError } from "../services/errors.ts";
import { readArtReport } from "../enrich/art-report.ts";
import { checkBytes, customArtFile, CustomArtError, downloadCustomImage, removeCustomArt, writeCustomArt, type CustomExt } from "../enrich/custom-art.ts";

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

const CustomCoverBody = z.object({ url: z.string().min(1).max(2048) }).openapi("CustomCoverRequest");

/** Kinds that have a cached image for this game right now. */
async function presentKinds(dataDir: string, g: { id: number; steamAppId: number | null }): Promise<ArtKind[]> {
  const out: ArtKind[] = [];
  for (const k of ART_KINDS) if (await artFileForGame(dataDir, g, k)) out.push(k);
  return out;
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
      const [g] = await db.select({ id: games.id, steamAppId: games.steamAppId }).from(games).where(and(eq(games.id, id), isNull(games.deletedAt)));
      if (!g) throw new NotFoundError("That game doesn't exist.");
      const custom = (await customArtFile(env.DATA_DIR, id, "header")) != null;
      return c.json({ report: await readArtReport(env.DATA_DIR, id), custom }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/art/custom",
      tags: ["Art"],
      summary: "Set your own cover",
      description:
        "Send JSON {\"url\": \"https://...\"} (the server downloads it: http/https only, never a private or local address, at most 3 redirects, 8 MB, 15 s) or the image itself as multipart/form-data (field \"file\") or a raw image/* body. JPEG, PNG, WebP, AVIF or GIF, checked by content. The cover is used for the hero and header slots and is never replaced by lookups. Not an undoable activity (activityId is not returned); DELETE removes it.",
      request: { params: IdParam },
      responses: { 200: json(GameModel, "The game with its new art version"), 400: e400, 401: e401, 404: e404 },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { db, env } = c.get("deps");
      const [row] = await db.select().from(games).where(and(eq(games.id, id), isNull(games.deletedAt)));
      if (!row) throw new NotFoundError("That game doesn't exist.");
      const ct = (c.req.header("content-type") ?? "").toLowerCase();
      let img: { bytes: Uint8Array; ext: CustomExt };
      try {
        if (ct.includes("application/json")) {
          const parsed = CustomCoverBody.safeParse(await c.req.json().catch(() => null));
          if (!parsed.success) throw new CustomArtError("Paste an image link, or choose a file.");
          img = await downloadCustomImage(parsed.data.url);
        } else if (ct.includes("multipart/form-data")) {
          const file = (await c.req.formData().catch(() => null))?.get("file");
          if (!(file instanceof File)) throw new CustomArtError("Choose an image file to upload.");
          if (file.size > 8 * 1024 * 1024) throw new CustomArtError("That image is larger than 8 MB. Use a smaller one.");
          img = checkBytes(new Uint8Array(await file.arrayBuffer()));
        } else if (ct.startsWith("image/")) {
          img = checkBytes(new Uint8Array(await c.req.arrayBuffer()));
        } else throw new CustomArtError("Send an image link as JSON, or an image file.");
      } catch (e) {
        if (e instanceof CustomArtError) throw new ValidationError(e.message);
        throw e;
      }
      await writeCustomArt(env.DATA_DIR, id, img);
      const kinds: ArtKind[] = ["hero", "header", ...(row.artKinds.includes("logo") ? (["logo"] as const) : [])];
      await db
        .update(games)
        .set({ artStatus: "found", artKinds: kinds, artVersion: sql`${games.artVersion} + 1`, enrichError: null })
        .where(eq(games.id, id));
      const [after] = await db.select().from(games).where(eq(games.id, id));
      return c.json(toGame(after!), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/games/{id}/art/custom",
      tags: ["Art"],
      summary: "Remove your own cover",
      description: "Deletes the custom cover and queues the game for another art lookup (when lookups are on).",
      request: { params: IdParam },
      responses: { 200: json(GameModel, "The game after removal"), 401: e401, 404: e404 },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { db, env, enricher } = c.get("deps");
      const [row] = await db.select().from(games).where(and(eq(games.id, id), isNull(games.deletedAt)));
      if (!row) throw new NotFoundError("That game doesn't exist.");
      await removeCustomArt(env.DATA_DIR, id);
      const kinds = await presentKinds(env.DATA_DIR, row);
      await db
        .update(games)
        .set({
          artStatus: enricher ? null : kinds.length > 0 ? "found" : row.notOnSteam ? "skipped" : "not_found",
          artKinds: kinds,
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
        "A cached Steam (or SteamGridDB, IGDB or Wikipedia) image for the game. Add ?v=<artVersion> (from the game) and the response may be cached for a year; the version changes whenever the art does.",
      request: { params: ArtParams, query: z.object({ v: z.string().optional() }) },
      responses: {
        200: { description: "The image", content: { "image/jpeg": { schema: z.string().openapi({ format: "binary" }) } } },
        401: e401,
        404: e404,
      },
    }),
    async (c) => {
      const { id, kind } = c.req.valid("param");
      const { v } = c.req.valid("query");
      const { db, env } = c.get("deps");
      const [g] = await db
        .select({ id: games.id, steamAppId: games.steamAppId, artKinds: games.artKinds, artVersion: games.artVersion })
        .from(games)
        .where(and(eq(games.id, id), isNull(games.deletedAt)));
      if (!g || !g.artKinds.includes(kind)) throw new NotFoundError("This game has no art of that kind.");
      const f = await artFileForGame(env.DATA_DIR, g, kind);
      if (!f) throw new NotFoundError("This game has no art of that kind.");
      const bytes = await readFile(f.file);
      const immutable = v !== undefined && v === String(g.artVersion);
      return c.body(bytes, 200, {
        "content-type": f.type,
        "cache-control": immutable ? "private, max-age=31536000, immutable" : "private, no-cache",
        "x-content-type-options": "nosniff",
      }) as never;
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
      const [g] = await db.select({ id: games.id }).from(games).where(and(eq(games.id, id), isNull(games.deletedAt)));
      if (!g) throw new NotFoundError("That game doesn't exist.");
      await enricher.refetch(id, { steamAppId: body.steamAppId, notOnSteam: body.notOnSteam });
      const [row] = await db.select().from(games).where(eq(games.id, id));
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
