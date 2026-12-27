import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { backlogAge, backlogRow, chartsSessionsFrom, completedRow, computeCharts, computeDashboard, computeExtraGoals, genreSpread, lookBack, playingHabits, playTimeOfDay, rankPicks, rankWhatNext, recentPace, people, releaseAgeSplit, spending, yearOf, type Game } from "@gt/core";
import type { AppEnv } from "../http/context.ts";
import { viewGame, BacklogViewModel, CompletedViewModel, DashboardModel, PlayingViewModel } from "../http/models.ts";
import { errorResponses, IsoDate, json } from "../http/schemas.ts";
import { listWishlist } from "../wishlist/service.ts";
import { backlogCreatedDays, getSettings, listGames, listSessions, loadTrackerData } from "../services/index.ts";
import { playingRows } from "../services/playing.ts";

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
      estimate: z.boolean().openapi({ description: 'True when some games have no "Got it on" date' }),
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

const InsightsModel = z
  .object({
    lookBack: z
      .array(
        z.object({
          gameId: int,
          title: z.string(),
          kind: z.enum(["finished", "started", "played"]),
          date: IsoDate.openapi({ description: "The real day it happened" }),
          monthsAgo: int.openapi({ description: "The mark it is shown under: 1, 3, 6, or whole years (12, 24, ...)" }),
          exact: z.boolean().openapi({ description: "False when the day is near the mark rather than on it" }),
          score: int.nullable(),
        }),
      )
      .openapi({ description: "What was finished, started or played around this day in the past; at most three, oldest first" }),
    backlogAge: z
      .object({
        total: int,
        known: int.openapi({ description: "Games whose wait is known; only these are in the numbers" }),
        unknownImport: int.openapi({ description: "Left out: their only date is the day everything was imported" }),
        unknownNoDate: int.openapi({ description: "Left out: no date at all" }),
        median: z.object({ days: int, months: int }).nullable().openapi({ description: "Half of the known games have waited at least this long; null with fewer than four" }),
        buckets: z.array(z.object({ label: z.string(), count: int })),
        oldest: z.array(z.object({ gameId: int, title: z.string(), since: IsoDate, days: int, months: int })).openapi({ description: "The five waiting longest" }),
      })
      .openapi({ description: "How long backlog games have waited, since the later of the day added and the last finish" }),
    genres: z
      .object({
        rows: z.array(z.object({ name: z.string(), owned: int, started: int, finished: int })).openapi({ description: "Most owned first" }),
        known: int.openapi({ description: "Library games with a genre" }),
        unknown: int.openapi({ description: "Library games with none" }),
      })
      .openapi({ description: "Owned, started and finished games per genre, without the wishlist. A game counts under each of its genres." }),
    releaseAge: z
      .object({
        year: int.openapi({ description: "The stats year" }),
        total: int.openapi({ description: "Minutes of play in that year: logged sessions, plus hours a run only has as a total, in the year it was finished or last played" }),
        groups: z.array(z.object({ id: z.enum(["new", "recent", "older", "classic", "unknown"]), label: z.string(), minutes: int })).openapi({ description: "Newest first; unknown is there only when it has time" }),
      })
      .openapi({ description: "That year's play time by how old each game was in it. A release after the play year counts as out that year." }),
    habits: z
      .object({
        weeks: int.openapi({ description: "Complete weeks (Monday to Sunday) behind the usual range: at most 52, none before the first day played" }),
        usual: z.object({ from: int, to: int }).nullable().openapi({ description: "25th to 75th percentile of minutes a week, to the quarter hour; null with under 8 weeks, or when most weeks have no play" }),
        lately: z
          .object({ perWeek: int, against: z.enum(["below", "within", "above"]).nullable() })
          .nullable()
          .openapi({ description: "Minutes a week over the last 90 days, and where that falls against the usual range" }),
        weekdaysFrom: IsoDate.nullable(),
        weekdays: z
          .array(z.object({ minutes: int.openapi({ description: "Average per such day" }), played: int, days: int }))
          .openapi({ description: "Monday to Sunday over the last 12 months, or since the first day played; empty when nothing was played" }),
        favourite: int.nullable().openapi({ description: "Index of the weekday with the highest average; null with under 4 weeks of history or a tie" }),
      })
      .openapi({ description: "Playing habits, from the days played" }),
    timeOfDay: z
      .object({
        minutes: int.openapi({ description: "Play with a known time in the last 12 months (hand-logged and imported time has none)" }),
        days: int.openapi({ description: "Days that play falls on" }),
        hours: z.array(int).openapi({ description: "Minutes in each hour of the day, 0 to 23; empty until there are 10 hours over 5 days" }),
        mostly: z.object({ from: int, to: int }).nullable().openapi({ description: "Shortest stretch of hours holding at least half of it (it may cross midnight); null when longer than 8 hours" }),
      })
      .openapi({ description: "The time of day you play, in the server's time zone" }),
    spending: z
      .object({
        currencies: z
          .array(
            z.object({
              currency: z.string(),
              totalMinor: int,
              games: int.openapi({ description: "Priced games, free ones included" }),
              averageMinor: int,
              years: z.array(z.object({ year: int, totalMinor: int, games: int })).openapi({ description: "By the year you got the game, oldest first" }),
              undated: int.openapi({ description: "Priced games with no \"Got it on\" date (in no year)" }),
              cheapest: z.array(z.object({ gameId: int, title: z.string(), paidMinor: int, minutes: int, perHourMinor: int })).openapi({ description: "The five lowest costs per hour" }),
            }),
          )
          .openapi({ description: "One entry per currency; they are never converted or added together" }),
        unpriced: int.openapi({ description: "Owned games with no price" }),
      })
      .openapi({ description: "What your owned games cost, in hundredths of each currency" }),
    people: z
      .array(z.object({ name: z.string(), games: int, runs: int, minutes: int, lastPlayedOn: IsoDate.nullable() }))
      .openapi({ description: "Who you play with, most games first" }),
  })
  .openapi("DashboardInsights");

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
      const [data, settings, sessions] = await Promise.all([loadTrackerData(db), getSettings(db), listSessions(db)]);
      const day = today();
      const rows = playingRows({ ...data, sessions }, settings, day).map((r) => ({ ...r, game: viewGame(r.game) }));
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
            return { game: viewGame(game), completion, row: completedRow(completion, game, settings, day, data.achievements, data.playthroughs) };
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
      const [data, settings, sessions] = await Promise.all([loadTrackerData(db), getSettings(db), listSessions(db)]);
      const effective = q.year === undefined ? settings : { ...settings, statsYear: q.year };
      const day = q.today ?? today();
      const dash = computeDashboard({ ...data, sessions }, effective, day);
      const g = settings.goals;
      const extraGoals = computeExtraGoals(data, sessions, g, day);
      const pace = recentPace(sessions, day, settings.hoursPerWeek);
      return c.json(extraGoals.length ? { ...dash, pace, extraGoals } : { ...dash, pace }, 200);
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

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/stats/insights",
      tags: ["Stats"],
      summary: "Looking back, backlog age, genres, release ages and playing habits",
      description:
        "What you finished, started or played around this day 1, 3 and 6 months and whole years ago, how long backlog games have waited, what you own, start and finish by genre, the stats year's play time by how old the games were, and your playing habits. Games added on a day that looks like an import are counted as unknown.",
      request: { query: z.object({ today: IsoDate.optional().openapi({ description: "Compute as if today were this date" }) }) },
      responses: { 200: json(InsightsModel), 400: e400, 401: e401 },
    }),
    async (c) => {
      const { db, today, env } = c.get("deps");
      const day = c.req.valid("query").today ?? today();
      const [data, sessions, created, settings] = await Promise.all([loadTrackerData(db), listSessions(db), backlogCreatedDays(db, env.TZ), getSettings(db)]);
      const aged = data.games.map((g) => ({ ...g, createdOn: created.get(g.id) ?? null }));
      return c.json({ lookBack: lookBack(data, sessions, day), backlogAge: backlogAge({ games: aged, completions: data.completions }, day), genres: genreSpread(data), releaseAge: releaseAgeSplit(data, sessions, settings.statsYear ?? yearOf(day)), habits: playingHabits(sessions, day), timeOfDay: playTimeOfDay(sessions, day), spending: spending(data.games, data.playthroughs, data.completions), people: people(data.games, data.playthroughs, data.completions) }, 200);
    },
  );
}
