import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { backlogRow, completedRow, computeDashboard, playingRow, rankPicks, type Game } from "@gt/core";
import type { AppEnv } from "../http/context.ts";
import { viewGame, BacklogViewModel, CompletedViewModel, DashboardModel, PlayingViewModel } from "../http/models.ts";
import { errorResponses, IsoDate, json } from "../http/schemas.ts";
import { getSettings, listGames, loadTrackerData } from "../services/index.ts";

/** Descending ISO-date compare with nulls last (same order as the dashboard's Now Playing list). */
const dateDescNullsLast = (a: string | null, b: string | null) =>
  a === null ? (b === null ? 0 : 1) : b === null ? -1 : b.localeCompare(a);

const StatsQuery = z.object({
  today: IsoDate.optional().openapi({ description: "Compute as if today were this date (default: the server's today)" }),
  year: z.coerce
    .number()
    .int()
    .min(1900)
    .max(2200)
    .optional()
    .openapi({ description: "Stats year for this request only (default: the saved setting, else the current year)" }),
});

const { 400: e400, 401: e401 } = errorResponses;

export function registerStatsRoutes(app: OpenAPIHono<AppEnv>) {
  // --- Views ------------------------------------------------------------------------------------------------

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/views/backlog",
      tags: ["Views"],
      summary: "Backlog table",
      description: "Every backlog game with its computed row. Owned games come first in pick-rank order, then wishlist games by title.",
      responses: { 200: json(BacklogViewModel), 401: e401 },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const [games, settings] = await Promise.all([listGames(db, { status: "backlog" }), getSettings(db)]);
      const day = today();
      const ranks = rankPicks(games, settings);
      const order = new Map(ranks.map((r, i) => [r.gameId, i]));
      const byId = new Map(ranks.map((r) => [r.gameId, r]));
      const pos = (g: Game) => order.get(g.id) ?? Number.MAX_SAFE_INTEGER;
      const rows = [...games]
        .sort((a, b) => pos(a) - pos(b))
        .map((game) => {
          // Title, times and priority are already on `game`; the row keeps only what the table computes.
          const { title: _t, priority: _p, hltbMainMin: _m, hltbExtraMin: _e, hltb100Min: _h, ...row } = backlogRow(game, settings, day, byId);
          return { game: viewGame(game), row };
        });
      return c.json({ today: day, rows }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/views/playing",
      tags: ["Views"],
      summary: "Now Playing table",
      description: "The active playthrough of every playing game with progress, time left, pace and estimated finish. Most recently played first.",
      responses: { 200: json(PlayingViewModel), 401: e401 },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const [data, settings] = await Promise.all([loadTrackerData(db), getSettings(db)]);
      const day = today();
      const gameById = new Map(data.games.map((g) => [g.id, g]));
      const rows = data.playthroughs
        .flatMap((playthrough) => {
          const game = gameById.get(playthrough.gameId);
          return playthrough.active && game?.status === "playing"
            ? [{ game: viewGame(game), playthrough, row: playingRow(playthrough, game, settings, day) }]
            : [];
        })
        .sort(
          (a, b) =>
            dateDescNullsLast(a.row.lastPlayedOn, b.row.lastPlayedOn) ||
            dateDescNullsLast(a.row.startedOn, b.row.startedOn) ||
            a.row.playthroughId - b.row.playthroughId,
        );
      return c.json({ today: day, rows }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/views/completed",
      tags: ["Views"],
      summary: "Completed table",
      description:
        "One row per completion, newest first. Completed games without a completion record follow with completion and row null.",
      responses: { 200: json(CompletedViewModel), 401: e401 },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const [data, settings] = await Promise.all([loadTrackerData(db), getSettings(db)]);
      const day = today();
      const gameById = new Map(data.games.map((g) => [g.id, g]));
      const withRecord = new Set(data.completions.map((x) => x.gameId));
      const rows = [
        ...[...data.completions]
          .sort((a, b) => b.completedOn.localeCompare(a.completedOn) || b.id - a.id)
          .map((completion) => {
            const game = gameById.get(completion.gameId)!;
            return { game: viewGame(game), completion, row: completedRow(completion, game, settings, day, data.achievements) };
          }),
        ...data.games
          .filter((g) => g.status === "completed" && !withRecord.has(g.id))
          .sort((a, b) => a.title.localeCompare(b.title))
          .map((game) => ({ game: viewGame(game), completion: null, row: null })),
      ];
      return c.json({ today: day, rows }, 200);
    },
  );

  // --- Stats ------------------------------------------------------------------------------------------------

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/stats",
      tags: ["Stats"],
      summary: "Dashboard numbers",
      description:
        "Tiles, goal progress, now playing, up next, recent completions, quick facts, monthly completions, backlog breakdowns, score distribution and completions by platform.",
      request: { query: StatsQuery },
      responses: { 200: json(DashboardModel), 400: e400, 401: e401 },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const q = c.req.valid("query");
      const [data, settings] = await Promise.all([loadTrackerData(db), getSettings(db)]);
      const effective = q.year === undefined ? settings : { ...settings, statsYear: q.year };
      return c.json(computeDashboard(data, effective, q.today ?? today()), 200);
    },
  );
}
