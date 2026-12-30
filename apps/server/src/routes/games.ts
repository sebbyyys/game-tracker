import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { GAME_TYPES, MAX_MONEY_MINOR, ORIGINS, PRIORITIES, RECOMMEND, RUN_RESULTS, SPLIT_ENDS, STATUSES, TARGETS, tagKey } from "@gt/core";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { CompatBusyError, compatFor } from "../enrich/compat.ts";
import { DetailsBusyError, detailsFor } from "../enrich/details.ts";
import { lookingUp } from "../enrich/looking.ts";
import {
  CompleteResultModel,
  PastRunResultModel,
  CompletionModel,
  CountsModel,
  GameDetailModel,
  GameIndexItemModel,
  GameModel,
  PlaythroughModel,
  RunNoteModel,
  SessionResultModel,
  StartResultModel,
} from "../http/models.ts";
import { ArtFocusModel, DurationInput, errorResponses, IdParam, IsoDate, json, mutation, NullableDurationInput } from "../http/schemas.ts";
import {
  addRunNote,
  addSession,
  bulkDeleteGames,
  bulkRunAction,
  continueFor100,
  bulkUpdateCompletions,
  bulkUpdateGames,
  createGame,
  deleteCompletion,
  deleteGame,
  deletePlaythrough,
  deleteRunNote,
  deleteSession,
  findDuplicates,
  getMergeInfo,
  mergeGames,
  mergeWithPreviousRun,
  leaveOutEarlier,
  paidCurrencies,
  splitRun,
  updateSession,
  getCounts,
  getGame,
  listGames,
  loadTrackerData,
  endRun,
  markComplete,
  addPastRun,
  moveToBacklog,
  startPlaying,
  updateCompletion,
  updateGame,
  updatePlaythrough,
  updateRunNote,
  ValidationError,
} from "../services/index.ts";
import { ConflictError } from "../services/errors.ts";
import { listRunEvents } from "../activity.ts";
import { requireGameRow } from "../services/games.ts";
import { waitingTimeFor } from "../services/waiting.ts";
import { serverSyncsSteam } from "../time/counting.ts";

const RunEventModel = z
  .object({
    playthroughId: z.number().int(),
    kind: z.enum(["shelve", "resume"]),
    date: IsoDate,
    label: z.string(),
  })
  .openapi("RunEvent");

// ---------------------------------------------------------------------------------------------------------------
// Input schemas. Duration fields take minutes or a string like "23h 50m"; each also accepts its `…Min`
// output name as an alias so a client can send back what it read.

const nText = z.string().nullable();
const alias = (of: string) => NullableDurationInput.optional().openapi({ description: `Alias of \`${of}\`.` });
/** The short name wins over its `…Min` alias. */
const either = <T>(a: T | undefined, b: T | undefined): T | undefined => (a !== undefined ? a : b);

const HltbFields = {
  hltbMain: NullableDurationInput.optional().openapi({ description: "HLTB main story (minutes or \"23h 50m\")" }),
  hltbExtra: NullableDurationInput.optional().openapi({ description: "HLTB main + extra" }),
  hltb100: NullableDurationInput.optional().openapi({ description: "HLTB completionist (100%)" }),
  hltbMainMin: alias("hltbMain"),
  hltbExtraMin: alias("hltbExtra"),
  hltb100Min: alias("hltb100"),
};
type HltbBody = { [K in keyof typeof HltbFields]?: number | null };
const hltb = (b: HltbBody) => ({
  hltbMainMin: either(b.hltbMain, b.hltbMainMin),
  hltbExtraMin: either(b.hltbExtra, b.hltbExtraMin),
  hltb100Min: either(b.hltb100, b.hltb100Min),
});

const GamePatchBody = z
  .object({
    title: z.string().min(1).openapi({ example: "Hollow Knight" }),
    releaseYear: z.number().int().min(1950).max(2100).nullable(),
    type: z.enum(GAME_TYPES),
    platform: nText,
    genre: nText,
    owned: z.boolean().openapi({ description: "false with status backlog: a wishlist game. Making a game owned sets addedOn to today, or to the day it was first played if that is earlier (a started or finished game keeps a later date), unless addedOn is sent too." }),
    playedBefore: z.boolean(),
    priority: z.enum(PRIORITIES).nullable(),
    addedOn: IsoDate.nullable().openapi({ description: "The day you got the game; for a wishlist game, the day you wanted it." }),
    paidMinor: z.number().int().min(0).max(MAX_MONEY_MINOR).nullable().openapi({ description: "What you paid, in hundredths of the currency (1999 is 19.99). 0 means free or a gift; null clears the price and its currency. Without paidCurrency it takes the game's own currency, else the default (GET /api/currencies)." }),
    paidCurrency: z.string().max(8).nullable().openapi({ description: "Three-letter currency code of paidMinor, e.g. GBP." }),
    notes: nText,
    backloggdUrl: nText,
    hltbUrl: nText,
    origin: z.enum(ORIGINS),
    priceTargetMinor: z.number().int().min(0).max(100_000_000).nullable().openapi({ description: "Price alert target in minor units (pence). Notifies when the lowest price reaches it; null clears the alert." }),
    trackAchievements: z.boolean().nullable().openapi({ description: "Steam achievement tracking: null = automatic (every few hours while playing or completed, otherwise after it is played or about monthly), true = always, false = never." }),
    ongoing: z.boolean().openapi({ description: "Mark the game as one that never finishes. It leaves backlog totals, time to clear and picks." }),
    ongoingReviewed: z.boolean().openapi({ description: "You accepted or dismissed the ongoing suggestion (ongoingHint); hides the hint." }),
    tags: z.array(z.string()).max(50).openapi({ description: "Replaces the game's tags. Up to 20, each up to 32 characters; duplicates (any case) are dropped." }),
    coverFocus: ArtFocusModel.nullable().openapi({ description: "Where the tall picture is held when cropped; null: centred (each spot's own framing)." }),
    bannerFocus: ArtFocusModel.nullable().openapi({ description: "The same for the wide picture." }),
  })
  .partial()
  .extend(HltbFields)
  .openapi("GamePatch", { description: "Any editable game field. Status changes go through start/complete/backlog." });

const GameCreateBody = GamePatchBody.extend({
  title: z.string().min(1).openapi({ example: "Hollow Knight" }),
  status: z.enum(STATUSES).optional().openapi({ description: "Default backlog" }),
  igdbId: z.number().int().positive().nullable().optional().openapi({ description: "IGDB game id (only when creating)." }),
  steamAppId: z.number().int().positive().nullable().optional().openapi({ description: "Steam app id (only when creating)." }),
}).openapi("GameCreate");

const gameValues = <T extends z.infer<typeof GamePatchBody>>(b: T) => {
  const { hltbMain: _a, hltbExtra: _b, hltb100: _c, ...rest } = b;
  return { ...rest, ...hltb(b) };
};

const BulkBody = z
  .object({
    ids: z.array(z.number().int().positive()).min(1).max(500),
    patch: z
      .object({
        priority: z.enum(PRIORITIES).nullable(),
        platform: nText,
        owned: z.boolean(),
        type: z.enum(GAME_TYPES),
        genre: nText,
        ongoing: z.boolean().openapi({ description: "Mark or unmark the selected games as ongoing (never finishing)." }),
        addTags: z.array(z.string()).max(20).openapi({ description: "Tags to add to every selected game." }),
        removeTags: z.array(z.string()).max(20).openapi({ description: "Tags to remove (any case)." }),
      })
      .partial(),
  })
  .openapi("BulkGameUpdate");

const StartBody = z
  .object({
    target: z.enum(TARGETS),
    platform: nText.optional(),
    startedOn: IsoDate.optional().openapi({ description: "Default: the first day of the waiting time that goes on the run, else today" }),
    clockStart: DurationInput.optional().openapi({ description: "Time already on the game's clock. Default 0. On a game's first run, when the game is marked as played before, the default is what Steam counted before this start (from 30 minutes)." }),
    clockStartMin: DurationInput.optional().openapi({ description: "Alias of `clockStart`." }),
    mode: z
      .enum(["new", "continue"])
      .optional()
      .openapi({ description: "new: a new run whose clock starts at the game's lifetime total (unless clockStart is given; a game's first run goes by the clockStart default). continue: reopen the latest run that isn't playing, keeping its hours." }),
    name: nText.optional().openapi({ description: "Optional run name, e.g. \"100%\"." }),
    waitingTime: z.boolean().optional().openapi({ description: "Put the play time a tracker saw before this start on the run (the game's waitingTime). false starts without it and dismisses the offer. Default true." }),
    skipWaitingDay: IsoDate.optional().openapi({ description: "A waiting day to leave out, because you are logging that day yourself." }),
  })
  .openapi("StartPlaying");

const EndRunBody = z
  .object({ result: z.enum(RUN_RESULTS), endedOn: IsoDate.optional().openapi({ description: "Default today" }) })
  .openapi("EndRun");

const SplitRunBody = z
  .object({
    date: IsoDate.openapi({ description: "The second run starts on this day. It needs a session on or after it, and time before it." }),
    name: nText.optional().openapi({ description: "Name of the second run. The first keeps the run's name." }),
    earlier: z
      .object({
        ended: z.enum(SPLIT_ENDS).openapi({ description: "How the first run ended; stopped means no result. Ignored when a completion from before the date stays with it." }),
        completedOn: IsoDate.optional().openapi({ description: "With ended: completed. Default: the day of its last session." }),
      }),
  })
  .openapi("SplitRun");

const PlayedWithInput = z.array(z.string()).max(50);
const CompletionFields = {
  startedOn: IsoDate.nullable().openapi({ description: "When you started it; must not be after completedOn. Marking complete defaults to the playthrough's start." }),
  completedOn: IsoDate,
  played: NullableDurationInput,
  playedMin: NullableDurationInput.openapi({ description: "Alias of `played`." }),
  score: z.number().int().min(1).max(10).nullable(),
  hundredPercent: z.boolean().nullable(),
  recommend: z.enum(RECOMMEND).nullable(),
  notes: nText,
  hltbMain: NullableDurationInput.openapi({ description: "HLTB main override for this completion" }),
  hltbMainMin: NullableDurationInput.openapi({ description: "Alias of `hltbMain`." }),
  storyOn: IsoDate.nullable().openapi({ description: "The day the story was finished; not in the future, before the start or after completedOn. Marking complete defaults to the run's." }),
  story: NullableDurationInput.openapi({ description: "The run's own time when the story was finished; not more than the time played. Marking complete defaults to the run's." }),
  storyMin: NullableDurationInput.openapi({ description: "Alias of `story`." }),
  playedWith: PlayedWithInput.openapi({ description: "Who you played with: replaces the list. Up to 20 names of 40 characters; doubles (any case) are dropped. Kept on the run when there is one. Marking complete defaults to the run's." }),
};
const CompleteBody = z.object(CompletionFields).partial().openapi("MarkComplete");
const CompletionPatchBody = z.object(CompletionFields).partial().openapi("CompletionPatch");
const PastRunBody = z
  .object({
    ended: z.enum(["completed", ...RUN_RESULTS]),
    startedOn: IsoDate.nullable().optional(),
    endedOn: IsoDate.openapi({ description: "The day it ended or was finished; not in the future." }),
    played: NullableDurationInput.optional().openapi({ description: "Hours of this run." }),
    playedMin: NullableDurationInput.optional().openapi({ description: "Alias of `played`." }),
    score: z.number().int().min(1).max(10).nullable().optional().openapi({ description: "Finished runs only." }),
    hundredPercent: z.boolean().nullable().optional().openapi({ description: "Finished runs only." }),
    name: nText.optional().openapi({ description: "Optional run name." }),
    inSteamTotal: z.boolean().optional().openapi({ description: "Steam's total already holds this run: take its hours off the run that total lifts. Default false." }),
  })
  .openapi("AddPastRun");

const completionValues = (b: z.infer<typeof CompletionPatchBody>) => {
  const { played, playedMin, hltbMain, hltbMainMin, story, storyMin, ...rest } = b;
  return { ...rest, playedMin: either(played, playedMin), hltbMainMin: either(hltbMain, hltbMainMin), storyMin: either(story, storyMin) };
};

const PlaythroughPatchBody = z
  .object({
    target: z.enum(TARGETS),
    startedOn: IsoDate.nullable(),
    onHold: z.boolean().openapi({ description: "Paused. Left out of the time-left total and of staleness warnings." }),
    clockStart: DurationInput,
    clockStartMin: DurationInput.openapi({ description: "Alias of `clockStart`." }),
    played: DurationInput.openapi({ description: "Total time on the game's clock (includes clockStart)" }),
    playedMin: DurationInput.openapi({ description: "Alias of `played`." }),
    currentArea: nText,
    lastPlayedOn: IsoDate.nullable(),
    notes: nText,
    name: nText.openapi({ description: "Run name; null shows as \"Run N\"." }),
    review: nText,
    endedOn: IsoDate.nullable(),
    result: z.enum(RUN_RESULTS).nullable(),
    storyOn: IsoDate.nullable().openapi({ description: "The day the story was finished; null removes it." }),
    story: NullableDurationInput.openapi({ description: "The run's own time when the story was finished (minutes or \"32h\"); null removes it." }),
    storyMin: NullableDurationInput.openapi({ description: "Alias of `story`." }),
    playedWith: PlayedWithInput.openapi({ description: "Who you played this run with: replaces the list. Up to 20 names of 40 characters; doubles (any case) are dropped." }),
  })
  .partial()
  .extend(HltbFields)
  .openapi("PlaythroughPatch");

const SessionBody = z
  .object({
    duration: DurationInput.optional().openapi({ description: "How long you played (must be > 0)" }),
    minutes: DurationInput.optional().openapi({ description: "Alias of `duration`." }),
    playedOn: IsoDate.optional().openapi({ description: "Default today" }),
    note: nText.optional(),
  })
  .openapi("AddSession");

const SessionPatchBody = SessionBody.openapi("SessionPatch");

const noteText = z.string().openapi({ description: "1 to 2000 characters; spaces at the ends are trimmed." });
const RunNoteBody = z
  .object({ text: noteText, notedOn: IsoDate.optional().openapi({ description: "Default today; not in the future." }) })
  .openapi("AddRunNote");
const RunNotePatchBody = z.object({ text: noteText, notedOn: IsoDate }).partial().openapi("RunNotePatch");

const ListQuery = z.object({
  status: z.enum(STATUSES).optional(),
  q: z.string().optional().openapi({ description: "Case-insensitive title substring" }),
  missing: z
    .enum(["hltbUrl", "backloggdUrl", "art"])
    .optional()
    .openapi({ description: "Only games without this: a HowLongToBeat link, a Backloggd link, or art (not found or failed). For Hermes: ?missing=hltbUrl." }),
  tag: z.string().optional().openapi({ description: "Only games with this tag (any case)." }),
  suggestOngoing: z.enum(["0", "1"]).optional().openapi({ description: "1: only games with an ongoingHint that you have not reviewed and have not marked ongoing." }),
});

const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});
const { 400: e400, 401: e401, 404: e404, 409: e409 } = errorResponses;
const errs = { 400: e400, 401: e401, 404: e404, 409: e409 };

// ---------------------------------------------------------------------------------------------------------------

const MergeInfoModel = z
  .object({
    runs: z.number().int(),
    activeRun: z.boolean().openapi({ description: "Has a run in progress; two such games can't be merged." }),
    sessions: z.number().int(),
    completions: z.number().int(),
    achievements: z.number().int(),
    achievementsUnlocked: z.number().int(),
    timeKeys: z.number().int(),
    hasPrice: z.boolean(),
  })
  .openapi("MergeInfo");
const DuplicateSideModel = z.object({ game: GameModel, info: MergeInfoModel }).openapi("DuplicateSide");
const DuplicatePairModel = z
  .object({ match: z.enum(["same", "similar"]), a: DuplicateSideModel, b: DuplicateSideModel })
  .openapi("DuplicatePair");
const MergeBody = z
  .object({ keepId: z.number().int().positive(), dropId: z.number().int().positive() })
  .openapi("MergeBody", { description: "Everything of `dropId` moves onto `keepId`; `dropId` is then deleted (undoable)." });
const MergeResultModel = z
  .object({
    game: GameModel,
    droppedTitle: z.string(),
    moved: z.object({
      runs: z.number().int(),
      completions: z.number().int(),
      achievements: z.number().int(),
      achievementsMerged: z.number().int(),
      timeKeys: z.number().int(),
      lookupItems: z.number().int(),
    }),
  })
  .openapi("MergeResult");

export function registerGamesRoutes(app: OpenAPIHono<AppEnv>) {
  // --- Games ------------------------------------------------------------------------------------------------

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/games",
      tags: ["Games"],
      summary: "List games",
      description: "All games (deleted ones excluded), sorted by title. Filter by status, a title substring, or a missing link.",
      request: { query: ListQuery },
      responses: { 200: json(z.array(GameModel)), 400: e400, 401: e401 },
    }),
    async (c) => {
      const { status, q, missing, tag, suggestOngoing } = c.req.valid("query");
      let list = await listGames(c.get("deps").db, { status });
      const needle = q?.trim().toLowerCase();
      if (needle) list = list.filter((g) => g.title.toLowerCase().includes(needle));
      if (tag?.trim()) list = list.filter((g) => g.tags.some((t) => tagKey(t) === tagKey(tag)));
      if (suggestOngoing === "1") list = list.filter((g) => g.ongoingHint !== null && !g.ongoingReviewed && !g.ongoing);
      if (missing === "art") list = list.filter((g) => g.artStatus === "not_found" || g.artStatus === "error");
      else if (missing) list = list.filter((g) => !g[missing]);
      return c.json(list, 200);
    },
  );

  // Registered before /api/games/{id} so "index" is never read as an id.
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/games/index",
      tags: ["Games"],
      summary: "Game index",
      description: "Every game reduced to id, title, status, HLTB main time and art fields (about a fifth of the size of GET /api/games). For search lists and pickers.",
      responses: { 200: json(z.array(GameIndexItemModel)), 401: e401 },
    }),
    async (c) => {
      const list = await listGames(c.get("deps").db);
      return c.json(
        list.map((g) => ({
          id: g.id,
          title: g.title,
          status: g.status,
          hltbMainMin: g.hltbMainMin,
          steamAppId: g.steamAppId,
          artStatus: g.artStatus,
          artVersion: g.artVersion,
          artKinds: g.artKinds,
          artPrefs: g.artPrefs ?? null,
        })),
        200,
      );
    },
  );

  // Registered before /api/games/{id} so "duplicates" and "merge" are never read as ids.
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/games/duplicates",
      tags: ["Games"],
      summary: "Possible duplicate games",
      description:
        "Pairs of games with the same title (`same`) or the same title ignoring accents and punctuation (`similar`), each with what a merge would move. Nothing is merged.",
      responses: { 200: json(z.object({ items: z.array(DuplicatePairModel) })), 401: e401 },
    }),
    async (c) => c.json({ items: await findDuplicates(c.get("deps").db) }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/merge",
      tags: ["Games"],
      summary: "Merge two games",
      description:
        "Moves runs (with sessions and notes), completions, achievements (the same one on both is kept once, unlocked first), tags, time keys, lookup items and the price of `dropId` onto `keepId`, " +
        "fills empty fields on `keepId` from `dropId`, and deletes `dropId`. One undoable activity. Answers 409 when both games have a run in progress.",
      request: body(MergeBody),
      responses: { 200: json(mutation(MergeResultModel)), ...errs },
    }),
    async (c) => {
      const { keepId, dropId } = c.req.valid("json");
      const { db, env } = c.get("deps");
      return c.json(await mergeGames(db, keepId, dropId, sourceOf(c.get("auth")), { steamConfigured: serverSyncsSteam(env) }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/games/{id}/merge-info",
      tags: ["Games"],
      summary: "What merging this game would move",
      request: { params: IdParam },
      responses: { 200: json(MergeInfoModel), 401: e401, 404: errorResponses[404] },
    }),
    async (c) => c.json(await getMergeInfo(c.get("deps").db, c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/counts",
      tags: ["Stats"],
      summary: "Sidebar counts",
      description: "Games per status (backlog, playing, completed) and pending lookup items: a few COUNT queries, no calculations.",
      responses: { 200: json(CountsModel), 401: e401 },
    }),
    async (c) => c.json(await getCounts(c.get("deps").db), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/currencies",
      tags: ["Games"],
      summary: "Currencies for a price",
      description: "`preferred` is what a new price starts with: the most recently priced game's currency, else the price region's, else GBP. `used` lists the currencies on your games.",
      responses: { 200: json(z.object({ preferred: z.string(), used: z.array(z.string()) }).openapi("Currencies")), 401: e401 },
    }),
    async (c) => c.json(await paidCurrencies(c.get("deps").db), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games",
      tags: ["Games"],
      summary: "Add a game",
      description: "Creates a game (default status backlog). Creating it as playing also opens a playthrough.",
      request: body(GameCreateBody),
      responses: { 201: json(mutation(GameModel), "Created"), ...errs },
    }),
    async (c) => {
      const b = c.req.valid("json");
      const r = await createGame(c.get("deps").db, gameValues(b), sourceOf(c.get("auth")));
      return c.json(r, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/games/{id}",
      tags: ["Games"],
      summary: "Get one game with its history",
      description: "The game plus its playthroughs (with sessions, active first), completions and achievements.",
      request: { params: IdParam },
      responses: { 200: json(GameDetailModel), ...errs },
    }),
    async (c) => {
      const { db, enricher, today } = c.get("deps");
      const detail = await getGame(db, c.req.valid("param").id);
      return c.json({ ...detail, waitingTime: await waitingTimeFor(db, detail, today()), lookingUp: await lookingUp(db, detail.game, enricher) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/games/{id}/run-events",
      tags: ["Games"],
      summary: "When a game's runs were shelved and resumed",
      description: "Shelve and resume events read from the change log (entries that were undone are left out), oldest first. Runs shelved before the log recorded them have none.",
      request: { params: IdParam },
      responses: { 200: json(z.object({ events: z.array(RunEventModel) }).openapi("RunEvents")), ...errs },
    }),
    async (c) => {
      const { db, env } = c.get("deps");
      const id = c.req.valid("param").id;
      await requireGameRow(db, id);
      return c.json({ events: await listRunEvents(db, id, env.TZ) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/games/{id}",
      tags: ["Games"],
      summary: "Edit a game",
      description: "Partial update of any editable field; send null to clear a field. Durations accept \"23h 50m\".",
      request: { params: IdParam, ...body(GamePatchBody) },
      responses: { 200: json(mutation(GameModel)), ...errs },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const r = await updateGame(db, c.req.valid("param").id, gameValues(c.req.valid("json")), sourceOf(c.get("auth")), today());
      return c.json(r, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/games/{id}",
      tags: ["Games"],
      summary: "Delete a game",
      description: "Soft delete: the game and its history disappear from every list. Undo via the activity log.",
      request: { params: IdParam },
      responses: { 200: json(mutation(GameModel)), ...errs },
    }),
    async (c) => c.json(await deleteGame(c.get("deps").db, c.req.valid("param").id, sourceOf(c.get("auth"))), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/details",
      tags: ["Games"],
      summary: "Fill in the empty details now",
      description:
        "Looks the game up (IGDB when keys are set, then the Steam store) and fills only the empty fields: release year and date, genre, type (DLC), IGDB id, Steam app, HLTB-style lengths from IGDB, and platform for Steam games. " +
        "Nothing you set is overwritten. `filled` lists the fields that changed (camelCase); activityId is null when nothing changed. 409 when lookups are off (ENRICH=off) or a source is busy.",
      request: { params: IdParam },
      responses: {
        200: json(z.object({ result: GameModel, activityId: z.number().int().nullable(), filled: z.array(z.string()) }), "Filled"),
        ...errs,
      },
    }),
    async (c) => {
      const filler = detailsFor(c.get("deps").db);
      if (!filler?.enabled) throw new ConflictError("Lookups are off (ENRICH=off), so details can't be filled in.");
      try {
        return c.json(await filler.fillOne(c.req.valid("param").id, sourceOf(c.get("auth")), { manual: true }), 200);
      } catch (e) {
        if (e instanceof DetailsBusyError) throw new ConflictError(e.message);
        throw e;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/compat",
      tags: ["Games"],
      summary: "Check Linux compatibility now",
      description:
        "Reads the game's ProtonDB tier and Steam Deck rating (public endpoints; only the Steam app id is sent) and caches them on the game. Not an undoable activity, so activityId is always null. " +
        "Games without a Steam app are returned unchanged. 409 when lookups are off (ENRICH=off) or a source is busy.",
      request: { params: IdParam },
      responses: { 200: json(z.object({ result: GameModel, activityId: z.null() }), "Checked"), ...errs },
    }),
    async (c) => {
      const checker = compatFor(c.get("deps").db);
      if (!checker?.enabled) throw new ConflictError("Lookups are off (ENRICH=off), so compatibility can't be checked.");
      try {
        return c.json({ result: await checker.checkOne(c.req.valid("param").id), activityId: null }, 200);
      } catch (e) {
        if (e instanceof CompatBusyError) throw new ConflictError(e.message);
        throw e;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/bulk",
      tags: ["Games"],
      summary: "Edit several games at once",
      description: "Applies the same priority/platform/owned/type/genre change to up to 500 games (one undoable activity).",
      request: body(BulkBody),
      responses: { 200: json(mutation(z.array(GameModel))), ...errs },
    }),
    async (c) => {
      const { ids, patch } = c.req.valid("json");
      return c.json(await bulkUpdateGames(c.get("deps").db, ids, patch, sourceOf(c.get("auth")), c.get("deps").today()), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/bulk-run",
      tags: ["Games"],
      summary: "Shelve, drop or complete several games being played",
      description: "Applies the same end to up to 200 games that are being played, in one undoable activity. `date` is the end or completion date (default today). If one game can't be changed, none are.",
      request: body(
        z
          .object({
            ids: z.array(z.number().int().positive()).min(1).max(200),
            action: z.enum(["shelve", "drop", "complete"]),
            date: IsoDate.optional(),
          })
          .openapi("GameBulkRunBody"),
      ),
      responses: { 200: json(mutation(z.object({ count: z.number().int() }).openapi("GameBulkRunResult"))), ...errs },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const b = c.req.valid("json");
      return c.json(await bulkRunAction(db, b.ids, b.action, { date: b.date, today: today() }, sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/bulk-delete",
      tags: ["Games"],
      summary: "Delete several games at once",
      description:
        "Soft-deletes up to 1000 games like DELETE /api/games/{id}, in one undoable activity. Ids that don't exist or are already deleted are ignored and listed in `ignored`.",
      request: body(z.object({ ids: z.array(z.number().int().positive()).min(1).max(1000) }).openapi("GameBulkDeleteBody")),
      responses: {
        200: json(
          mutation(
            z
              .object({ count: z.number().int(), ignored: z.array(z.number().int()) })
              .openapi("GameBulkDeleteResult"),
          ),
        ),
        ...errs,
      },
    }),
    async (c) => c.json(await bulkDeleteGames(c.get("deps").db, c.req.valid("json").ids, sourceOf(c.get("auth"))), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/start",
      tags: ["Games"],
      summary: "Start playing a game",
      description: "backlog → playing (or completed → playing as a replay). Opens a new active playthrough.",
      request: { params: IdParam, ...body(StartBody) },
      responses: { 200: json(mutation(StartResultModel)), ...errs },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const b = c.req.valid("json");
      const input = {
        target: b.target,
        platform: b.platform,
        startedOn: b.startedOn,
        clockStartMin: either(b.clockStart, b.clockStartMin),
        mode: b.mode,
        name: b.name,
        waitingTime: b.waitingTime,
        skipWaitingDay: b.skipWaitingDay,
        today: today(),
      };
      return c.json(await startPlaying(db, c.req.valid("param").id, input, sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/complete",
      tags: ["Games"],
      summary: "Mark a game as completed",
      description:
        "playing → completed (closes the active playthrough) or backlog → completed. Time played defaults to the playthrough's total.",
      request: { params: IdParam, body: { content: { "application/json": { schema: CompleteBody } } } },
      responses: { 200: json(mutation(CompleteResultModel)), ...errs },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const input = { ...completionValues(c.req.valid("json") ?? {}), today: today() };
      return c.json(await markComplete(db, c.req.valid("param").id, input, sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/runs",
      tags: ["Games"],
      summary: "Add a past run",
      description: "A run from before: a closed playthrough, with its completion when `ended` is completed. The game's status and the run being played are not changed. One change, with Undo.",
      request: { params: IdParam, ...body(PastRunBody) },
      responses: { 200: json(mutation(PastRunResultModel)), ...errs },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const { played, playedMin, ...b } = c.req.valid("json");
      const input = { ...b, playedMin: either(played, playedMin), today: today() };
      return c.json(await addPastRun(db, c.req.valid("param").id, input, sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/continue-100",
      tags: ["Games"],
      summary: "Continue a completed game for 100%",
      description:
        "completed → playing: reopens the latest completion's run with target 100% and notes the story on it. Play time a tracker saw since (the open start-playing suggestion) goes on that run. The completion is left as it is until you mark the game complete again, which then changes it instead of adding one. 409 when the game isn't completed or the latest completion is already 100%.",
      request: { params: IdParam },
      responses: { 200: json(mutation(StartResultModel)), ...errs },
    }),
    async (c) => c.json(await continueFor100(c.get("deps").db, c.req.valid("param").id, c.get("deps").today(), sourceOf(c.get("auth"))), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/end-run",
      tags: ["Games"],
      summary: "Drop or shelve the current run",
      description: "playing → backlog. The active playthrough is closed with a result (dropped or shelved) and an end date, and stays as a run in the game's history.",
      request: { params: IdParam, ...body(EndRunBody) },
      responses: { 200: json(mutation(StartResultModel)), ...errs },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const b = c.req.valid("json");
      return c.json(await endRun(db, c.req.valid("param").id, { result: b.result, endedOn: b.endedOn, today: today() }, sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/games/{id}/backlog",
      tags: ["Games"],
      summary: "Move a game back to the backlog",
      description: "playing or completed → backlog. An active playthrough is closed and kept as history.",
      request: { params: IdParam },
      responses: { 200: json(mutation(StartResultModel)), ...errs },
    }),
    async (c) => c.json(await moveToBacklog(c.get("deps").db, c.req.valid("param").id, sourceOf(c.get("auth"))), 200),
  );

  // --- Playthroughs & sessions ------------------------------------------------------------------------------

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/playthroughs/{id}",
      tags: ["Now playing"],
      summary: "Edit a playthrough",
      description: "Target, dates, clock, current area, notes and per-playthrough HLTB overrides (null falls back to the game's).",
      request: { params: IdParam, ...body(PlaythroughPatchBody) },
      responses: { 200: json(mutation(PlaythroughModel)), ...errs },
    }),
    async (c) => {
      const { clockStart, clockStartMin, played, playedMin, story, storyMin, hltbMain: _a, hltbExtra: _b, hltb100: _c, ...rest } =
        c.req.valid("json");
      const patch = {
        storyMin: either(story, storyMin),
        ...rest,
        ...hltb(c.req.valid("json")),
        clockStartMin: either(clockStart, clockStartMin),
        playedMin: either(played, playedMin),
      };
      const { db, today } = c.get("deps");
      return c.json(await updatePlaythrough(db, c.req.valid("param").id, patch, today(), sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/playthroughs/{id}",
      tags: ["Now playing"],
      summary: "Delete a finished playthrough",
      description: "Deletes a closed playthrough, its sessions and its notes. The current playthrough can't be deleted (409).",
      request: { params: IdParam },
      responses: { 200: json(mutation(PlaythroughModel)), ...errs },
    }),
    async (c) => c.json(await deletePlaythrough(c.get("deps").db, c.req.valid("param").id, sourceOf(c.get("auth"))), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/playthroughs/{id}/split",
      tags: ["Now playing"],
      summary: "Split a run in two",
      description:
        "Sessions, notes and completions from `date` on move to a new run, which takes over how the run stands now (playing, target, area, ending, review, notes, lengths). The total time stays the same; time with no session stays with the first run. One undoable change.",
      request: { params: IdParam, ...body(SplitRunBody) },
      responses: { 200: json(mutation(z.object({ earlier: PlaythroughModel, later: PlaythroughModel }).openapi("SplitRunResult"))), ...errs },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      return c.json(await splitRun(db, c.req.valid("param").id, { ...c.req.valid("json"), today: today() }, sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/playthroughs/{id}/merge-previous",
      tags: ["Now playing"],
      summary: "Merge a run with the one before it",
      description:
        "`id` is the later of the two. They become one run (the lower id stays) with all sessions, notes, reviews and completions, and the same total time. Refused when the earlier run is finished. One undoable change.",
      request: { params: IdParam },
      responses: { 200: json(mutation(PlaythroughModel)), ...errs },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      return c.json(await mergeWithPreviousRun(db, c.req.valid("param").id, today(), sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/playthroughs/{id}/leave-out-earlier",
      tags: ["Now playing"],
      summary: "Leave out the time from before a run",
      description:
        "For a run whose time includes Steam time from before it (30 minutes or more that none of its days explains): the clock at its start goes up by that much, so the game's total stays and the run shows what was played on it. Filled-in hours on its completion follow, and story hours that no longer fit. Refused (409) when there is nothing to leave out. One undoable change.",
      request: { params: IdParam },
      responses: { 200: json(mutation(PlaythroughModel)), ...errs },
    }),
    async (c) => c.json(await leaveOutEarlier(c.get("deps").db, c.req.valid("param").id, sourceOf(c.get("auth"))), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/playthroughs/{id}/sessions",
      tags: ["Now playing"],
      summary: "Log play time (+ time)",
      description: "Adds a session: the time is added to the playthrough's total and last played moves forward.",
      request: { params: IdParam, ...body(SessionBody) },
      responses: { 200: json(mutation(SessionResultModel)), ...errs },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const b = c.req.valid("json");
      const minutes = either(b.duration, b.minutes);
      if (minutes === undefined) throw new ValidationError("duration is missing.");
      const input = { minutes, playedOn: b.playedOn, note: b.note, today: today() };
      return c.json(await addSession(db, c.req.valid("param").id, input, sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/sessions/{id}",
      tags: ["Now playing"],
      summary: "Edit a hand-logged play session",
      description: "Changes the minutes and/or day (and note) of a session you logged. Steam rows can't be edited (409). The playthrough's total follows.",
      request: { params: IdParam, ...body(SessionPatchBody) },
      responses: { 200: json(mutation(SessionResultModel)), ...errs },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const b = c.req.valid("json");
      const minutes = b.duration === undefined && b.minutes === undefined ? undefined : either(b.duration, b.minutes);
      return c.json(await updateSession(db, c.req.valid("param").id, { minutes, playedOn: b.playedOn, note: b.note }, today(), sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/sessions/{id}",
      tags: ["Now playing"],
      summary: "Delete a play session",
      description: "Removes the session and takes its time off the playthrough. Returns the updated playthrough.",
      request: { params: IdParam },
      responses: { 200: json(mutation(PlaythroughModel)), ...errs },
    }),
    async (c) => c.json(await deleteSession(c.get("deps").db, c.req.valid("param").id, sourceOf(c.get("auth"))), 200),
  );

  // --- Run notes ----------------------------------------------------------------------------------------------

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/playthroughs/{id}/notes",
      tags: ["Now playing"],
      summary: "Add a note to a run",
      description: "A dated journal entry on any run, open or closed. The date may be before the run started, but not in the future.",
      request: { params: IdParam, ...body(RunNoteBody) },
      responses: { 200: json(mutation(RunNoteModel)), ...errs },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const b = c.req.valid("json");
      return c.json(await addRunNote(db, c.req.valid("param").id, { text: b.text, notedOn: b.notedOn, today: today() }, sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/run-notes/{id}",
      tags: ["Now playing"],
      summary: "Edit a note",
      description: "Changes the text and/or date. Editing an Area history entry never changes the run's Area box.",
      request: { params: IdParam, ...body(RunNotePatchBody) },
      responses: { 200: json(mutation(RunNoteModel)), ...errs },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      return c.json(await updateRunNote(db, c.req.valid("param").id, c.req.valid("json"), today(), sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/run-notes/{id}",
      tags: ["Now playing"],
      summary: "Delete a note",
      description: "Removes a note, or an entry of the Area history (the run's Area box stays as it is). Returns what was removed.",
      request: { params: IdParam },
      responses: { 200: json(mutation(RunNoteModel)), ...errs },
    }),
    async (c) => c.json(await deleteRunNote(c.get("deps").db, c.req.valid("param").id, sourceOf(c.get("auth"))), 200),
  );

  // --- Completions ------------------------------------------------------------------------------------------

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/completions",
      tags: ["Completed"],
      summary: "List completions",
      description: "Every completion record of a non-deleted game, newest first. Each carries its gameId.",
      responses: { 200: json(z.array(CompletionModel)), 401: e401 },
    }),
    async (c) => {
      const { completions } = await loadTrackerData(c.get("deps").db);
      completions.sort((a, b) => b.completedOn.localeCompare(a.completedOn) || b.id - a.id);
      return c.json(completions, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/completions/{id}",
      tags: ["Completed"],
      summary: "Edit a completion",
      description: "Partial update of date, time played, score, 100%, recommend, notes, the HLTB main override or who you played with (kept on the playthrough when the completion has one, so read it there).",
      request: { params: IdParam, ...body(CompletionPatchBody) },
      responses: { 200: json(mutation(CompletionModel)), ...errs },
    }),
    async (c) => {
      const patch = completionValues(c.req.valid("json"));
      const { db, today } = c.get("deps");
      return c.json(await updateCompletion(db, c.req.valid("param").id, patch, today(), sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/completions/bulk",
      tags: ["Completed"],
      summary: "Score several completions at once",
      description: "Sets (or clears, with null) the score of up to 500 completions in one undoable activity.",
      request: body(
        z
          .object({
            ids: z.array(z.number().int().positive()).min(1).max(500),
            patch: z.object({ score: z.number().int().min(1).max(10).nullable() }),
          })
          .openapi("CompletionBulkUpdate"),
      ),
      responses: { 200: json(mutation(z.object({ count: z.number().int() }).openapi("CompletionBulkResult"))), ...errs },
    }),
    async (c) => {
      const b = c.req.valid("json");
      return c.json(await bulkUpdateCompletions(c.get("deps").db, b.ids, b.patch, sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/completions/{id}",
      tags: ["Completed"],
      summary: "Delete a completion",
      description: "Deletes the completion record. The game's status is unchanged (use POST /api/games/{id}/backlog).",
      request: { params: IdParam },
      responses: { 200: json(mutation(CompletionModel)), ...errs },
    }),
    async (c) => c.json(await deleteCompletion(c.get("deps").db, c.req.valid("param").id, sourceOf(c.get("auth"))), 200),
  );
}
