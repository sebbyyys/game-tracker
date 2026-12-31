import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { apiError } from "../http/errors.ts";
import { GameModel } from "../http/models.ts";
import { errorResponses, IdParam, json, mutation } from "../http/schemas.ts";
import { ConflictError, ValidationError } from "../services/errors.ts";
import { getSettings } from "../services/settings.ts";
import { syncSteamGame } from "../steam/game-sync.ts";
import { fillHours, forgetPlayTimes, keepPlayTimes, MAX_SESSION_MIN, MAX_SESSIONS } from "../steam/play-times.ts";
import { steamSyncFor } from "../steam/sync.ts";
import { addUntracked, dismissUntracked, ignoreUntracked, listUntracked } from "../steam/untracked.ts";
import { addPendingWishlist, ignorePendingWishlist, listPendingWishlist } from "../steam/wishlist-sync.ts";
import { ENRICH_OFF, OFF as ACHIEVEMENTS_OFF, syncOf, SyncResultModel } from "./achievements.ts";
import { limited, retryAfter } from "./time.ts";

const TAG = "Import";
const OFF = "Steam import isn't set up. Add STEAM_API_KEY and STEAM_ID to the server's .env and restart.";

const Owned = z.object({ appId: z.number().int(), name: z.string(), playtimeMin: z.number().int(), lastPlayedOn: z.string().nullable() });
const SteamAch = z.object({ apiName: z.string(), name: z.string(), description: z.string().nullable(), unlockedOn: z.string().nullable(), rarityPct: z.number().nullable() });
const PreviewModel = z
  .object({
    steamId: z.string(),
    owned: z.number().int(),
    add: z.array(Owned.extend({ playedBefore: z.boolean() })),
    tracked: z.array(Owned.extend({ gameId: z.number().int() })),
    link: z.array(z.object({ gameId: z.number().int(), title: z.string(), appId: z.number().int(), steamName: z.string() })),
    achievements: z.array(
      z.object({
        gameId: z.number().int(),
        title: z.string(),
        appId: z.number().int(),
        updates: z.array(z.object({ achievementId: z.number().int(), name: z.string(), unlockedOn: z.string().nullable(), rarityPct: z.number().nullable() })),
        unlocked: z.array(SteamAch),
        tracked: z.number().int(),
      }),
    ),
    skipped: z.array(z.object({ title: z.string(), reason: z.string() })),
  })
  .openapi("SteamPreview");
const JobModel = z
  .object({
    id: z.string(),
    state: z.enum(["running", "done", "failed"]),
    progress: z.object({ done: z.number().int(), total: z.number().int(), step: z.string() }),
    result: PreviewModel.nullable(),
    error: z.string().nullable(),
  })
  .openapi("SteamPreviewJob");
const ApplyBody = z
  .object({
    previewId: z.string(),
    add: z.array(z.number().int()).max(5000).default([]).openapi({ description: "App ids from preview.add." }),
    platform: z.string().max(60).nullable().optional().openapi({ description: "Platform for added games." }),
    link: z.array(z.number().int()).max(5000).default([]).openapi({ description: "Game ids from preview.link." }),
    achievements: z
      .array(z.object({ gameId: z.number().int(), updates: z.boolean().default(true), addUnlocked: z.boolean().default(false) }))
      .max(5000)
      .default([]),
  })
  .openapi("SteamApply");

const SyncStatusModel = z
  .object({
    configured: z.boolean(),
    playtime: z.object({ lastRunAt: z.string().nullable(), lastError: z.string().nullable(), addedMin: z.number().int().optional().openapi({ description: "Minutes the last run added to games." }) }),
    wishlist: z.object({ lastRunAt: z.string().nullable(), lastError: z.string().nullable(), added: z.number().int() }),
  })
  .openapi("SteamSyncStatus");
/** A gaming PC's clock may run this far ahead of the server's. */
const CLOCK_SLACK_MS = 5 * 60_000;
const PlayTime = z
  .object({
    appId: z.number().int().positive().max(2_147_483_647).openapi({ description: "The Steam app id." }),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
  })
  .refine(
    (s) => {
      const ms = Date.parse(s.end) - Date.parse(s.start);
      return ms >= 60_000 && ms <= MAX_SESSION_MIN * 60_000;
    },
    { message: "a session runs from 1 minute to 16 hours" },
  );
const PlayTimesBody = z
  .object({
    sessions: z.array(PlayTime).max(MAX_SESSIONS),
    fill: z.boolean().optional().openapi({ description: "Fill in the time of day of days already logged, instead of keeping the sessions for the next syncs." }),
  })
  .openapi("SteamPlayTimesBody");
const PlayTimesResult = z
  .object({
    state: z.enum(["ok", "off", "not-configured"]).openapi({ description: "\"off\": Play time from Steam is switched off. \"not-configured\": the server has no Steam sync. Nothing is kept or filled for either." }),
    kept: z.number().int().openapi({ description: "Sessions of this call from the last 14 days, kept for the syncs to come." }),
    filled: z.number().int().openapi({ description: "With `fill`: the days that got their time of day." }),
    activityId: z.number().int().nullable(),
  })
  .openapi("SteamPlayTimesResult");
const PendingModel = z.object({ appId: z.number().int(), title: z.string(), type: z.enum(["Game", "DLC"]), addedOn: z.string().nullable() }).openapi("SteamWishlistSuggestion");
const AppIdsBody = z.object({ appIds: z.array(z.number().int().positive()).min(1).max(500) });
const UntrackedModel = z
  .object({ appId: z.number().int(), name: z.string(), minutes: z.number().int(), days: z.array(z.object({ date: z.string(), minutes: z.number().int() })) })
  .openapi("SteamUntrackedPlay");
const AppIdParam = z.object({ appId: z.coerce.number().int().positive().openapi({ param: { name: "appId", in: "path" } }) });
const SYNC_OFF = "Steam sync isn't set up. Add STEAM_API_KEY and STEAM_ID to the server's .env (and leave ENRICH on), then restart.";

const GameSyncModel = z
  .object({
    gameId: z.number().int(),
    title: z.string(),
    playtime: z.object({
      state: z
        .enum(["added", "started", "suggested", "finished", "unchanged", "off", "other-source", "not-in-library", "failed"])
        .openapi({ description: '"finished": the game was marked complete while this ran, so the time went on that run. "other-source": another tracker counts this game\'s time.' }),
      addedMin: z.number().int().openapi({ description: "Minutes put on a run by this sync." }),
      steamMin: z.number().int().nullable().openapi({ description: "Steam's total play time for the game." }),
      message: z.string().nullable().openapi({ description: "Why play time failed." }),
    }),
    achievements: SyncResultModel.nullable(),
    achievementsMessage: z.string().nullable().openapi({ description: "Why achievements failed." }),
    details: z.object({
      state: z.enum(["filled", "unchanged", "working", "off", "failed"]).openapi({ description: '"working": still looking; it finishes on its own.' }),
      filled: z.array(z.string()),
      message: z.string().nullable(),
    }),
    playedMin: z.number().int().nullable().openapi({ description: "The active run's clock afterwards, including clockStartMin." }),
    clockStartMin: z.number().int().nullable(),
    runMin: z.number().int().nullable().openapi({ description: "The active run's time as the app shows it." }),
    startedOn: z.string().nullable(),
    activityIds: z.array(z.number().int()).openapi({ description: "What this sync changed, newest first. Undo them in this order to take it all back." }),
  })
  .openapi("SteamGameSyncResult");

const jobView = (j: { id: string; state: "running" | "done" | "failed"; progress: { done: number; total: number; step: string }; result: unknown; error: string | null }) => ({
  id: j.id,
  state: j.state,
  progress: { ...j.progress },
  result: j.result as z.infer<typeof PreviewModel> | null,
  error: j.error,
});

export function registerSteamRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/steam/untracked",
      tags: [TAG],
      summary: "Games you played on Steam that aren't in the tracker",
      description:
        "Play time of 10 minutes or more that the sync has seen on a game the tracker doesn't have, since the game was first seen. " +
        "Nothing is added by itself. Empty while Steam play time is off.",
      responses: { 200: json(z.object({ items: z.array(UntrackedModel) })), 401: errorResponses[401] },
    }),
    async (c) => c.json({ items: await listUntracked(c.get("deps").db) }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/steam/untracked/{appId}/add",
      tags: [TAG],
      summary: "Add a played game and start it",
      description: "Creates the game, starts it and puts the waiting play time on its days, as one undoable change. 409 when it was already dealt with or is in the tracker.",
      request: { params: AppIdParam },
      responses: { 200: json(mutation(GameModel)), ...errorResponses },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      return c.json(await addUntracked(db, c.req.valid("param").appId, { today: today(), now: c.get("deps").now?.() ?? new Date(), source: sourceOf(c.get("auth")) }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/steam/untracked/{appId}/dismiss",
      tags: [TAG],
      summary: "Not now for a played game",
      description: "Drops the waiting time and says nothing about this game for 30 days.",
      request: { params: AppIdParam },
      responses: { 204: { description: "Done" }, ...errorResponses },
    }),
    async (c) => {
      await dismissUntracked(c.get("deps").db, c.req.valid("param").appId, c.get("deps").now?.() ?? new Date());
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/steam/untracked/{appId}/ignore",
      tags: [TAG],
      summary: "Never offer a played game",
      description: "For demos and tools: it joins the ignored wishlist items, so it is never suggested or added again. One undoable change.",
      request: { params: AppIdParam },
      responses: { 200: json(mutation(z.object({ appId: z.number().int() }))), ...errorResponses },
    }),
    async (c) =>
      c.json(await ignoreUntracked(c.get("deps").db, c.req.valid("param").appId, { now: c.get("deps").now?.() ?? new Date(), source: sourceOf(c.get("auth")) }), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/import/steam",
      tags: [TAG],
      summary: "Is Steam import set up?",
      responses: { 200: json(z.object({ configured: z.boolean() })), 401: errorResponses[401] },
    }),
    (c) => c.json({ configured: !!c.get("deps").steam }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/import/steam/preview",
      tags: [TAG],
      summary: "Start a Steam import preview",
      description: "Reads your Steam library and achievements in the background; poll GET /api/import/steam/preview/{id}. Nothing changes until you apply.",
      responses: { 202: json(JobModel, "Started"), 401: errorResponses[401], 409: errorResponses[409] },
    }),
    (c) => {
      const steam = c.get("deps").steam;
      if (!steam) throw new ConflictError(OFF);
      return c.json(jobView(steam.startPreview()), 202);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/import/steam/preview/{id}",
      tags: [TAG],
      summary: "Steam import preview progress and result",
      request: { params: z.object({ id: z.string().uuid().openapi({ param: { name: "id", in: "path" } }) }) },
      responses: { 200: json(JobModel), ...errorResponses },
    }),
    (c) => {
      const steam = c.get("deps").steam;
      if (!steam) throw new ConflictError(OFF);
      return c.json(jobView(steam.getJob(c.req.valid("param").id)), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/import/steam/apply",
      tags: [TAG],
      summary: "Apply a Steam import",
      description: "Adds, links and syncs what you picked from a finished preview, as one undoable change.",
      request: { body: { content: { "application/json": { schema: ApplyBody } }, required: true } },
      responses: {
        200: json(mutation(z.object({ added: z.number().int(), linked: z.number().int(), achievementsAdded: z.number().int(), achievementsUpdated: z.number().int() }))),
        ...errorResponses,
      },
    }),
    async (c) => {
      const { steam, today } = c.get("deps");
      if (!steam) throw new ConflictError(OFF);
      const done = await steam.apply(c.req.valid("json"), today(), sourceOf(c.get("auth")));
      // The games it added, linked or marked unread get their full lists now, not at the next poll.
      syncOf(c.get("deps"))?.readNow();
      return c.json(done, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/steam/sync/status",
      tags: [TAG],
      summary: "Steam sync status",
      description: "Whether Steam sync is set up, and when play time and the wishlist were last read (with the last error, if any).",
      responses: { 200: json(SyncStatusModel), 401: errorResponses[401] },
    }),
    async (c) => {
      const { db, steam } = c.get("deps");
      const sync = steamSyncFor(db);
      if (!sync) return c.json({ configured: !!steam, playtime: { lastRunAt: null, lastError: null }, wishlist: { lastRunAt: null, lastError: null, added: 0 } }, 200);
      return c.json(await sync.status(), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/steam/sync",
      tags: [TAG],
      summary: "Sync play time and the wishlist from Steam now",
      description: "Reads your Steam library and wishlist and applies the same rules as the automatic sync. Returns the status. 503 when Steam sync isn't set up.",
      responses: { 200: json(SyncStatusModel), 401: errorResponses[401], 503: { description: "Not set up", content: errorResponses[404].content } },
    }),
    async (c) => {
      const sync = steamSyncFor(c.get("deps").db);
      if (!sync) return c.json(apiError("unavailable", SYNC_OFF), 503);
      return c.json(await sync.run(sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/steam-sync",
      tags: ["Games"],
      summary: "Sync one game from Steam now",
      description:
        "Play time, achievements and empty details for this game only, by the same rules as the automatic syncs (art and links are left alone). Each part succeeds or fails on its own and says so. " +
        "It waits for a running Steam sync, and asking again while it runs gets the same answer. " +
        "404 unknown game, 409 no Steam app, 503 when Steam isn't set up or ENRICH is off.",
      request: { params: IdParam },
      responses: { 200: json(GameSyncModel), 503: { description: "Not set up", content: errorResponses[404].content }, ...errorResponses },
    }),
    async (c) => {
      const deps = c.get("deps");
      const achievements = syncOf(deps);
      const playtime = steamSyncFor(deps.db);
      if (!achievements) return c.json(apiError("unavailable", ACHIEVEMENTS_OFF), 503);
      if (!deps.env.ENRICH) return c.json(apiError("unavailable", ENRICH_OFF), 503);
      if (!playtime) return c.json(apiError("unavailable", SYNC_OFF), 503);
      return c.json(await syncSteamGame({ db: deps.db, playtime, achievements }, c.req.valid("param").id, sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/steam/play-times",
      tags: [TAG],
      summary: "Say when Steam games were played",
      description:
        "Sessions from Steam's log on a gaming PC. They never add or change play time: Steam's totals stay the only source. The sessions are kept 14 days, a Steam sync follows soon, and it puts the time Steam reports on the days and hours they show. " +
        "With `fill`, they only fill in the time of day of days already logged from Steam (one change, with Undo). A session can't end in the future. Limited together with time reports to 60 a minute.",
      request: { body: { content: { "application/json": { schema: PlayTimesBody } }, required: true } },
      responses: { 200: json(PlayTimesResult), 429: { description: "Too many reports", content: errorResponses[400].content }, ...errorResponses },
    }),
    async (c) => {
      if (limited()) {
        c.header("retry-after", String(retryAfter()));
        return c.json(apiError("rate_limited", "Too many reports. The limit is 60 a minute."), 429);
      }
      const deps = c.get("deps");
      const now = deps.now?.() ?? new Date();
      const b = c.req.valid("json");
      const sessions = b.sessions.map((s) => ({ appId: s.appId, start: Date.parse(s.start), end: Date.parse(s.end) }));
      if (sessions.some((s) => s.end > now.getTime() + CLOCK_SLACK_MS)) throw new ValidationError("A session can't end in the future. Check the clock on the gaming PC.");
      const none = { kept: 0, filled: 0, activityId: null };
      const sync = steamSyncFor(deps.db);
      if (!sync) return c.json({ state: "not-configured" as const, ...none }, 200);
      if ((await getSettings(deps.db)).steam.playtimeSync === "off") {
        await forgetPlayTimes(deps.db);
        return c.json({ state: "off" as const, ...none }, 200);
      }
      if (b.fill) return c.json({ state: "ok" as const, ...none, ...(await fillHours(deps.db, sessions, { timeZone: deps.env.TZ, source: sourceOf(c.get("auth")) })) }, 200);
      const kept = await keepPlayTimes(deps.db, sessions, now);
      if (kept.length) sync.soon([...new Set(kept.map((s) => s.appId))]);
      return c.json({ state: "ok" as const, ...none, kept: kept.length }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/steam/wishlist/pending",
      tags: [TAG],
      summary: "Steam wishlist games waiting for your decision",
      description: "With Steam wishlist sync set to ask, new games on your Steam wishlist wait here instead of being added. Read from the database; no Steam call.",
      responses: { 200: json(z.object({ items: z.array(PendingModel) })), 401: errorResponses[401] },
    }),
    async (c) => c.json({ items: await listPendingWishlist(c.get("deps").db) }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/steam/wishlist/add",
      tags: [TAG],
      summary: "Add Steam wishlist games to your Wishlist",
      description: "Adds the chosen waiting games (not owned, backlog) as one undoable change, recorded as \"Added from your Steam wishlist\".",
      request: { body: { content: { "application/json": { schema: AppIdsBody } }, required: true } },
      responses: { 200: json(mutation(z.object({ added: z.number().int() }))), ...errorResponses },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      return c.json(await addPendingWishlist(db, c.req.valid("json").appIds, today(), sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/steam/wishlist/ignore",
      tags: [TAG],
      summary: "Ignore Steam wishlist games",
      description: "The chosen waiting games are never suggested or added again.",
      request: { body: { content: { "application/json": { schema: AppIdsBody } }, required: true } },
      responses: { 200: json(z.object({ ignored: z.number().int() })), 401: errorResponses[401] },
    }),
    async (c) => c.json(await ignorePendingWishlist(c.get("deps").db, c.req.valid("json").appIds), 200),
  );
}
