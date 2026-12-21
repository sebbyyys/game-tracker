import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { backlogRow, chartsSessionsFrom, completedRow, computeCharts, computeDashboard, computeExtraGoals, goalsSessionsFrom, isFirstRun, playingRow, rankPicks, rankWhatNext, type Game } from "@gt/core";
import type { AppEnv } from "../http/context.ts";
import { viewGame, BacklogViewModel, CompletedViewModel, DashboardModel, PlayingViewModel } from "../http/models.ts";
import { errorResponses, IsoDate, json } from "../http/schemas.ts";
import { listWishlist } from "../wishlist/service.ts";
import { getSettings, listGames, listSessions, loadTrackerData } from "../services/index.ts";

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

const int = z.number().int();
const ChartsModel = z
  .object({
    today: IsoDate,
    hoursPerWeek: z.array(z.object({ weekStart: IsoDate, minutes: int, sessions: int })).openapi({ description: "Last 26 weeks, oldest first; weeks start on Monday" }),
    playCalendar: z.object({
      from: IsoDate,
      days: z.array(z.object({ date: IsoDate, minutes: int })),
      totalMinutes: int,
      activeDays: int,
    }),
    startedVsFinished: z.array(z.object({ month: z.string(), started: int, finished: int })).openapi({ description: "Last 12 months, oldest first" }),
    scoreSpread: z.object({ rows: z.array(z.object({ score: int, count: int })), rated: int }),
    backlogOverTime: z.object({
      points: z.array(z.object({ month: z.string(), on: IsoDate, size: int })),
      estimate: z.boolean().openapi({ description: "True when some games have no added date" }),
      missingAddedOn: int,
    }),
    platformsPlayed: z.object({ rows: z.array(z.object({ platform: z.string(), games: int })), noPlatformCount: int, total: int }),
    timeline: z
      .object({
        years: z.array(int).openapi({ description: "Years with at least one bar, newest first" }),
        entries: z
          .array(
            z.object({
              gameId: int,
              title: z.string(),
              start: IsoDate,
              end: IsoDate.openapi({ description: "The finish day, or today while still playing" }),
              state: z.enum(["finished", "playing", "onHold"]),
              startKnown: z.boolean().openapi({ description: "False when only the finish date is known (start = end)" }),
            }),
          )
          .openapi({ description: "One bar per finished playthrough and per game being played, sorted by start" }),
      })
      .openapi({ description: "Play timeline: when each game was started and finished" }),
    timeToFinish: z
      .object({
        buckets: z.array(z.object({ label: z.string(), count: int })),
        noStart: int.openapi({ description: "Finished games with no start date (in no bucket)" }),
      })
      .openapi({ description: "How long finished games took from start to finish" }),
  })
  .openapi("DashboardCharts", { description: "Series for the optional dashboard charts. Durations are minutes." });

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
      const prices = new Map((await listWishlist(db)).map((w) => [w.id, { cutPct: w.price.cutPct, currentMinor: w.price.effectiveMinor }]));
      const next = new Map(rankWhatNext(games, settings, day, prices).map((e) => [e.gameId, e]));
      const pos = (g: Game) => order.get(g.id) ?? Number.MAX_SAFE_INTEGER;
      const rows = [...games]
        .sort((a, b) => pos(a) - pos(b))
        .map((game) => {
          // Title, times and priority are already on `game`; the row keeps only what the table computes.
          const { title: _t, priority: _p, hltbMainMin: _m, hltbExtraMin: _e, hltb100Min: _h, ...row } = backlogRow(game, settings, day, byId);
          return { game: viewGame(game), row: { ...row, whatNext: next.get(game.id)?.score ?? null, whatNextReasons: next.get(game.id)?.reasons ?? [] } };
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
            ? [{ game: viewGame(game), playthrough, row: playingRow(playthrough, game, settings, day, isFirstRun(playthrough, data.playthroughs, data.completions)) }]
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
      const day = q.today ?? today();
      const dash = computeDashboard(data, effective, day);
      const g = settings.goals;
      const hourGoal = g?.weekHours != null || g?.monthHours != null;
      const sessions = hourGoal ? await listSessions(db, { from: goalsSessionsFrom(day) }) : [];
      const extraGoals = computeExtraGoals(data, sessions, g, day);
      return c.json(extraGoals.length ? { ...dash, extraGoals } : dash, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/stats/charts",
      tags: ["Stats"],
      summary: "Optional dashboard charts",
      description:
        "Hours played per week (26 weeks), the play calendar (52 weeks of minutes per day), games started and finished per month, the score spread, backlog size at each month end, platforms of games played, the play timeline, and time to finish. Separate from /api/stats so that response stays as it is.",
      request: { query: z.object({ today: IsoDate.optional().openapi({ description: "Compute as if today were this date" }) }) },
      responses: { 200: json(ChartsModel), 400: e400, 401: e401 },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const day = c.req.valid("query").today ?? today();
      const [data, sessions] = await Promise.all([loadTrackerData(db), listSessions(db, { from: chartsSessionsFrom(day) })]);
      return c.json(computeCharts(data, sessions, day), 200);
    },
  );
}
