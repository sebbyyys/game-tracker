/** Read-only views built on the calculation module: play sessions, pick for tonight, wrapped. */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { PLAY_SOURCES, casePool, computeWrapped, parseDuration, pickForTonight, wrappedYears, yearOf } from "@gt/core";
import type { AppEnv } from "../http/context.ts";
import { HoursModel } from "../http/models.ts";
import { errorResponses, IsoDate, json } from "../http/schemas.ts";
import { getSettings, listSessions, loadTrackerData } from "../services/index.ts";

const { 400: e400, 401: e401 } = errorResponses;

const SessionModel = z
  .object({
    id: z.number().int(),
    playedOn: z.string().openapi({ format: "date" }),
    minutes: z.number().int(),
    note: z.string().nullable(),
    source: z.enum(PLAY_SOURCES),
    playthroughId: z.number().int(),
    gameId: z.number().int(),
    title: z.string(),
    hours: HoursModel.optional(),
  })
  .openapi("PlaySession");

const PickModel = z
  .object({
    gameId: z.number().int(),
    title: z.string(),
    kind: z.enum(["continue", "new"]).openapi({ description: "continue: a game you're playing; new: from your owned backlog." }),
    reasons: z.array(z.string()).openapi({ description: "Why it's suggested, most important first." }),
    minutesLeft: z.number().int().nullable(),
    fitsTonight: z.boolean(),
    score: z.number(),
  })
  .openapi("PickSuggestion");

const CaseEntryModel = z
  .object({
    gameId: z.number().int(),
    title: z.string(),
    weight: z.number().openapi({ description: "Odds weight: the pick score, at least 1." }),
    bucket: z.string().nullable().openapi({ description: "Length bucket label; null when the length is unknown." }),
    owned: z.boolean(),
    hltbMainMin: z.number().int().nullable(),
  })
  .openapi("CaseEntry");

const CasePoolModel = z.object({ totalWeight: z.number(), games: z.array(CaseEntryModel) }).openapi("CasePool");

const WCompletion = z.object({
  gameId: z.number().int(),
  title: z.string(),
  completedOn: z.string(),
  score: z.number().int().nullable(),
  playedMin: z.number().int().nullable(),
  hundredPercent: z.boolean(),
  platform: z.string().nullable(),
});
const Named = z.object({ name: z.string(), count: z.number().int() });
const WrappedModel = z
  .object({
    year: z.number().int(),
    empty: z.boolean(),
    completions: z.array(WCompletion),
    completedCount: z.number().int(),
    uniqueGames: z.number().int(),
    goal: z.object({ goal: z.number().int(), done: z.number().int(), reached: z.boolean() }),
    hundredPercentCount: z.number().int(),
    avgScore: z.number().nullable(),
    favourite: WCompletion.nullable(),
    completedPlayedMin: z.number().int(),
    sessions: z.object({
      count: z.number().int(),
      minutes: z.number().int(),
      daysPlayed: z.number().int(),
      firstDay: z.string().nullable(),
      lastDay: z.string().nullable(),
      longestStreak: z.object({ days: z.number().int(), from: z.string(), to: z.string() }).nullable(),
      biggestDay: z.object({ date: z.string(), minutes: z.number().int() }).nullable(),
      topGames: z.array(z.object({ gameId: z.number().int(), title: z.string(), minutes: z.number().int() })),
      byWeekday: z.array(z.number().int()).openapi({ description: "Minutes per weekday, Monday first." }),
    }),
    byMonth: z.array(z.object({ completions: z.number().int(), minutes: z.number().int() })).openapi({ description: "January first." }),
    busiestMonth: z.number().int().nullable().openapi({ description: "0 = January." }),
    platforms: z.array(Named),
    genres: z.array(Named),
    achievements: z.object({
      unlocked: z.number().int(),
      rarest: z.object({ name: z.string(), gameId: z.number().int(), title: z.string(), rarityPct: z.number() }).nullable(),
    }),
    runs: z.object({
      replays: z.number().int(),
      longest: z.object({ gameId: z.number().int(), title: z.string(), days: z.number().int() }).nullable(),
      dropped: z.number().int(),
      shelved: z.number().int(),
    }),
    busiestWeek: z.object({ from: z.string().openapi({ format: "date" }), minutes: z.number().int() }).nullable(),
    backlog: z.object({ added: z.number().int(), finishedFromBacklog: z.number().int() }),
  })
  .openapi("Wrapped");

export function registerInsightRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/sessions",
      tags: ["Play time"],
      summary: "Play session history",
      description: "Every logged play session (each \"+ time\"), newest first, with its game. Filter by date range and game.",
      request: {
        query: z.object({
          from: IsoDate.optional(),
          to: IsoDate.optional(),
          gameId: z.coerce.number().int().positive().optional(),
        }),
      },
      responses: { 200: json(z.array(SessionModel)), 400: e400, 401: e401 },
    }),
    async (c) => c.json(await listSessions(c.get("deps").db, c.req.valid("query")), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/pick",
      tags: ["Stats"],
      summary: "Pick for tonight",
      description:
        "A few suggestions from what you're playing and your owned backlog, with reasons. `minutes` (or a duration like \"2h\") favours games you could finish tonight. " +
        "A different `seed` reshuffles near-equal options; 0 gives the straight ranking.",
      request: {
        query: z.object({
          minutes: z
            .string()
            .trim()
            .optional()
            .transform((v, ctx) => {
              if (v === undefined || v === "") return null;
              if (/^\d+$/.test(v)) return Number(v); // a bare number here is minutes
              const r = parseDuration(v);
              if (!r.ok) {
                ctx.addIssue({ code: "custom", message: r.error });
                return z.NEVER;
              }
              return r.minutes;
            })
            .openapi({ type: "string", description: "Time you have tonight: minutes (90) or a duration (\"1h 30m\")." }),
          mode: z.enum(["any", "continue", "new"]).default("any"),
          tag: z.string().max(64).optional(),
          linux: z.enum(["0", "1", "true", "false"]).optional().openapi({ description: "1: only games that run well on Linux (ProtonDB platinum or gold, or Steam Deck verified or playable)." }),
          seed: z.coerce.number().int().min(0).max(1_000_000).default(0),
          count: z.coerce.number().int().min(1).max(10).default(3),
        }),
      },
      responses: { 200: json(z.array(PickModel)), 400: e400, 401: e401 },
    }),
    async (c) => {
      const q = c.req.valid("query");
      const { db, today } = c.get("deps");
      const [data, settings] = await Promise.all([loadTrackerData(db), getSettings(db)]);
      return c.json(pickForTonight(data, settings, today(), { ...q, linux: q.linux === "1" || q.linux === "true", minutes: q.minutes ?? null }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/pick/pool",
      tags: ["Stats"],
      summary: "Games a pick case can open to",
      description:
        "Owned backlog games (plus the wishlist with `wishlist=1`), each with an odds weight (its pick score, at least 1). " +
        "`minutes` keeps only games whose main story fits; `tag` keeps one tag.",
      request: {
        query: z.object({
          minutes: z.coerce.number().int().min(1).max(100_000).optional(),
          tag: z.string().max(64).optional(),
          wishlist: z.enum(["0", "1", "true", "false"]).optional(),
          linux: z.enum(["0", "1", "true", "false"]).optional().openapi({ description: "1: only games that run well on Linux (ProtonDB platinum or gold, or Steam Deck verified or playable)." }),
        }),
      },
      responses: { 200: json(CasePoolModel), 400: e400, 401: e401 },
    }),
    async (c) => {
      const q = c.req.valid("query");
      const { db, today } = c.get("deps");
      const [data, settings] = await Promise.all([loadTrackerData(db), getSettings(db)]);
      const games = casePool(data, settings, today(), { minutes: q.minutes ?? null, tag: q.tag, includeWishlist: q.wishlist === "1" || q.wishlist === "true", linux: q.linux === "1" || q.linux === "true" });
      return c.json({ totalWeight: games.reduce((n, g) => n + g.weight, 0), games }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/wrapped",
      tags: ["Stats"],
      summary: "Years with a wrapped",
      description: "Years that have completions, logged sessions or unlocked achievements, newest first, plus the current year.",
      responses: { 200: json(z.object({ years: z.array(z.number().int()), current: z.number().int() })), 401: e401 },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const [data, sessions] = await Promise.all([loadTrackerData(db), listSessions(db)]);
      const current = yearOf(today());
      const years = wrappedYears(data, sessions);
      if (!years.includes(current)) years.unshift(current);
      return c.json({ years: years.sort((a, b) => b - a), current }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/wrapped/{year}",
      tags: ["Stats"],
      summary: "Your year in games",
      description:
        "Completions, favourites, hours, streaks, busiest month, platforms, achievements and backlog movement for one year. " +
        "Session-based numbers only cover days you logged time in this app (see sessions.firstDay).",
      request: { params: z.object({ year: z.coerce.number().int().min(1970).max(2100).openapi({ param: { name: "year", in: "path" }, example: 2026 }) }) },
      responses: { 200: json(WrappedModel), 400: e400, 401: e401 },
    }),
    async (c) => {
      const { year } = c.req.valid("param");
      const { db } = c.get("deps");
      const [data, sessions, settings] = await Promise.all([loadTrackerData(db), listSessions(db), getSettings(db)]);
      return c.json(computeWrapped(data, sessions, settings, year), 200);
    },
  );
}
