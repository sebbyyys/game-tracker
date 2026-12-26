import { sql } from "drizzle-orm";
import type { ArtFocus, ArtShape, CriticSource } from "@gt/core";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Postgres schema. Durations are integer minutes; dates are `date` columns read as ISO strings.
 * Enumerations are CHECK constraints (easier to evolve than pg enums).
 */

const isoDate = (name: string) => date(name, { mode: "string" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

const inList = (col: string, values: readonly string[]) =>
  sql.raw(`${col} IN (${values.map((v) => `'${v.replace(/'/g, "''")}'`).join(", ")})`);

export const games = pgTable(
  "games",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    title: text("title").notNull(),
    /** Normalised title for duplicate detection (see core/titleKey). */
    titleKey: text("title_key").notNull(),
    releaseYear: integer("release_year"),
    type: text("type").notNull().default("Game"),
    platform: text("platform"),
    genre: text("genre"),
    /**
     * Every genre the store lists (Steam, else IGDB), a copy for information; `genre` stays the one you can edit.
     * Null = never looked up; empty = looked up, none listed. Written by the details lookup.
     */
    genres: text("genres").array(),
    /** Who made it (Steam, else IGDB) and the series it belongs to (IGDB); kept like `genres`: null = never looked up. */
    developers: text("developers").array(),
    series: text("series").array(),
    /** Critics' score out of 100 and where it came from (Metacritic through Steam, or IGDB). Information only. */
    criticScore: integer("critic_score"),
    criticSource: text("critic_source").$type<CriticSource>(),
    owned: boolean("owned").notNull().default(true),
    playedBefore: boolean("played_before").notNull().default(false),
    priority: text("priority"),
    hltbMainMin: integer("hltb_main_min"),
    hltbExtraMin: integer("hltb_extra_min"),
    hltb100Min: integer("hltb_100_min"),
    addedOn: isoDate("added_on"),
    /** What you paid, in hundredths of `paid_currency` (0 = free or a gift). Both are null when you haven't said. */
    paidMinor: integer("paid_minor"),
    paidCurrency: text("paid_currency"),
    notes: text("notes"),
    backloggdUrl: text("backloggd_url"),
    hltbUrl: text("hltb_url"),
    coverPath: text("cover_path"),
    steamAppId: integer("steam_app_id"),
    /** IGDB game id (set for games added through the wishlist search). */
    igdbId: integer("igdb_id"),
    /**
     * Art lookup state: null = never tried (the enricher picks it up), pending, found, not_found (no Steam match),
     * skipped (marked "not on Steam"), error (see enrich_error).
     */
    artStatus: text("art_status"),
    /** Bumped whenever the cached art files change; the UI appends it to image URLs for cache busting. */
    artVersion: integer("art_version").notNull().default(0),
    /** Which art files are cached for steam_app_id under DATA_DIR/art/steam/<appId>/ (hero, header, logo). */
    artKinds: text("art_kinds").array().notNull().default(sql`'{}'::text[]`),
    /**
     * Your own pictures: file names under DATA_DIR/art/custom/<id>/ for the tall and the wide slot, and where each slot's
     * picture is focused. art_fetched lists the shapes of fetched art kept alongside them (null when there are none of yours).
     */
    customCover: text("custom_cover"),
    customBanner: text("custom_banner"),
    coverFocus: jsonb("cover_focus").$type<ArtFocus>(),
    bannerFocus: jsonb("banner_focus").$type<ArtFocus>(),
    artFetched: text("art_fetched").array().$type<ArtShape[]>(),
    /** Your labels (see core/tags.ts); filtered with a GIN index. */
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    /** Marked "not on Steam": the enricher skips the art and only looks for a Backloggd link. */
    notOnSteam: boolean("not_on_steam").notNull().default(false),
    /** Steam achievements tracking: null = automatic (often while playing or completed, else after play or monthly), true = always, false = never. */
    trackAchievements: boolean("track_achievements"),
    /** Last Steam achievement sync. */
    achievementsSyncedAt: timestamp("achievements_synced_at", { withTimezone: true }),
    /** Exact release date when a source knows it (release_year stays the year). */
    releaseDate: isoDate("release_date"),
    /** Last automatic details lookup (year, genre, lengths, ids); null = never tried. */
    detailsCheckedAt: timestamp("details_checked_at", { withTimezone: true }),
    /** Steam's total play time (playtime_forever) in minutes, with the last-played date and when it was read. */
    steamPlaytimeMin: integer("steam_playtime_min"),
    steamLastPlayedOn: isoDate("steam_last_played_on"),
    /** The exact time of Steam's rtime_last_played (steam_last_played_on is its local day). */
    steamLastPlayedAt: timestamp("steam_last_played_at", { withTimezone: true }),
    steamPlaytimeSyncedAt: timestamp("steam_playtime_synced_at", { withTimezone: true }),
    /** Fields the automatic details lookup must not fill again (you undid or cleared them). */
    detailsSkip: text("details_skip").array().notNull().default(sql`'{}'::text[]`),
    /** Price alert: notify when the lowest price is at or below this (minor units of the price currency); null = no alert. */
    priceTargetMinor: integer("price_target_minor"),
    /** The price last alerted at; null = not alerted since the target was set or the price went back above it. */
    priceAlertedMinor: integer("price_alerted_minor"),
    /** When the launch-day notification was sent; reset when the release date changes. */
    releaseNotifiedAt: timestamp("release_notified_at", { withTimezone: true }),
    /** ProtonDB tier (platinum, gold, silver, bronze, borked, pending); null = no reports or never checked. */
    protondbTier: text("protondb_tier"),
    /** Steam Deck compatibility: verified, playable, unsupported or unknown; null = never checked. */
    deckStatus: text("deck_status"),
    /** Last ProtonDB / Steam Deck lookup; null = never. */
    compatCheckedAt: timestamp("compat_checked_at", { withTimezone: true }),
    /** Your mark for a game that never finishes (online / live service). Left out of backlog totals and time left. */
    ongoing: boolean("ongoing").notNull().default(false),
    /** Why Steam suggests marking it ongoing (e.g. "Free to play, Online PvP"); null = no suggestion or not checked. */
    ongoingHint: text("ongoing_hint"),
    /** You accepted or dismissed the suggestion; the hint is hidden afterwards. */
    ongoingReviewed: boolean("ongoing_reviewed").notNull().default(false),
    /** Steam genre "Early Access" (id 70) is present; null = not checked. */
    earlyAccess: boolean("early_access"),
    /** Steam's release text when there is no exact day ("Q2 2027", "Coming soon"); null otherwise. */
    releaseNote: text("release_note"),
    /** When the Steam store extras (early access, release note, ongoing hint) were last read; null = never. */
    steamExtrasCheckedAt: timestamp("steam_extras_checked_at", { withTimezone: true }),
    enrichedAt: timestamp("enriched_at", { withTimezone: true }),
    enrichError: text("enrich_error"),
    /** Where the game came from when it wasn't added by hand: 'steam_wishlist' (Steam wishlist sync). Null = added by you. */
    source: text("source"),
    status: text("status").notNull().default("backlog"),
    origin: text("origin").notNull().default("backlog"),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("games_title_key_idx").on(t.titleKey),
    index("games_status_idx").on(t.status),
    index("games_igdb_id_idx").on(t.igdbId),
    check("games_type_chk", inList("type", ["Game", "DLC"])),
    check("games_priority_chk", sql`priority IS NULL OR ${inList("priority", ["High", "Medium", "Low"])}`),
    check("games_status_chk", inList("status", ["backlog", "playing", "completed"])),
    check("games_origin_chk", inList("origin", ["backlog", "direct"])),
    check("games_art_status_chk", sql`art_status IS NULL OR ${inList("art_status", ["pending", "found", "not_found", "skipped", "error"])}`),
    check("games_deck_status_chk", sql`deck_status IS NULL OR ${inList("deck_status", ["verified", "playable", "unsupported", "unknown"])}`),
    index("games_art_status_idx").on(t.artStatus),
    index("games_tags_idx").using("gin", t.tags),
    check("games_hltb_chk", sql`coalesce(hltb_main_min,0) >= 0 AND coalesce(hltb_extra_min,0) >= 0 AND coalesce(hltb_100_min,0) >= 0`),
    check("games_critic_score_chk", sql`critic_score IS NULL OR critic_score BETWEEN 0 AND 100`),
    check("games_critic_source_chk", sql`critic_source IS NULL OR ${inList("critic_source", ["metacritic", "igdb"])}`),
    check("games_paid_chk", sql`paid_minor IS NULL OR paid_minor >= 0`),
    check("games_paid_pair_chk", sql`(paid_minor IS NULL) = (paid_currency IS NULL)`),
  ],
);

/** Latest price check for a wishlist game (one row per game). Amounts are minor units (pence). */
export const gamePrices = pgTable("game_prices", {
  gameId: integer("game_id")
    .primaryKey()
    .references(() => games.id, { onDelete: "cascade" }),
  currency: text("currency").notNull().default("GBP"),
  currentMinor: integer("current_minor"),
  regularMinor: integer("regular_minor"),
  /** Historical low. */
  lowestMinor: integer("lowest_minor"),
  cutPct: integer("cut_pct"),
  store: text("store"),
  url: text("url"),
  /** 'steam' | 'itad' */
  source: text("source"),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  /** A price you set by hand; always wins over current_minor. */
  overrideMinor: integer("override_minor"),
  overrideNote: text("override_note"),
  /** Latest per-store prices: [{ store, kind: "retail"|"keyshop", priceMinor, regularMinor, cutPct, url, source }]. */
  stores: jsonb("stores"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Price history: one row per store per check. Amounts are minor units. */
export const pricePoints = pgTable(
  "price_points",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    gameId: integer("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    store: text("store").notNull(),
    kind: text("kind").notNull().default("retail"),
    /** 'itad' | 'ggdeals' | 'steam' */
    source: text("source").notNull(),
    currency: text("currency").notNull(),
    priceMinor: integer("price_minor").notNull(),
    regularMinor: integer("regular_minor"),
    cutPct: integer("cut_pct"),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex("price_points_game_store_at_idx").on(t.gameId, t.store, t.observedAt),
    index("price_points_game_at_idx").on(t.gameId, t.observedAt),
    check("price_points_kind_chk", inList("kind", ["retail", "keyshop"])),
    check("price_points_source_chk", inList("source", ["itad", "ggdeals", "steam"])),
  ],
);

export const playthroughs = pgTable(
  "playthroughs",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    gameId: integer("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    active: boolean("active").notNull().default(true),
    target: text("target").notNull().default("Main"),
    startedOn: isoDate("started_on"),
    onHold: boolean("on_hold").notNull().default(false),
    clockStartMin: integer("clock_start_min").notNull().default(0),
    playedMin: integer("played_min").notNull().default(0),
    currentArea: text("current_area"),
    lastPlayedOn: isoDate("last_played_on"),
    notes: text("notes"),
    hltbMainMin: integer("hltb_main_min"),
    hltbExtraMin: integer("hltb_extra_min"),
    hltb100Min: integer("hltb_100_min"),
    /** Optional run name ("First playthrough", "100%"); null shows as "Run N". */
    name: text("name"),
    /** How a run that was not completed ended: dropped or shelved. Completed runs are in `completions`. */
    result: text("result"),
    endedOn: isoDate("ended_on"),
    review: text("review"),
    /** When the story was finished, and this run's own time at that point. */
    storyOn: isoDate("story_on"),
    storyMin: integer("story_min"),
    /** Who you played this run with: first names, as typed. */
    playedWith: text("played_with").array().notNull().default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("playthroughs_game_idx").on(t.gameId),
    // At most one active playthrough per game.
    uniqueIndex("playthroughs_one_active_idx").on(t.gameId).where(sql`active`),
    check("playthroughs_target_chk", inList("target", ["Main", "Main+Extra", "100%"])),
    check("playthroughs_result_chk", sql`result IS NULL OR result IN ('dropped','shelved')`),
    check("playthroughs_minutes_chk", sql`clock_start_min >= 0 AND played_min >= 0`),
    check("playthroughs_story_chk", sql`story_min IS NULL OR story_min >= 0`),
  ],
);

export const playSessions = pgTable(
  "play_sessions",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    playthroughId: integer("playthrough_id")
      .notNull()
      .references(() => playthroughs.id, { onDelete: "cascade" }),
    playedOn: isoDate("played_on").notNull(),
    minutes: integer("minutes").notNull(),
    note: text("note"),
    /** 'manual' = logged by you (one row per entry); anything else = a sync or tracker (one row per playthrough per day per source). */
    source: text("source").notNull().default("manual"),
    /** Minutes per local hour of `played_on` ({"20": 45}), when the time of day is known. Adds up to `minutes` or less. */
    hours: jsonb("hours").$type<Record<string, number>>(),
    createdAt: createdAt(),
  },
  (t) => [
    index("play_sessions_pt_idx").on(t.playthroughId, t.playedOn),
    check("play_sessions_source_chk", inList("source", ["manual", "steam", "prism", "playnite", "heroic", "lutris", "mcserver", "timer", "generic"])),
    check("play_sessions_hours_chk", sql`hours IS NULL OR jsonb_typeof(hours) = 'object'`),
    uniqueIndex("play_sessions_steam_day_idx").on(t.playthroughId, t.playedOn).where(sql`source = 'steam'`),
    uniqueIndex("play_sessions_src_day_idx").on(t.playthroughId, t.playedOn, t.source).where(sql`source <> 'manual' and source <> 'steam'`),
  ],
);

/** Dated entries on a run: your journal notes, and the history of its "Area" box (`area`, written by the server). */
export const runNotes = pgTable(
  "run_notes",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    playthroughId: integer("playthrough_id")
      .notNull()
      .references(() => playthroughs.id, { onDelete: "cascade" }),
    notedOn: isoDate("noted_on").notNull(),
    kind: text("kind").notNull().default("note"),
    text: text("text").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("run_notes_pt_idx").on(t.playthroughId, t.notedOn),
    check("run_notes_kind_chk", inList("kind", ["note", "area"])),
    check("run_notes_text_chk", sql`text <> ''`),
  ],
);

/** Lists you make yourself: a name, an optional note, and whether the entries are numbered. */
export const lists = pgTable(
  "lists",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    name: text("name").notNull(),
    note: text("note"),
    numbered: boolean("numbered").notNull().default(false),
    position: integer("position").notNull(),
    /** How the list opens: covers or details; null is the plain list. */
    view: text("view"),
    /** The game whose art is the cover. It counts only while that game is on the list. */
    coverGameId: integer("cover_game_id"),
    /** Your own cover picture, a file name in DATA_DIR/art/lists/<list id>/. With both empty the cover is the four-game mosaic. */
    coverPath: text("cover_path"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [check("lists_name_chk", sql`length(name) BETWEEN 1 AND 120`)],
);

/** One game on one list. A deleted game keeps its entry (hidden), so undoing the delete brings it back. */
export const listItems = pgTable(
  "list_items",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    listId: integer("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    gameId: integer("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    note: text("note"),
  },
  (t) => [uniqueIndex("list_items_list_game_idx").on(t.listId, t.gameId), index("list_items_game_idx").on(t.gameId)],
);

/** Third-party play time: a launcher, library manager, server or the in-app timer that reports play time. */
export const timeSources = pgTable(
  "time_sources",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    config: jsonb("config").notNull().default(sql`'{}'::jsonb`),
    lastReportAt: timestamp("last_report_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [check("time_sources_kind_chk", inList("kind", ["prism", "playnite", "heroic", "lutris", "mcserver", "generic", "timer"])), uniqueIndex("time_sources_name_idx").on(sql`lower(${t.name})`)],
);

/** One thing a source reports on (an instance, a game id, a player), optionally linked to a game. */
export const timeLinks = pgTable(
  "time_links",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    sourceId: integer("source_id")
      .notNull()
      .references(() => timeSources.id, { onDelete: "cascade" }),
    externalKey: text("external_key").notNull(),
    displayName: text("display_name").notNull(),
    gameId: integer("game_id").references(() => games.id, { onDelete: "set null" }),
    /** The key was dismissed: its reports are dropped. */
    ignored: boolean("ignored").notNull().default(false),
    lastTotalMin: integer("last_total_min"),
    openSessionAt: timestamp("open_session_at", { withTimezone: true }),
    /** Time reported while unlinked: [{ date, minutes }], at most 50 entries; applied when the key is linked. */
    pending: jsonb("pending").notNull().default(sql`'[]'::jsonb`),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    /** When the key was linked to its game (null for links made before this was kept; createdAt stands in). */
    linkedAt: timestamp("linked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("time_links_key_idx").on(t.sourceId, t.externalKey), index("time_links_game_idx").on(t.gameId)],
);

/**
 * Which one source adds play time to a game, when you picked: Steam (`steam`), one time source (`sourceId`), or neither
 * of the two for Automatic. No row means Automatic too. Removing the picked source removes the row.
 */
export const timeChoices = pgTable(
  "time_choices",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    gameId: integer("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    steam: boolean("steam").notNull().default(false),
    sourceId: integer("source_id").references(() => timeSources.id, { onDelete: "cascade" }),
    /** When a pick last changed which source counts: the newly counting one only adds time from then on. */
    since: timestamp("since", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("time_choices_game_idx").on(t.gameId), check("time_choices_one_chk", sql`not (${t.steam} and ${t.sourceId} is not null)`)],
);

export const completions = pgTable(
  "completions",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    gameId: integer("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    playthroughId: integer("playthrough_id").references(() => playthroughs.id, { onDelete: "set null" }),
    startedOn: isoDate("started_on"),
    completedOn: isoDate("completed_on").notNull(),
    playedMin: integer("played_min"),
    score: integer("score"),
    hundredPercent: boolean("hundred_percent"),
    recommend: text("recommend"),
    notes: text("notes"),
    hltbMainMin: integer("hltb_main_min"),
    storyOn: isoDate("story_on"),
    storyMin: integer("story_min"),
    /** Used only while the completion has no playthrough (sheet imports, hand-added); a playthrough keeps its own. */
    playedWith: text("played_with").array().notNull().default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("completions_game_idx").on(t.gameId),
    index("completions_date_idx").on(t.completedOn),
    check("completions_score_chk", sql`score IS NULL OR score BETWEEN 1 AND 10`),
    check("completions_recommend_chk", sql`recommend IS NULL OR ${inList("recommend", ["Yes", "No", "Maybe"])}`),
    check("completions_story_chk", sql`story_min IS NULL OR story_min >= 0`),
  ],
);

export const achievements = pgTable(
  "achievements",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    gameId: integer("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    type: text("type").notNull().default("Base"),
    status: text("status").notNull().default("Locked"),
    unlockedOn: isoDate("unlocked_on"),
    rarityPct: real("rarity_pct"),
    notes: text("notes"),
    /** Steam's achievement API name; matches Steam achievements reliably. */
    steamApiName: text("steam_api_name"),
    /** Steam CDN icon URLs (unlocked colour, locked gray); never loaded by the browser, served via /api/achievements/{id}/icon. */
    iconUrl: text("icon_url"),
    iconGrayUrl: text("icon_gray_url"),
    /** Steam hides this achievement's description until it is unlocked. */
    hidden: boolean("hidden").notNull().default(false),
    /** An achievement the user is going for; kept when it unlocks (it then reads as done). */
    target: boolean("target").notNull().default(false),
    targetedAt: timestamp("targeted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("achievements_game_idx").on(t.gameId),
    index("achievements_game_steam_idx").on(t.gameId, t.steamApiName),
    check("achievements_type_chk", inList("type", ["Base", "DLC"])),
    check("achievements_status_chk", inList("status", ["Unlocked", "Locked"])),
    check("achievements_rarity_chk", sql`rarity_pct IS NULL OR rarity_pct BETWEEN 0 AND 100`),
  ],
);

export const lookupItems = pgTable(
  "lookup_items",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    name: text("name").notNull(),
    status: text("status").notNull().default("Pending"),
    hltbMainMin: integer("hltb_main_min"),
    hltbExtraMin: integer("hltb_extra_min"),
    hltb100Min: integer("hltb_100_min"),
    matchedAs: text("matched_as"),
    matchPct: real("match_pct"),
    /** HowLongToBeat page for the match (Hermes fills it); copied to the game on promote. */
    hltbUrl: text("hltb_url"),
    notes: text("notes"),
    gameId: integer("game_id").references(() => games.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("lookup_status_idx").on(t.status),
    check("lookup_status_chk", inList("status", ["Pending", "Filled", "Not Found", "Added", "Duplicate"])),
  ],
);

/**
 * Things the tracker offers after reading Steam ("start playing this?", "mark it complete?"). Transient: not in backups.
 * At most one open (unresolved) suggestion per game and kind.
 */
export const suggestions = pgTable(
  "suggestions",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    gameId: integer("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    /** Plain sentence shown to the user. */
    reason: text("reason").notNull(),
    /** Kind-specific numbers: { playedMin?, steamPlaytimeMin?, achievement? }. */
    payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolution: text("resolution"),
  },
  (t) => [
    check("suggestions_kind_chk", inList("kind", ["start_playing", "mark_complete"])),
    check("suggestions_resolution_chk", sql`resolution IS NULL OR ${inList("resolution", ["accepted", "dismissed"])}`),
    uniqueIndex("suggestions_open_uq").on(t.gameId, t.kind).where(sql`resolved_at IS NULL`),
    index("suggestions_game_idx").on(t.gameId),
  ],
);

/**
 * What Steam wishlist sync has seen: 'pending' = suggested, waiting for you (ask mode); 'ignored' = you said no, never
 * suggested or added again; 'added' = became a game (stays after the game is deleted or the add undone, so it never returns).
 * Included in JSON backups (steamWishlistItems).
 */
export const steamWishlistItems = pgTable(
  "steam_wishlist_items",
  {
    appId: integer("app_id").primaryKey(),
    title: text("title").notNull(),
    type: text("type").notNull().default("Game"),
    /** When Steam says it was added to the wishlist. */
    addedOn: isoDate("added_on"),
    state: text("state").notNull().default("pending"),
    createdAt: createdAt(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    check("steam_wishlist_items_state_chk", inList("state", ["pending", "ignored", "added"])),
    check("steam_wishlist_items_type_chk", inList("type", ["Game", "DLC"])),
    index("steam_wishlist_items_state_idx").on(t.state),
  ],
);

/** The in-app notification inbox (price drops, launch days, tests). Not part of backups; the newest 200 are kept. */
export const notifications = pgTable(
  "notifications",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    kind: text("kind").notNull(),
    gameId: integer("game_id").references(() => games.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** An in-app path like /wishlist or an external store link. */
    url: text("url"),
    createdAt: createdAt(),
    readAt: timestamp("read_at", { withTimezone: true }),
    /** Where it was also sent: 'ntfy', 'discord'. */
    channels: text("channels").array().notNull().default(sql`'{}'::text[]`),
  },
  (t) => [
    check("notifications_kind_chk", inList("kind", ["price_drop", "release", "test", "backup", "stale", "digest"])),
    index("notifications_read_created_idx").on(t.readAt, t.createdAt),
  ],
);

/** Results of the restore test run on backup files (nightly and on request). Not part of backups; the newest 30 are kept. */
export const backupChecks = pgTable(
  "backup_checks",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    file: text("file").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
    ok: boolean("ok").notNull(),
    /** passed, failed, or skipped (the database was busy). */
    status: text("status").notNull().default("passed"),
    detail: text("detail").notNull().default(""),
  },
  (t) => [check("backup_checks_status_chk", inList("status", ["passed", "failed", "skipped"])), index("backup_checks_at_idx").on(t.checkedAt)],
);

/** Single-row settings document (id is always 1). Validated by core/settingsSchema. */
export const settings = pgTable("settings", {
  id: integer("id").primaryKey().default(1),
  data: jsonb("data").notNull(),
  updatedAt: updatedAt(),
});

/**
 * Sign-in accounts. One today; built so more can be added later (new ones start as admins only).
 * `username_key` is the lower-cased username and is what's unique, so "Sam" and "sam" are the same account.
 * `password_hash` uses the scrypt format of auth/password.ts; it is null only for an account made before a password was set (AUTH_MODE=none).
 */
export const users = pgTable(
  "users",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    username: text("username").notNull(),
    usernameKey: text("username_key").notNull(),
    displayName: text("display_name").notNull(),
    passwordHash: text("password_hash"),
    /** File name under DATA_DIR/profile, or null for no avatar. */
    avatarPath: text("avatar_path"),
    isAdmin: boolean("is_admin").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    /** Two-step sign-in. Base32 secret (pending until totp_enabled_at is set); never in backups or API responses. */
    totpSecret: text("totp_secret"),
    totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
    /** Single-use recovery code hashes (`salt$sha256`), never the codes themselves. */
    recoveryCodes: jsonb("recovery_codes").$type<string[]>(),
    /** The last accepted 30-second step, so a code can't be used twice. */
    lastTotpStep: integer("last_totp_step"),
    /** SSO link: the provider (issuer URL), the provider's stable user id (sub) and the email it had at link time. */
    oidcIssuer: text("oidc_issuer"),
    oidcSubject: text("oidc_subject"),
    oidcEmail: text("oidc_email"),
    /** The secret in the calendar feed's address, or null for no link. A secret like totp_secret: never in backups, exports, API responses or logs. */
    calendarKey: text("calendar_key"),
  },
  (t) => [uniqueIndex("users_username_key_idx").on(t.usernameKey), uniqueIndex("users_oidc_subject_idx").on(t.oidcSubject), uniqueIndex("users_calendar_key_idx").on(t.calendarKey)],
);

/**
 * A platform's own icon, uploaded in Settings. Rows exist only for platforms with an uploaded icon (made on demand).
 * `name_key` is the canonical key from core/platforms (so "PS5" and "PlayStation 5" share a row); `icon_path` is the file under DATA_DIR/platforms.
 */
export const platforms = pgTable(
  "platforms",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    iconPath: text("icon_path"),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("platforms_name_key_idx").on(t.nameKey)],
);

/** Change log: powers undo toasts and the activity log. */
export const activity = pgTable(
  "activity",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    /** Inverse operations needed to undo this change (see server/activity.ts). */
    undo: jsonb("undo"),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    source: text("source").notNull().default("ui"),
    /** Who did it: null for the API token, Steam sync, imports and other background work. */
    userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [index("activity_at_idx").on(t.at)],
);

export const authSessions = pgTable("auth_sessions", {
  id: text("id").primaryKey(),
  createdAt: createdAt(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  userAgent: text("user_agent"),
  /** Whose session this is. Sessions from before accounts existed have none and no longer sign in. */
  userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
});

/**
 * Read-only API tokens (auth/tokens.ts). Like a session, only the SHA-256 of the token is kept; `hint` is its last four
 * characters, to tell tokens apart. Not in backups or exports, and a restore or Start fresh leaves them, as it does accounts.
 */
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    hint: text("hint").notNull(),
    createdAt: createdAt(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("api_tokens_token_hash_idx").on(t.tokenHash)],
);

/** Key/value app metadata, e.g. `examples_seeded`. */
export const meta = pgTable("meta", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
});
