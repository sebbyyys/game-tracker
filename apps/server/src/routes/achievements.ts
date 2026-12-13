import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { asc, eq, isNull } from "drizzle-orm";
import { ACHIEVEMENT_STATUSES, ACHIEVEMENT_TYPES, achievementSummary, isRare, type Achievement } from "@gt/core";
import type { Db } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { toAchievement } from "../db/mappers.ts";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { AchievementModel } from "../http/models.ts";
import { errorResponses, IdParam, IsoDate, json, mutation } from "../http/schemas.ts";
import { createAchievement, deleteAchievement, listAchievements, updateAchievement } from "../services/index.ts";

const TAG = "Achievements";

const fields = {
  description: z.string().nullable().optional(),
  type: z.enum(ACHIEVEMENT_TYPES).optional().openapi({ description: 'Defaults to "Base".' }),
  status: z.enum(ACHIEVEMENT_STATUSES).optional().openapi({ description: 'Defaults to "Locked".' }),
  unlockedOn: IsoDate.nullable().optional(),
  rarityPct: z.number().min(0).max(100).nullable().optional().openapi({ description: "Share of players who unlocked it, 0–100. Under 5 counts as rare." }),
  notes: z.string().nullable().optional(),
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
      const r = await createAchievement(c.get("deps").db, gameId, input, sourceOf(c.get("auth")));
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
      const r = await updateAchievement(c.get("deps").db, id, c.req.valid("json"), sourceOf(c.get("auth")));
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
}
