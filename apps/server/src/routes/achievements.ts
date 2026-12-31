import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { asc, eq, isNull } from "drizzle-orm";
import { ACHIEVEMENT_STATUSES, ACHIEVEMENT_TYPES, achievementSummary, isRare, type Achievement } from "@gt/core";
import type { Db } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { toAchievement } from "../db/mappers.ts";
import { AchievementSync, countTracked, registerSync, syncFor, type SyncStatus } from "../achievements/steam-sync.ts";
import { sourceOf, type AppDeps, type AppEnv } from "../http/context.ts";
import { apiError } from "../http/errors.ts";
import { AchievementModel } from "../http/models.ts";
import { errorResponses, IdParam, IsoDate, json, mutation } from "../http/schemas.ts";
import { SteamError } from "../import/steam.ts";
import { IconCache } from "../achievements/icons.ts";
import { bulkDeleteAchievements, importAchievementList, createAchievement, deleteAchievement, listAchievements, setGameTargets, updateAchievement } from "../services/index.ts";

const TAG = "Achievements";

export const SyncResultModel = z
  .object({
    gameId: z.number().int(),
    title: z.string(),
    added: z.number().int().openapi({ description: "Achievements added to the game's list." }),
    unlocked: z.number().int().openapi({ description: "Achievements newly marked unlocked." }),
    unlockedRare: z.number().int().openapi({ description: "How many of those are rare (under 5% of players have them)." }),
    updated: z.number().int().openapi({ description: "Existing achievements that got Steam's id, rarity or description." }),
    total: z.number().int(),
    unlockedTotal: z.number().int(),
    skipped: z.string().nullable().openapi({ description: "Why nothing was synced, e.g. Steam has no readable achievements for the game." }),
  })
  .openapi("AchievementSyncResult");

const syncRun = {
  at: z.string(),
  games: z.number().int(),
  added: z.number().int(),
  unlocked: z.number().int(),
  unlockedRare: z.number().int().openapi({ description: "How many of the unlocked ones are rare (under 5% of players have them)." }),
  firstRead: z.boolean().openapi({ description: "Everything unlocked came from games read for the first time (old history)." }),
  skipped: z.number().int(),
  stoppedBecause: z.string().nullable(),
  queued: z.number().int().optional().openapi({ description: "Sync all only: games never read before, now being read in the background." }),
};
const SyncRunModel = z.object(syncRun).openapi("AchievementSyncRun");

const SyncStatusModel = z
  .object({
    configured: z.boolean().openapi({ description: "STEAM_API_KEY and STEAM_ID are set." }),
    enabled: z.boolean().openapi({ description: "False when ENRICH=off." }),
    running: z.boolean(),
    lastRunAt: z.string().nullable(),
    lastRun: z.object(syncRun).nullable(),
    nextRunAt: z.string().nullable(),
    tracked: z.number().int().openapi({ description: "Games synced every few hours: playing or completed with a Steam app, plus ones switched on. Other games on automatic are read again after they are played, or about monthly, and are not counted." }),
  })
  .openapi("AchievementSyncStatus");

export const OFF = "Steam achievement sync isn't set up. Add STEAM_API_KEY and STEAM_ID to the server's .env and restart.";
export const ENRICH_OFF = "Steam achievement sync is off because ENRICH=off keeps the server from contacting Steam.";

/** The sync main.ts started, or one built from the environment (tests, no scheduler). Null when Steam isn't configured. */
export function syncOf(deps: AppDeps): AchievementSync | null {
  const found = syncFor(deps.db);
  if (found) return found;
  const { STEAM_API_KEY, STEAM_ID, TZ, ENRICH } = deps.env;
  if (!STEAM_API_KEY || !STEAM_ID) return null;
  const sync = new AchievementSync(deps.db, { apiKey: STEAM_API_KEY, steamId: STEAM_ID, timeZone: TZ }, { enabled: ENRICH });
  registerSync(deps.db, sync);
  return sync;
}

const iconCaches = new WeakMap<AppDeps, IconCache>();
const iconCacheOf = (deps: AppDeps) => {
  let c = iconCaches.get(deps);
  if (!c) iconCaches.set(deps, (c = new IconCache(deps.env.DATA_DIR, deps.env.ENRICH, deps.iconFetch)));
  return c;
};

const fields = {
  description: z.string().nullable().optional(),
  type: z.enum(ACHIEVEMENT_TYPES).optional().openapi({ description: 'Defaults to "Base".' }),
  status: z.enum(ACHIEVEMENT_STATUSES).optional().openapi({ description: 'Defaults to "Locked".' }),
  unlockedOn: IsoDate.nullable().optional(),
  rarityPct: z.number().min(0).max(100).nullable().optional().openapi({ description: "Share of players who unlocked it, 0–100. Under 5 counts as rare." }),
  notes: z.string().nullable().optional(),
  target: z.boolean().optional().openapi({ description: "Going for this achievement. Defaults to false; stays true after it unlocks." }),
};

const AchievementCreate = z
  .object({ gameId: z.number().int().positive(), name: z.string().openapi({ example: "Platinum" }), ...fields })
  .openapi("AchievementCreate");

const AchievementPatch = z.object({ name: z.string().optional(), ...fields }).openapi("AchievementPatch");

const AchievementSummaryModel = z
  .object({
    gameId: z.number().int(),
    title: z.string(),
    total: z.number().int(),
    unlocked: z.number().int(),
    pct: z.number().openapi({ description: "unlocked / total, 0–1" }),
    complete: z.boolean(),
    rareCount: z.number().int().openapi({ description: "Achievements with rarity under 5%" }),
  })
  .openapi("AchievementSummary");

const ImportBody = z
  .object({
    rows: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(300),
          description: z.string().max(2000).nullable().optional(),
          hidden: z.boolean().optional(),
          unlocked: z.boolean().optional(),
          unlockedOn: IsoDate.nullable().optional(),
          rarityPct: z.number().min(0).max(100).nullable().optional(),
        }),
      )
      .min(1)
      .max(2000),
  })
  .openapi("AchievementImportBody");
const ImportResult = z.object({ created: z.number().int(), updated: z.number().int(), unchanged: z.number().int() }).openapi("AchievementImportResult");

const BulkDeleteBody = z.object({ ids: z.array(z.number().int().positive()).min(1).max(1000) }).openapi("BulkDeleteBody");
const BulkDeleteResult = z
  .object({ count: z.number().int(), ignored: z.array(z.number().int()).openapi({ description: "Ids that weren't found (or were already deleted)." }) })
  .openapi("BulkDeleteResult");

const TargetsBody = z
  .object({
    target: z.boolean().openapi({ description: "true marks them as targets, false clears them." }),
    ids: z.array(z.number().int().positive()).max(5000).optional().openapi({ description: "Only these achievements of the game. Leave out for all of them." }),
    onlyLocked: z.boolean().optional().openapi({ description: "When marking, skip achievements that are already unlocked." }),
  })
  .openapi("AchievementTargetsBody");

/** All achievements of non-deleted games, with the game title. */
async function loadAll(db: Db): Promise<{ a: Achievement; title: string }[]> {
  const { achievements, games } = schema;
  const rows = await db
    .select({ a: achievements, title: games.title })
    .from(achievements)
    .innerJoin(games, eq(games.id, achievements.gameId))
    .where(isNull(games.deletedAt))
    .orderBy(asc(achievements.id));
  return rows.map((r) => ({ a: toAchievement(r.a), title: r.title }));
}

export function registerAchievementsRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/achievements/summary",
      tags: [TAG],
      summary: "Unlock progress per game",
      description: "One row per game that has achievements: total, unlocked, completion share and how many are rare (rarity under 5%). Sorted by title.",
      responses: { 200: json(z.array(AchievementSummaryModel)), 401: errorResponses[401] },
    }),
    async (c) => {
      const all = await loadAll(c.get("deps").db);
      const titles = new Map<number, string>();
      const rare = new Map<number, number>();
      for (const { a, title } of all) {
        titles.set(a.gameId, title);
        if (isRare(a)) rare.set(a.gameId, (rare.get(a.gameId) ?? 0) + 1);
      }
      const out = achievementSummary(all.map((r) => r.a))
        .map((s) => ({ ...s, title: titles.get(s.gameId) ?? "", rareCount: rare.get(s.gameId) ?? 0 }))
        .sort((x, y) => x.title.localeCompare(y.title, undefined, { sensitivity: "base" }) || x.gameId - y.gameId);
      return c.json(out, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/achievements",
      tags: [TAG],
      summary: "List achievements",
      description: "Achievements of one game (`gameId`), or of every game when `gameId` is left out. Ordered by id.",
      request: {
        query: z.object({ gameId: z.coerce.number().int().positive().optional().openapi({ param: { name: "gameId", in: "query" }, example: 1 }) }),
      },
      responses: { 200: json(z.array(AchievementModel)), 400: errorResponses[400], 401: errorResponses[401], 404: errorResponses[404] },
    }),
    async (c) => {
      const { db } = c.get("deps");
      const { gameId } = c.req.valid("query");
      const list = gameId === undefined ? (await loadAll(db)).map((r) => r.a) : await listAchievements(db, gameId);
      return c.json(list, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/achievements/{id}/icon",
      tags: [TAG],
      summary: "An achievement's Steam icon",
      description:
        "The icon Steam gives the achievement, fetched by the server once and cached (the browser never contacts Steam). `gray=1` returns the locked version. " +
        "404 when the achievement has no icon, or ENRICH=off and it isn't cached yet. Cached by the browser for a year.",
      request: {
        params: IdParam,
        query: z.object({ gray: z.enum(["0", "1"]).optional().openapi({ param: { name: "gray", in: "query" }, description: "1 for the grayscale (locked) icon." }) }),
      },
      responses: { 200: { description: "JPEG image", content: { "image/jpeg": { schema: { type: "string", format: "binary" } } } }, 304: { description: "Not modified" }, 401: errorResponses[401], 404: errorResponses[404] },
    }),
    async (c) => {
      const deps = c.get("deps");
      const { id } = c.req.valid("param");
      const { gray } = c.req.valid("query");
      const [row] = await deps.db.select({ url: schema.achievements.iconUrl, grayUrl: schema.achievements.iconGrayUrl }).from(schema.achievements).where(eq(schema.achievements.id, id));
      const url = gray === "1" ? (row?.grayUrl ?? row?.url) : (row?.url ?? row?.grayUrl);
      const icon = url ? await iconCacheOf(deps).get(url) : null;
      if (!icon) return c.json(apiError("not_found", "That achievement has no icon."), 404) as never;
      const etag = `"${icon.hash}"`;
      const headers = { etag, "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff" };
      if (c.req.header("if-none-match") === etag) return c.body(null, 304, headers) as never;
      return c.body(new Uint8Array(icon.bytes), 200, { ...headers, "content-type": "image/jpeg" }) as never;
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/achievements",
      tags: [TAG],
      summary: "Add an achievement to a game",
      description: "Creates one achievement. Returns it with the activity id for undo.",
      request: { body: { required: true, content: { "application/json": { schema: AchievementCreate } } } },
      responses: { 201: json(mutation(AchievementModel), "Created"), ...errorResponses },
    }),
    async (c) => {
      const { gameId, ...input } = c.req.valid("json");
      const r = await createAchievement(c.get("deps").db, gameId, input, sourceOf(c.get("auth")), c.get("deps").today());
      return c.json(r, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/achievements/{id}",
      tags: [TAG],
      summary: "Edit an achievement",
      description: 'Change any field, e.g. `{"status": "Unlocked", "unlockedOn": "2026-12-12"}`. Fields left out keep their value; `null` clears an optional field.',
      request: { params: IdParam, body: { required: true, content: { "application/json": { schema: AchievementPatch } } } },
      responses: { 200: json(mutation(AchievementModel)), ...errorResponses },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const r = await updateAchievement(c.get("deps").db, id, c.req.valid("json"), sourceOf(c.get("auth")), c.get("deps").today());
      return c.json(r, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/achievements/{id}",
      tags: [TAG],
      summary: "Delete an achievement",
      description: "Removes the achievement. Can be undone from the activity log.",
      request: { params: IdParam },
      responses: { 200: json(mutation(AchievementModel)), ...errorResponses },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const r = await deleteAchievement(c.get("deps").db, id, sourceOf(c.get("auth")));
      return c.json(r, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/achievements/targets",
      tags: [TAG],
      summary: "Set or clear targets for a game",
      description: "Marks all of the game's achievements (or the listed `ids`) as targets, or clears them, in one undoable activity. Returns how many changed.",
      request: { params: IdParam, body: { required: true, content: { "application/json": { schema: TargetsBody } } } },
      responses: { 200: json(mutation(z.object({ count: z.number().int() }))), ...errorResponses },
    }),
    async (c) => c.json(await setGameTargets(c.get("deps").db, c.req.valid("param").id, c.req.valid("json"), sourceOf(c.get("auth"))), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/achievements/import",
      tags: [TAG],
      summary: "Import a list of achievements into a game",
      description:
        "Up to 2000 rows of `{name, description?, hidden?, unlocked?, unlockedOn?, rarityPct?}`, in one undoable activity. Rows are matched to the game's achievements by name, ignoring case, so importing a list twice adds nothing. " +
        "New rows become hand-added achievements; an existing one only gets a description when it has none. 400 when there is nothing new.",
      request: { params: IdParam, body: { required: true, content: { "application/json": { schema: ImportBody } } } },
      responses: { 200: json(mutation(ImportResult)), ...errorResponses },
    }),
    async (c) => c.json(await importAchievementList(c.get("deps").db, c.req.valid("param").id, c.req.valid("json").rows, sourceOf(c.get("auth")), c.get("deps").today()), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/achievements/bulk-delete",
      tags: [TAG],
      summary: "Delete several achievements",
      description: "Deletes up to 1000 achievements in one undoable activity. Ids that don't exist are ignored and listed in `ignored`.",
      request: { body: { content: { "application/json": { schema: BulkDeleteBody } }, required: true } },
      responses: { 200: json(mutation(BulkDeleteResult)), ...errorResponses },
    }),
    async (c) => c.json(await bulkDeleteAchievements(c.get("deps").db, c.req.valid("json").ids, sourceOf(c.get("auth"))), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/achievements/sync",
      tags: [TAG],
      summary: "Sync a game's achievements from Steam now",
      description:
        "Adds the game's full Steam achievement list (locked ones too) and marks the ones unlocked on Steam, whatever the game's tracking setting. " +
        "Manually unlocked ones stay unlocked; nothing is deleted. `activityId` is null when nothing changed. 409 when the game has no Steam app, 503 when Steam isn't set up or is busy.",
      request: { params: IdParam },
      responses: {
        200: json(z.object({ result: SyncResultModel, activityId: z.number().int().nullable() })),
        401: errorResponses[401],
        404: errorResponses[404],
        409: errorResponses[409],
        503: { description: "Steam isn't set up, is switched off, or is busy.", content: { "application/json": { schema: z.object({ error: z.object({ code: z.string(), message: z.string() }) }) } } },
      },
    }),
    async (c) => {
      const deps = c.get("deps");
      const { id } = c.req.valid("param");
      const sync = syncOf(deps);
      if (!sync) return c.json(apiError("unavailable", OFF), 503);
      if (!deps.env.ENRICH) return c.json(apiError("unavailable", ENRICH_OFF), 503);
      try {
        return c.json(await sync.syncGame(id, sourceOf(c.get("auth"))), 200);
      } catch (e) {
        if (e instanceof SteamError) return c.json(apiError("unavailable", e.message), 503);
        throw e;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/achievements/sync",
      tags: [TAG],
      summary: "Sync every tracked game from Steam now",
      description:
        "Every tracked game you are playing, and other tracked games that were not synced in the last 6 hours, oldest first, at Steam's usual pace. " +
        "Then the other games on automatic that Steam says were played since their last read (also at most every 6 hours). " +
        "Games never read (backlog ones too) are not waited for: `queued` counts them, and they are read in the background right after, 20 a minute. " +
        "`stoppedBecause` says why it ended early (Steam busy, a run already going). 503 when Steam isn't set up or is switched off.",
      responses: {
        200: json(SyncRunModel),
        401: errorResponses[401],
        503: { description: "Steam isn't set up or is switched off.", content: { "application/json": { schema: z.object({ error: z.object({ code: z.string(), message: z.string() }) }) } } },
      },
    }),
    async (c) => {
      const deps = c.get("deps");
      const sync = syncOf(deps);
      if (!sync) return c.json(apiError("unavailable", OFF), 503);
      if (!deps.env.ENRICH) return c.json(apiError("unavailable", ENRICH_OFF), 503);
      return c.json(await sync.run({ asked: true }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/achievements/sync/status",
      tags: [TAG],
      summary: "Steam achievement sync status",
      description: "Whether sync is set up, when it last ran and runs next, and how many games it covers.",
      responses: { 200: json(SyncStatusModel), 401: errorResponses[401] },
    }),
    async (c) => {
      const deps = c.get("deps");
      const sync = syncOf(deps);
      const status: SyncStatus = sync
        ? { ...(await sync.status()), enabled: deps.env.ENRICH }
        : { configured: false, enabled: deps.env.ENRICH, running: false, lastRunAt: null, lastRun: null, nextRunAt: null, tracked: await countTracked(deps.db) };
      return c.json(status, 200);
    },
  );
}
