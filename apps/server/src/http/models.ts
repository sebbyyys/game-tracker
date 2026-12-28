import { z } from "@hono/zod-openapi";
import {
  ACHIEVEMENT_STATUSES,
  ACHIEVEMENT_TYPES,
  ART_KINDS,
  ART_STATUSES,
  CRITIC_SOURCES,
  GAME_TYPES,
  LOOKUP_STATUSES,
  ORIGINS,
  PRIORITIES,
  RECOMMEND,
  STATUSES,
  RUN_NOTE_KINDS,
  RUN_RESULTS,
  TARGETS,
  UNSET_PRIORITY,
  PLAY_SOURCES,
} from "@gt/core";
import { ArtPrefsModel, IsoDate, Minutes } from "./schemas.ts";

/** OpenAPI output models mirroring packages/core/src/types.ts. */
const nMin = Minutes.nullable();
const nDate = IsoDate.nullable();
const nStr = z.string().nullable();

export const GameModel = z
  .object({
    id: z.number().int(),
    title: z.string(),
    releaseYear: z.number().int().nullable(),
    type: z.enum(GAME_TYPES),
    platform: nStr,
    genre: nStr,
    genres: z
      .array(z.string())
      .nullable()
      .openapi({ description: "Every genre the store lists (Steam, else IGDB), filled by the details lookup and not accepted in create or update; genre is the one you can edit. null: never looked up; []: looked up, none listed.", example: ["Action", "Adventure", "RPG"] }),
    developers: z
      .array(z.string())
      .nullable()
      .openapi({ description: "Who made it (Steam, else IGDB), filled by the details lookup and not accepted in create or update. null: never looked up; []: looked up, none listed.", example: ["FromSoftware"] }),
    series: z
      .array(z.string())
      .nullable()
      .openapi({ description: "Series and franchise names from IGDB, filled by the details lookup (needs the IGDB keys). null: never looked up; []: looked up, none.", example: ["Dark Souls"] }),
    criticScore: z.number().int().min(0).max(100).nullable().openapi({ description: "Critics' score out of 100 (Metacritic as Steam shows it, else IGDB's from at least 3 critic reviews); null: none known. Information only: nothing is worked out from it." }),
    criticSource: z.enum(CRITIC_SOURCES).nullable().openapi({ description: "Where criticScore came from; null when there is no score." }),
    owned: z.boolean(),
    playedBefore: z.boolean(),
    priority: z.enum(PRIORITIES).nullable(),
    hltbMainMin: nMin,
    hltbExtraMin: nMin,
    hltb100Min: nMin,
    addedOn: nDate,
    paidMinor: z.number().int().nullable().openapi({ description: "What you paid, in hundredths of paidCurrency; 0 means free or a gift; null: not said." }),
    paidCurrency: nStr.openapi({ description: "Three-letter currency code of paidMinor; null exactly when paidMinor is." }),
    notes: nStr,
    backloggdUrl: nStr,
    hltbUrl: nStr,
    status: z.enum(STATUSES),
    origin: z.enum(ORIGINS),
    steamAppId: z.number().int().nullable().openapi({ description: "Steam app the art came from (null: none)." }),
    artStatus: z
      .enum(ART_STATUSES)
      .nullable()
      .openapi({ description: "null: not looked up yet. pending: queued. found / not_found / skipped (marked not on Steam) / error." }),
    artVersion: z.number().int().openapi({ description: "Changes whenever the cached art changes; append ?v= to art URLs." }),
    artKinds: z
      .array(z.enum(ART_KINDS))
      .openapi({ description: "Art files available at GET /api/games/{id}/art/{kind}." }),
    artPrefs: ArtPrefsModel.nullable().optional().openapi({ description: "Your own pictures and their framing; null when there are neither." }),
    tags: z.array(z.string()).openapi({ description: "Your labels, in the order added.", example: ["co-op", "comfort"] }),
    trackAchievements: z
      .boolean()
      .nullable()
      .openapi({ description: "Steam achievement tracking: null = automatic (every few hours while playing or completed, otherwise after it is played or about monthly), true = always, false = never." }),
    achievementsSyncedAt: z.iso.datetime({ offset: true }).nullable().openapi({ description: "When achievements were last synced from Steam." }),
    igdbId: z.number().int().nullable().openapi({ description: "IGDB game id (null: unknown)." }),
    detailsSkip: z.array(z.string()).openapi({ description: "Fields the automatic details lookup leaves alone because you undid or cleared them. Fill in details now ignores this." }),
    releaseDate: nDate.openapi({ description: "Exact release date when a source knows it; releaseYear is the year." }),
    detailsCheckedAt: z.iso.datetime({ offset: true }).nullable().openapi({ description: "Last automatic details lookup; null: never tried." }),
    steamPlaytimeMin: z.number().int().nullable().openapi({ description: "Steam's total play time for this game, in minutes." }),
    steamLastPlayedOn: nDate.openapi({ description: "Steam's last-played date." }),
    steamPlaytimeSyncedAt: z.iso.datetime({ offset: true }).nullable().openapi({ description: "When the Steam play time was last read." }),
    protondbTier: z.string().nullable().openapi({ description: "ProtonDB rating (platinum, gold, silver, bronze, borked, pending); null: no reports or not checked." }),
    deckStatus: z.enum(["verified", "playable", "unsupported", "unknown"]).nullable().openapi({ description: "Steam Deck compatibility; null: not checked." }),
    compatCheckedAt: z.iso.datetime({ offset: true }).nullable().openapi({ description: "Last ProtonDB / Steam Deck lookup; null: never." }),
    ongoing: z.boolean().openapi({ description: "Your mark for a game that never finishes (online / live service). Ongoing games are left out of backlog totals, time to clear, quick wins and picks, and have no time left or estimated finish." }),
    ongoingHint: z.string().nullable().openapi({ description: "Why Steam suggests marking it ongoing, e.g. \"Free to play, Online PvP\"; null: no suggestion or not checked. Hide it when ongoingReviewed is true." }),
    ongoingReviewed: z.boolean().openapi({ description: "You accepted or dismissed the ongoing suggestion." }),
    earlyAccess: z.boolean().nullable().openapi({ description: "Steam lists it as Early Access; null: not checked." }),
    releaseNote: z.string().nullable().openapi({ description: "Steam's release text when there is no exact day (\"Q2 2027\", \"Coming soon\"); null otherwise." }),
    priceTargetMinor: z.number().int().nullable().openapi({ description: "Price alert: notify when the lowest price drops to this (minor units, pence). null: no alert." }),
  })
  .openapi("Game");

/** What the UI tables read. Views are UI-only; the full Game (notes, links, genre...) comes from /api/games and /api/games/{id}. */
export const VIEW_GAME_OMIT = { genre: true, genres: true, developers: true, series: true, criticScore: true, criticSource: true, notes: true, backloggdUrl: true, hltbUrl: true, hltbExtraMin: true, origin: true, addedOn: true } as const;
export const ViewGameModel = GameModel.omit(VIEW_GAME_OMIT).openapi("ViewGame", {
  description: "A game as the table views carry it: the Game fields minus genre, genres, developers, series, critic score, notes, links, HLTB main + extra, origin and \"Got it on\" date.",
});
/** Drop the fields a table view never shows (the web app asks /api/games/{id} for the rest). */
export function viewGame<G extends object>(g: G) {
  const { genre: _a, genres: _h, developers: _i, series: _j, criticScore: _k, criticSource: _l, notes: _b, backloggdUrl: _c, hltbUrl: _d, hltbExtraMin: _e, origin: _f, addedOn: _g, ...rest } = g as G & Record<string, unknown>;
  return rest as Omit<G, keyof typeof VIEW_GAME_OMIT>;
}

export const GameIndexItemModel = z
  .object({
    id: z.number().int(),
    title: z.string(),
    status: z.enum(STATUSES),
    hltbMainMin: nMin,
    steamAppId: z.number().int().nullable(),
    artStatus: z.enum(ART_STATUSES).nullable(),
    artVersion: z.number().int(),
    artKinds: z.array(z.enum(ART_KINDS)),
    artPrefs: ArtPrefsModel.nullable().optional(),
  })
  .openapi("GameIndexItem", { description: "A game reduced to what search lists and pickers need." });

export const CountsModel = z
  .object({
    backlog: z.number().int(),
    playing: z.number().int(),
    completed: z.number().int(),
    lookupPending: z.number().int().openapi({ description: "Lookup items with status Pending (waiting for HowLongToBeat times)." }),
    wishlist: z.number().int().openapi({ description: "Live backlog games with owned = false (the wishlist)." }),
  })
  .openapi("Counts", { description: "The numbers shown beside the sidebar sections." });

export const HoursModel = z.record(z.string(), Minutes).openapi({ description: "Minutes per local hour of the day played, keys 0 to 23. Left out when the time of day isn't known; can add up to less than the minutes." });

export const PlaySessionModel = z
  .object({ id: z.number().int(), playthroughId: z.number().int(), playedOn: IsoDate, minutes: Minutes, note: nStr, source: z.enum(PLAY_SOURCES).openapi({ description: "steam: one row per playthrough per day from Steam sync; manual: logged by you." }), hours: HoursModel.optional() })
  .openapi("PlaySession");

export const PlaythroughModel = z
  .object({
    id: z.number().int(),
    gameId: z.number().int(),
    active: z.boolean(),
    target: z.enum(TARGETS),
    startedOn: nDate,
    onHold: z.boolean(),
    clockStartMin: Minutes,
    playedMin: Minutes,
    currentArea: nStr,
    lastPlayedOn: nDate,
    notes: nStr,
    hltbMainMin: nMin,
    hltbExtraMin: nMin,
    hltb100Min: nMin,
    name: nStr,
    result: z.enum(RUN_RESULTS).nullable(),
    endedOn: nDate,
    review: nStr,
    storyOn: nDate.optional(),
    storyMin: nMin.optional(),
    playedWith: z.array(z.string()).optional().openapi({ description: "Who you played this run with." }),
  })
  .openapi("Playthrough");

export const RunNoteModel = z
  .object({
    id: z.number().int(),
    playthroughId: z.number().int(),
    notedOn: IsoDate,
    kind: z.enum(RUN_NOTE_KINDS).openapi({ description: "note: a journal entry you wrote; area: the history of the run's Area box, written by the server." }),
    text: z.string(),
  })
  .openapi("RunNote");

export const CompletionModel = z
  .object({
    id: z.number().int(),
    gameId: z.number().int(),
    playthroughId: z.number().int().nullable(),
    startedOn: nDate,
    completedOn: IsoDate,
    playedMin: nMin,
    score: z.number().int().min(1).max(10).nullable(),
    hundredPercent: z.boolean().nullable(),
    recommend: z.enum(RECOMMEND).nullable(),
    notes: nStr,
    hltbMainMin: nMin,
    storyOn: nDate.optional(),
    storyMin: nMin.optional(),
    playedWith: z.array(z.string()).optional().openapi({ description: "Who you played with, for a completion with no playthrough; one with a playthrough keeps the names there." }),
  })
  .openapi("Completion");

export const AchievementModel = z
  .object({
    id: z.number().int(),
    gameId: z.number().int(),
    name: z.string(),
    description: nStr,
    type: z.enum(ACHIEVEMENT_TYPES),
    status: z.enum(ACHIEVEMENT_STATUSES),
    unlockedOn: nDate,
    rarityPct: z.number().nullable(),
    notes: nStr,
    steamApiName: nStr.openapi({ description: "Steam's achievement name; null for ones added by hand. Read-only." }),
    hasIcon: z.boolean().optional().openapi({ description: "Steam gave this achievement an icon; fetch it from GET /api/achievements/{id}/icon (add ?gray=1 for the locked version)." }),
    hidden: z.boolean().optional().openapi({ description: "Steam keeps this achievement's description secret until it is unlocked. Read-only." }),
    target: z.boolean().openapi({ description: "You're going for this achievement. Stays true after it unlocks." }),
    targetedAt: z.iso.datetime({ offset: true }).nullable().openapi({ description: "When it was marked as a target; null when it isn't one." }),
  })
  .openapi("Achievement");

export const LookupItemModel = z
  .object({
    id: z.number().int(),
    name: z.string(),
    status: z.enum(LOOKUP_STATUSES),
    hltbMainMin: nMin,
    hltbExtraMin: nMin,
    hltb100Min: nMin,
    matchedAs: nStr,
    matchPct: z.number().nullable(),
    hltbUrl: nStr,
    notes: nStr,
    gameId: z.number().int().nullable(),
  })
  .openapi("LookupItem");

export const GameDetailModel = z
  .object({
    game: GameModel,
    playthroughs: z.array(
      PlaythroughModel.extend({
        sessions: z.array(PlaySessionModel),
        journal: z.array(RunNoteModel).openapi({ description: "Your notes and the Area history of this run, oldest first." }),
      }),
    ),
    completions: z.array(CompletionModel),
    achievements: z.array(AchievementModel),
    waitingTime: z
      .object({
        source: z.string(),
        minutes: z.number().int(),
        days: z.array(z.object({ date: z.string(), minutes: z.number().int() })),
        clockMin: z.number().int(),
      })
      .nullable()
      .openapi({ description: "Play time a tracker saw before the game was started (not for a game being played). Starting it puts this on the run." }),
    lookingUp: z.boolean().openapi({ description: "True for about two minutes after the game was added while art, details or Linux ratings are still on their way. Poll until false." }),
  })
  .openapi("GameDetail");

// ---------------------------------------------------------------------------------------------------------------
// Lifecycle results

export const StartResultModel = z
  .object({ game: GameModel, playthrough: PlaythroughModel.nullable() })
  .openapi("LifecycleResult");

export const CompleteResultModel = z
  .object({ game: GameModel, completion: CompletionModel, playthrough: PlaythroughModel.nullable() })
  .openapi("CompleteResult");

export const PastRunResultModel = z
  .object({ game: GameModel, playthrough: PlaythroughModel, completion: CompletionModel.nullable() })
  .openapi("PastRunResult");

export const SessionResultModel = z
  .object({ session: PlaySessionModel, playthrough: PlaythroughModel })
  .openapi("SessionResult");

// ---------------------------------------------------------------------------------------------------------------
// Steam suggestions

export const SuggestionModel = z
  .object({
    id: z.number().int(),
    gameId: z.number().int(),
    title: z.string(),
    status: z.enum(STATUSES),
    kind: z.enum(["start_playing", "mark_complete"]),
    reason: z.string().openapi({ description: "A plain sentence for the user." }),
    payload: z.object({
      playedMin: Minutes.optional(),
      steamPlaytimeMin: Minutes.optional(),
      achievement: z.string().optional(),
      beforeMin: Minutes.optional(),
      days: z.array(z.object({ date: z.string(), minutes: Minutes, hours: z.record(z.string(), Minutes).optional() })).optional(),
      runMode: z.enum(["continue", "new"]).optional(),
      runLabel: z.string().optional(),
      hasRuns: z.boolean().optional(),
    }),
    createdAt: z.string(),
  })
  .openapi("Suggestion");

// ---------------------------------------------------------------------------------------------------------------
// View rows (packages/core/src/calc). Durations in minutes, ratios 0–1.

const priorityKey = z.enum([...PRIORITIES, UNSET_PRIORITY]);
const nNum = z.number().nullable();
const nInt = z.number().int().nullable();

export const BacklogRowModel = z
  .object({
    gameId: z.number().int(),
    owned: z.boolean(),
    wishlist: z.boolean().openapi({ description: "In the backlog but not owned" }),
    lengthBucket: nStr,
    pickScore: nNum.openapi({ description: "Owned backlog games only: priority points + length bonus" }),
    pickRank: nInt.openapi({ description: "Competition rank (1, 1, 3) among owned backlog games" }),
    completionistRatio: nNum,
    releaseAge: nInt,
    whatNext: nNum.openapi({ description: "\"What next\" score, 0 to 100; null for ongoing games" }),
    whatNextReasons: z.array(z.string()).openapi({ description: "Up to three plain reasons, strongest first" }),
  })
  .openapi("BacklogRow");

export const PlayingRowModel = z
  .object({
    playthroughId: z.number().int(),
    gameId: z.number().int(),
    title: z.string(),
    platform: nStr,
    target: z.enum(TARGETS),
    startedOn: nDate,
    onHold: z.boolean(),
    lastPlayedOn: nDate,
    currentArea: nStr,
    clockStartMin: Minutes,
    playedMin: Minutes.openapi({ description: "This run's time: the clock minus clockStartMin" }),
    totalMin: Minutes.openapi({ description: "The game's whole clock, earlier runs included" }),
    targetMin: nMin,
    progress: nNum.openapi({ description: "played / target, 0–1" }),
    hoursLeftMin: nMin.openapi({ description: "Minutes still to play to reach the target" }),
    daysActive: nInt,
    daysSincePlayed: nInt,
    stale: z.boolean(),
    paceMinPerWeek: nNum,
    estFinish: nDate,
  })
  .openapi("PlayingRow");

export const CompletedRowModel = z
  .object({
    completionId: z.number().int(),
    gameId: z.number().int(),
    title: z.string(),
    platform: nStr,
    startedOn: nDate,
    completedOn: IsoDate,
    daysToFinish: nInt.openapi({ description: "Days from start to finish, both days counted; null without a start date" }),
    year: z.number().int(),
    playedMin: nMin,
    hltbMainUsed: nMin,
    paceVsHltb: nNum.openapi({ description: "played / HLTB main (1.0 = exactly HLTB)" }),
    paceFlag: z.enum(["slow", "fast"]).nullable(),
    score: nInt,
    ratingLabel: nStr,
    stars: nInt,
    daysAgo: z.number().int(),
    hundredPercent: z.boolean().nullable(),
    recommend: z.enum(RECOMMEND).nullable(),
    achievementsLabel: z.string(),
    playedWith: z.array(z.string()).openapi({ description: "Who you played with, from the run when there is one." }),
  })
  .openapi("CompletedRow");

export const BacklogViewModel = z
  .object({
    today: IsoDate,
    rows: z.array(z.object({ game: ViewGameModel, row: BacklogRowModel })),
  })
  .openapi("BacklogView");

export const PlayingViewModel = z
  .object({
    today: IsoDate,
    rows: z.array(z.object({ game: ViewGameModel, playthrough: PlaythroughModel, row: PlayingRowModel })),
  })
  .openapi("PlayingView");

export const CompletedViewModel = z
  .object({
    today: IsoDate,
    rows: z.array(
      z.object({ game: ViewGameModel, completion: CompletionModel.nullable(), row: CompletedRowModel.nullable() }),
    ),
  })
  .openapi("CompletedView");

// ---------------------------------------------------------------------------------------------------------------
// Dashboard (computeDashboard)

const breakdownRow = z.object({ label: z.string(), games: z.number().int(), minutes: Minutes, share: nNum });
const backlogBreakdownsModel = z.object({
  byLength: z.array(breakdownRow),
  byPriority: z.array(breakdownRow.extend({ priority: priorityKey })),
  byEra: z.array(breakdownRow),
});
const aggregate = z.object({ games: z.number().int(), minutes: Minutes, avgScore: nNum });
const gameMinutesFact = z.object({ gameId: z.number().int(), title: z.string(), minutes: Minutes }).nullable();
const gameYearFact = z.object({ gameId: z.number().int(), title: z.string(), releaseYear: z.number().int() }).nullable();

export const DashboardModel = z
  .object({
    today: IsoDate,
    statsYear: z.number().int(),
    tiles: z.object({
      backlog: z.object({ value: z.number().int(), owned: z.number().int(), wishlist: z.number().int() }),
      nowPlaying: z.object({ value: z.number().int(), hoursLeftMin: Minutes }),
      completedAllTime: z.object({ value: z.number().int(), hundredPercent: z.number().int(), fromBacklog: z.number().int(), completions: z.number().int(), uniqueGames: z.number().int() }),
      doneInStatsYear: z.object({ value: z.number().int(), goal: z.number().int(), pct: nNum }),
      avgScore: z.object({ value: nNum, rated: z.number().int(), nineOrMore: z.number().int() }),
      hoursLogged: z.object({ value: Minutes, avgPerFinishedMin: nNum }),
      backlogMainMin: z.object({ value: Minutes, hltb100Min: Minutes }),
      timeToClearYears: z.object({ value: nNum, hoursPerWeek: z.number() }),
      avgBacklogMainMin: z.object({ value: nNum }),
      ownedBacklog: z.object({ value: z.number().int(), mainMin: Minutes, hltb100Min: Minutes, timeToClearYears: nNum }),
      quickWins: z.object({ value: z.number().int(), underHours: z.number() }),
      daysSinceLastFinish: z.object({ value: nInt, gameId: nInt, title: nStr }),
      onPaceFor: z.object({ value: z.number(), gamesPerMonth: z.number() }),
    }),
    goal: z.object({ done: z.number().int(), goal: z.number().int(), pct: nNum }),
    extraGoals: z.array(z.object({ kind: z.enum(["weekHours", "monthHours", "monthAchievements", "monthGames"]), label: z.string(), done: z.number(), goal: z.number(), pct: z.number(), from: z.string(), minutes: z.number().optional() })).optional(),
    pace: z.object({ minPerWeek: z.number().int(), source: z.enum(["recent", "setting"]), weeks: z.number().int() }).optional().openapi({ description: "Play a week, for the backlog forecast: the last full weeks (up to 8), or the hours-per-week setting when under 2 weeks are logged" }),
    nowPlaying: z.array(PlayingRowModel),
    upNext: z.array(
      z.object({
        gameId: z.number().int(),
        title: z.string(),
        platform: nStr,
        hltbMainMin: nMin,
        bucket: nStr,
        score: z.number(),
        rank: z.number().int(),
        weeksToFinish: nNum,
        place: z.number().int().openapi({ description: "Place in the Next order (1, 2, 3); the list is in this order. score and rank are the older pick score and pick rank." }),
        priority: priorityKey,
        reasons: z.array(z.string()),
        reason: z.string(),
      }),
    ),
    recentCompletions: z.array(
      z.object({
        completionId: z.number().int(),
        gameId: z.number().int(),
        title: z.string(),
        platform: nStr,
        completedOn: IsoDate,
        score: nInt,
        stars: nInt,
        playedMin: nMin,
      }),
    ),
    quickFacts: z.object({
      longestUnplayed: gameMinutesFact,
      shortestUnplayed: gameMinutesFact,
      oldestUnplayed: gameYearFact,
      newestUnplayed: gameYearFact,
      mostRecentPerfect: z
        .object({ completionId: z.number().int(), gameId: z.number().int(), title: z.string(), completedOn: IsoDate })
        .nullable(),
      replaysWaiting: z.number().int(),
      wishlistCount: z.number().int(),
      avgPaceVsHltb: nNum,
      achievements: z.object({ unlocked: z.number().int(), total: z.number().int(), pct: nNum }),
      completionsThisMonth: z.number().int(),
    }),
    completionsByMonth: z.object({
      year: z.number().int(),
      months: z.array(aggregate.extend({ month: z.number().int().min(1).max(12) })),
      total: aggregate,
    }),
    backlogBreakdowns: backlogBreakdownsModel,
    ownedBreakdowns: backlogBreakdownsModel,
    scoreDistribution: z.array(z.object({ score: z.number().int(), count: z.number().int(), share: nNum })),
    completedByPlatform: z.object({
      rows: z.array(z.object({ platform: z.string(), games: z.number().int(), minutes: Minutes, avgScore: nNum })),
      noPlatformCount: z.number().int(),
    }),
  })
  .openapi("Dashboard", { description: "Every dashboard number. Durations are minutes; ratios and shares are 0–1." });
