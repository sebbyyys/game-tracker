import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { apiError } from "../http/errors.ts";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { errorResponses, IdParam, json } from "../http/schemas.ts";
import { chooseSource, countingOf, serverSyncsSteam, steamSyncOn } from "../time/counting.ts";
import { getSettings } from "../services/settings.ts";
import { requireGameRow } from "../services/games.ts";
import { deleteSource, listTime, reportTime, runningTimer, startTimer, stopTimer, TIME_KINDS, updateLink, updateSource, type TimeCtx } from "../time/ingest.ts";

const TAG = "Time sources";
const LIMIT = 60;
const hits: number[] = [];

/** 60 reports a minute, all callers together (this is one household's app). */
export function limited(now = Date.now()): boolean {
  while (hits.length && now - hits[0]! >= 60_000) hits.shift();
  if (hits.length >= LIMIT) return true;
  hits.push(now);
  return false;
}
export const resetTimeLimiter = () => void (hits.length = 0);
/** Seconds until the next report is let through (for Retry-After). */
export const retryAfter = (now = Date.now()) => Math.max(1, Math.ceil((60_000 - (now - (hits[0] ?? now))) / 1000));

const ReportBody = z
  .object({
    source: z.string().trim().min(1).max(80).openapi({ description: "The source's name (created the first time) or id, e.g. \"Prism\"." }),
    kind: z.enum(TIME_KINDS).optional().openapi({ description: "Used only when the source is created: prism, heroic, lutris, playnite, mcserver or generic (default)." }),
    key: z.string().trim().min(1).max(200).openapi({ description: "What the time belongs to: an instance name, a game id, a player id." }),
    name: z.string().trim().max(200).optional().openapi({ description: "A readable name for the key." }),
    totalMin: z.number().int().min(0).max(60_000_000).optional().openapi({ description: "The key's lifetime play time in minutes. The first report only sets the baseline; later ones add the difference." }),
    baselineMin: z.number().int().min(0).max(60_000_000).optional().openapi({ description: "With `totalMin`, for a key's first total only: what the total stood at before. 0 counts everything, such as a game first played since you set syncing up. Ignored once the key has a total." }),
    event: z.enum(["start", "stop"]).optional().openapi({ description: "A session started or stopped now (or at `at`). A stop adds the minutes since the start (at most 16 hours). Ignored for a key that has had a `totalMin`, so the same play is never counted twice." }),
    at: z.iso.datetime({ offset: true }).optional().openapi({ description: "When the event happened, or with `totalMin` when the game was last played, so the time lands on that day (default now; a time in the future counts as now)." }),
  })
  .openapi("TimeReportBody");

const ReportResult = z
  .object({
    linked: z.boolean().openapi({ description: "False while the key isn't linked to a game (Settings, Time sources). Its time is kept until you link it." }),
    addedMin: z.number().int(),
    outcome: z.string(),
    activityId: z.number().int().nullable(),
  })
  .openapi("TimeReportResult");

const SourceModel = z.object({ id: z.number().int(), kind: z.string(), name: z.string(), enabled: z.boolean(), lastReportAt: z.string().nullable(), linkCount: z.number().int() }).openapi("TimeSource");
const LinkModel = z
  .object({
    id: z.number().int(),
    sourceId: z.number().int(),
    sourceName: z.string(),
    sourceKind: z.string(),
    key: z.string(),
    displayName: z.string(),
    gameId: z.number().int().nullable(),
    gameTitle: z.string().nullable(),
    ignored: z.boolean(),
    pendingMin: z.number().int(),
    lastSeenAt: z.string().nullable(),
    countsFrom: z.string().nullable().openapi({ description: "Set when this key isn't counted: the source the game's time comes from instead." }),
  })
  .openapi("TimeLink");
const From = z.union([z.literal("auto"), z.literal("steam"), z.number().int().positive()]).openapi({ description: "\"auto\", \"steam\", or a time source's id." });
const Counting = z.object({
  options: z.array(z.object({ from: z.union([z.literal("steam"), z.number().int()]), kind: z.string(), name: z.string() })),
  automatic: z.union([z.literal("steam"), z.number().int()]).nullable(),
  choice: z.union([z.literal("auto"), z.literal("steam"), z.number().int()]),
  counting: z.union([z.literal("steam"), z.number().int()]).nullable(),
});
const GameCounting = Counting.extend({ gameId: z.number().int(), title: z.string() }).openapi("TimeGameSources");
const TimerModel = z.object({ gameId: z.number().int(), title: z.string(), startedAt: z.string() }).nullable();

export function registerTimeRoutes(app: OpenAPIHono<AppEnv>) {
  const ctxOf = (c: { get: (k: "deps" | "auth") => never }): TimeCtx => {
    const deps = c.get("deps") as import("../http/context.ts").AppDeps;
    return { now: deps.now?.() ?? new Date(), timeZone: deps.env.TZ, actor: sourceOf(c.get("auth")), steamConfigured: serverSyncsSteam(deps.env) };
  };

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/time/report",
      tags: [TAG],
      summary: "Report play time from a launcher or tracker",
      description:
        "Send either `totalMin` (the key's lifetime play time; the first report is the baseline, see `baselineMin`) or an `event` of start or stop. A key you haven't linked to a game yet is kept and shows in Settings, Time sources; its time is applied when you link it. " +
        "Linked time follows the Steam play time setting: an open run gets it, a backlog game is started or suggested. Limited to 60 reports a minute.",
      request: { body: { content: { "application/json": { schema: ReportBody } }, required: true } },
      responses: { 200: json(ReportResult), 429: { description: "Too many reports", content: { "application/json": { schema: errorResponses[400].content["application/json"].schema } } }, ...errorResponses },
    }),
    async (c) => {
      if (limited()) {
        c.header("retry-after", String(retryAfter()));
        return c.json(apiError("rate_limited", "Too many reports. The limit is 60 a minute."), 429);
      }
      const b = c.req.valid("json");
      const r = await reportTime(c.get("deps").db, ctxOf(c as never), { source: b.source, key: b.key, ...(b.kind ? { kind: b.kind } : {}), name: b.name, totalMin: b.totalMin, baselineMin: b.baselineMin, event: b.event, at: b.at ? new Date(b.at) : undefined });
      return c.json(r, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/time/sources",
      tags: [TAG],
      summary: "Time sources, their keys, and the running timer",
      responses: { 200: json(z.object({ sources: z.array(SourceModel), links: z.array(LinkModel), games: z.array(GameCounting), timer: TimerModel, minecraftConfigured: z.boolean(), appUrl: z.string().nullable(), totalsOverEvents: z.boolean().openapi({ description: "True: a key with totals ignores start and stop. gt-launchers.py needs this before it sends Prism Launcher's totals." }) })), 401: errorResponses[401] },
    }),
    async (c) => {
      const { db, env } = c.get("deps");
      return c.json({ ...(await listTime(db, { steamConfigured: serverSyncsSteam(env) })), timer: await runningTimer(db), minecraftConfigured: !!env.MC_STATS_DIR, appUrl: env.APP_URL ?? null, totalsOverEvents: true }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/time/sources/{id}",
      tags: [TAG],
      summary: "Switch a time source on or off, or rename it",
      request: { params: IdParam, body: { content: { "application/json": { schema: z.object({ enabled: z.boolean().optional(), name: z.string().trim().min(1).max(80).optional() }) } }, required: true } },
      responses: { 200: json(SourceModel.omit({ linkCount: true, lastReportAt: true })), ...errorResponses },
    }),
    async (c) => {
      const r = await updateSource(c.get("deps").db, c.req.valid("param").id, c.req.valid("json"));
      return c.json({ id: r.id, kind: r.kind, name: r.name, enabled: r.enabled }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/time/sources/{id}",
      tags: [TAG],
      summary: "Remove a time source and its keys",
      description: "Time already added to games stays.",
      request: { params: IdParam },
      responses: { 200: json(z.object({ id: z.number().int() })), ...errorResponses },
    }),
    async (c) => c.json(await deleteSource(c.get("deps").db, c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/time/links/{id}",
      tags: [TAG],
      summary: "Link a key to a game, or ignore it",
      description:
        "`gameId` links (null unlinks). Time kept while the key was unlinked is applied on linking and can be undone with the returned activityId. " +
        "A game's time comes from one source only: `from` picks it, and time that isn't added for that reason comes back as `skippedMin`.",
      request: { params: IdParam, body: { content: { "application/json": { schema: z.object({ gameId: z.number().int().positive().nullable().optional(), ignored: z.boolean().optional(), from: From.optional() }) } }, required: true } },
      responses: {
        200: json(z.object({ result: z.object({ id: z.number().int(), gameId: z.number().int().nullable(), ignored: z.boolean(), addedMin: z.number().int(), skippedMin: z.number().int(), countsFrom: z.string().nullable() }), activityId: z.number().int().nullable() })),
        ...errorResponses,
      },
    }),
    async (c) => {
      const r = await updateLink(c.get("deps").db, ctxOf(c as never), c.req.valid("param").id, c.req.valid("json"));
      return c.json({ result: { ...r.link, addedMin: r.addedMin, skippedMin: r.skippedMin, countsFrom: r.countsFrom }, activityId: r.activityId }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/time/games/{id}",
      tags: [TAG],
      summary: "Where a game's play time comes from",
      description: "The sources that apply to the game, which one is counted, and what Automatic would pick.",
      request: { params: IdParam },
      responses: { 200: json(Counting), ...errorResponses },
    }),
    async (c) => {
      const { db, env } = c.get("deps");
      const { id } = c.req.valid("param");
      await requireGameRow(db, id);
      const { since: _since, ...counting } = await countingOf(db, id, steamSyncOn(await getSettings(db), serverSyncsSteam(env)));
      return c.json(counting, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/time/games/{id}",
      tags: [TAG],
      summary: "Choose where a game's play time comes from",
      description: "Affects new time only; time already logged stays. Undo with the returned activityId.",
      request: { params: IdParam, body: { content: { "application/json": { schema: z.object({ from: From }) } }, required: true } },
      responses: { 200: json(z.object({ result: Counting, activityId: z.number().int().nullable() })), ...errorResponses },
    }),
    async (c) => {
      const r = await chooseSource(c.get("deps").db, ctxOf(c as never), c.req.valid("param").id, c.req.valid("json").from);
      const { since: _since, ...result } = r.counting;
      return c.json({ result, activityId: r.activityId }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/time/timer/start",
      tags: [TAG],
      summary: "Start the session timer for a game",
      description: "One timer runs at a time. It is kept on the server, so it survives reloads.",
      request: { body: { content: { "application/json": { schema: z.object({ gameId: z.number().int().positive() }) } }, required: true } },
      responses: { 200: json(z.object({ timer: TimerModel })), ...errorResponses },
    }),
    async (c) => c.json({ timer: await startTimer(c.get("deps").db, ctxOf(c as never), c.req.valid("json").gameId) }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/time/timer/stop",
      tags: [TAG],
      summary: "Stop the session timer and log the time",
      description: "Adds the minutes to the game's run (a backlog game is started). Under a minute logs nothing. Undo with the returned activityId.",
      responses: { 200: json(z.object({ result: z.object({ minutes: z.number().int(), title: z.string().nullable(), outcome: z.string() }), activityId: z.number().int().nullable() })), ...errorResponses },
    }),
    async (c) => {
      const r = await stopTimer(c.get("deps").db, ctxOf(c as never));
      return c.json({ result: { minutes: r.minutes, title: r.title, outcome: r.outcome }, activityId: r.activityId }, 200);
    },
  );
}
