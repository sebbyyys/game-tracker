/**
 * Full JSON backup and restore. Ids are preserved; column names are drizzle's camelCase property names;
 * timestamps are ISO strings, dates are yyyy-mm-dd.
 */
import { asc, eq, isNull } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import {
  ACHIEVEMENT_STATUSES,
  ACHIEVEMENT_TYPES,
  CRITIC_SOURCES,
  GAME_TYPES,
  LOOKUP_STATUSES,
  ORIGINS,
  PRIORITIES,
  RECOMMEND,
  STATUSES,
  TARGETS,
  LIST_VIEWS,
  titleKey,
  type Settings,
  PLAY_SOURCES,
  type PlaySource,
  RUN_NOTE_KINDS,
  RUN_RESULTS,
  addHours,
  fitHours,
  type HourMinutes,
} from "@gt/core";
import { fromJsonRow, record, resetIdSequences, toJsonRow, type ActivitySource, type JsonRow, type Mutation } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { CUSTOM_NAME, LIST_COVER_NAME } from "../enrich/custom-art.ts";
import { ArtFocusModel } from "../http/schemas.ts";
import { ValidationError, describeZodIssue } from "../services/errors.ts";
import { coerceSettings, getSettings } from "../services/settings.ts";
import { forgetPlayTimes } from "../steam/play-times.ts";
import { forgetUntracked } from "../steam/untracked.ts";

export const BACKUP_FORMAT = "game-tracker-backup";
export const BACKUP_VERSION = 1;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  settings: Settings;
  games: JsonRow[];
  playthroughs: JsonRow[];
  playSessions: JsonRow[];
  completions: JsonRow[];
  achievements: JsonRow[];
  lookupItems: JsonRow[];
  /** Wishlist prices (added in v1.1; older backups don't have them). */
  gamePrices: JsonRow[];
  /** Price history (added in v1.2; older backups don't have it). */
  pricePoints: JsonRow[];
  /** Steam wishlist sync state (added in v1.3; older backups don't have it). */
  steamWishlistItems: JsonRow[];
  /** Accounts, for reference only (added in v1.4): username, display name and admin flag. Never password hashes, avatars or sessions. */
  users: JsonRow[];
  /** Platforms with an uploaded icon, for reference (added in v1.5): name, key and whether a file existed. The icon files are not in the backup (like avatars), and a restore never touches them. */
  platforms: JsonRow[];
  /** Time sources and their keys (added in v1.6): names, links to games, kept and open time. No tokens or secrets are stored. Older backups don't have them, and restoring one leaves your sources alone. */
  timeSources: JsonRow[];
  timeLinks: JsonRow[];
  timeChoices: JsonRow[];
  /** Run notes and Area history (added in v1.7; older backups don't have them and restore with none). */
  runNotes: JsonRow[];
  /** Your own lists and their entries (added in v1.8; older backups don't have them and restore with none). */
  lists: JsonRow[];
  listItems: JsonRow[];
}

export interface RestoreCounts {
  games: number;
  playthroughs: number;
  playSessions: number;
  completions: number;
  achievements: number;
  lookupItems: number;
  gamePrices: number;
  pricePoints: number;
  runNotes: number;
  lists: number;
  listItems: number;
}

/** The row-list sections of a backup file, for counting rows (tables a restore fills). */
export const COUNTED_SECTIONS = ["games", "playthroughs", "playSessions", "completions", "achievements", "lookupItems", "gamePrices", "pricePoints", "steamWishlistItems", "timeSources", "timeLinks", "timeChoices", "runNotes", "lists", "listItems"] as const;
export type SectionCounts = Record<(typeof COUNTED_SECTIONS)[number], number>;

/** Rows per section of a backup (an export or a raw parsed file; a missing section counts 0). */
export function sectionCounts(b: unknown): SectionCounts {
  const o = (b ?? {}) as Record<string, unknown>;
  return Object.fromEntries(COUNTED_SECTIONS.map((k) => [k, Array.isArray(o[k]) ? (o[k] as unknown[]).length : 0])) as SectionCounts;
}

const { games, playthroughs, playSessions, completions, achievements, lookupItems, gamePrices, pricePoints, steamWishlistItems, runNotes, lists, listItems } = schema;

// ---------------------------------------------------------------------------------------------------------------
// Export

/** Snapshot of all live data. Soft-deleted games (and their children) are left out. */
export async function exportBackup(db: Db | Tx): Promise<BackupFile> {
  const live = isNull(games.deletedAt);
  const gameRows = await db.select().from(games).where(live).orderBy(asc(games.id));
  const ptRows = await db
    .select({ r: playthroughs })
    .from(playthroughs)
    .innerJoin(games, eq(games.id, playthroughs.gameId))
    .where(live)
    .orderBy(asc(playthroughs.id));
  const sessionRows = await db
    .select({ r: playSessions })
    .from(playSessions)
    .innerJoin(playthroughs, eq(playthroughs.id, playSessions.playthroughId))
    .innerJoin(games, eq(games.id, playthroughs.gameId))
    .where(live)
    .orderBy(asc(playSessions.id));
  const noteRows = await db
    .select({ r: runNotes })
    .from(runNotes)
    .innerJoin(playthroughs, eq(playthroughs.id, runNotes.playthroughId))
    .innerJoin(games, eq(games.id, playthroughs.gameId))
    .where(live)
    .orderBy(asc(runNotes.id));
  const compRows = await db
    .select({ r: completions })
    .from(completions)
    .innerJoin(games, eq(games.id, completions.gameId))
    .where(live)
    .orderBy(asc(completions.id));
  const achRows = await db
    .select({ r: achievements })
    .from(achievements)
    .innerJoin(games, eq(games.id, achievements.gameId))
    .where(live)
    .orderBy(asc(achievements.id));
  const lookupRows = await db.select().from(lookupItems).orderBy(asc(lookupItems.id));
  const priceRows = await db
    .select({ r: gamePrices })
    .from(gamePrices)
    .innerJoin(games, eq(games.id, gamePrices.gameId))
    .where(live)
    .orderBy(asc(gamePrices.gameId));
  const pointRows = await db
    .select({ r: pricePoints })
    .from(pricePoints)
    .innerJoin(games, eq(games.id, pricePoints.gameId))
    .where(live)
    .orderBy(asc(pricePoints.id));
  const wishItemRows = await db.select().from(steamWishlistItems).orderBy(asc(steamWishlistItems.appId));
  const itemRows = await db
    .select({ r: listItems })
    .from(listItems)
    .innerJoin(games, eq(games.id, listItems.gameId))
    .where(live)
    .orderBy(asc(listItems.id));
  const liveIds = new Set(gameRows.map((g) => g.id));
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    settings: await getSettings(db),
    games: gameRows.map(toJsonRow),
    playthroughs: ptRows.map((x) => toJsonRow(x.r)),
    playSessions: sessionRows.map((x) => toJsonRow(x.r)),
    runNotes: noteRows.map((x) => toJsonRow(x.r)),
    completions: compRows.map((x) => toJsonRow(x.r)),
    achievements: achRows.map((x) => toJsonRow(x.r)),
    gamePrices: priceRows.map((x) => toJsonRow(x.r)),
    pricePoints: pointRows.map((x) => toJsonRow(x.r)),
    steamWishlistItems: wishItemRows.map(toJsonRow),
    lists: (await db.select().from(lists).orderBy(asc(lists.id))).map((r) => toJsonRow({ ...r, coverGameId: r.coverGameId != null && liveIds.has(r.coverGameId) ? r.coverGameId : null })),
    listItems: itemRows.map((x) => toJsonRow(x.r)),
    users: (await db.select().from(schema.users).orderBy(asc(schema.users.id))).map((u) => ({ username: u.username, displayName: u.displayName, isAdmin: u.isAdmin })),
    platforms: (await db.select().from(schema.platforms).orderBy(asc(schema.platforms.id))).map((p) => ({ name: p.name, key: p.nameKey, hasIcon: p.iconPath != null })),
    timeSources: (await db.select().from(schema.timeSources).orderBy(asc(schema.timeSources.id))).map(toJsonRow),
    timeLinks: (await db.select().from(schema.timeLinks).orderBy(asc(schema.timeLinks.id))).map((r) => toJsonRow({ ...r, gameId: r.gameId != null && liveIds.has(r.gameId) ? r.gameId : null })),
    timeChoices: (await db.select().from(schema.timeChoices).orderBy(asc(schema.timeChoices.id))).filter((r) => liveIds.has(r.gameId)).map(toJsonRow),
    // A lookup item may point at a soft-deleted game, which isn't exported.
    lookupItems: lookupRows.map((r) => toJsonRow({ ...r, gameId: r.gameId != null && liveIds.has(r.gameId) ? r.gameId : null })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Validation

const id = z.number().int().positive();
const ts = z.iso.datetime({ offset: true });
const optTs = ts.optional();
const isoDate = z.iso.date();
const text = z.string().nullable();
const mins = z.number().int().min(0).nullable();
const stamps = { createdAt: optTs, updatedAt: optTs };

const gameRow = z.object({
  id,
  title: z.string().trim().min(1),
  releaseYear: z.number().int().nullable(),
  type: z.enum(GAME_TYPES),
  platform: text,
  genre: text,
  genres: z.array(z.string().max(64)).max(20).nullable().optional(), // absent in backups made before every genre was kept
  // Absent in backups made before related games and critic scores.
  developers: z.array(z.string().max(100)).max(10).nullable().optional(),
  series: z.array(z.string().max(100)).max(10).nullable().optional(),
  criticScore: z.number().int().min(0).max(100).nullable().optional(),
  criticSource: z.enum(CRITIC_SOURCES).nullable().optional(),
  owned: z.boolean(),
  playedBefore: z.boolean(),
  priority: z.enum(PRIORITIES).nullable(),
  hltbMainMin: mins,
  hltbExtraMin: mins,
  hltb100Min: mins,
  addedOn: isoDate.nullable(),
  // Absent in backups made before the price paid was kept.
  paidMinor: z.number().int().min(0).nullable().optional(),
  paidCurrency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  notes: text,
  backloggdUrl: text,
  hltbUrl: text,
  coverPath: text.optional(),
  steamAppId: z.number().int().nullable().optional(),
  igdbId: z.number().int().nullable().optional(),
  // Art status, kinds and version are not restored: art is a cache, so restored games are looked up again
  // (from DATA_DIR/art when the files are still there).
  notOnSteam: z.boolean().optional(),
  trackAchievements: z.boolean().nullable().optional(),
  achievementsSyncedAt: ts.nullable().optional(),
  detailsSkip: z.array(z.string().max(40)).max(20).optional(),
  releaseDate: isoDate.nullable().optional(),
  detailsCheckedAt: ts.nullable().optional(),
  steamPlaytimeMin: z.number().int().nullable().optional(),
  steamLastPlayedOn: isoDate.nullable().optional(),
  steamLastPlayedAt: ts.nullable().optional(),
  steamPlaytimeSyncedAt: ts.nullable().optional(),
  priceTargetMinor: z.number().int().nullable().optional(),
  protondbTier: z.string().max(20).nullable().optional(),
  deckStatus: z.enum(["verified", "playable", "unsupported", "unknown"]).nullable().optional(),
  compatCheckedAt: ts.nullable().optional(),
  // Absent in backups made before ongoing games and release notes existed.
  ongoing: z.boolean().optional(),
  ongoingHint: z.string().max(200).nullable().optional(),
  ongoingReviewed: z.boolean().optional(),
  earlyAccess: z.boolean().nullable().optional(),
  releaseNote: z.string().max(200).nullable().optional(),
  // Your own pictures: only their names and framing are restored, the files stay in the data folder (as covers always
  // have). Absent in backups made before there were two. Names are checked: they are later used to open files.
  // artFetched is not restored: like the art kinds it describes the cache and is worked out again.
  customCover: z.string().regex(CUSTOM_NAME).nullable().optional(),
  customBanner: z.string().regex(CUSTOM_NAME).nullable().optional(),
  coverFocus: ArtFocusModel.nullable().optional(),
  bannerFocus: ArtFocusModel.nullable().optional(),
  steamExtrasCheckedAt: ts.nullable().optional(),
  priceAlertedMinor: z.number().int().nullable().optional(),
  releaseNotifiedAt: ts.nullable().optional(),
  tags: z.array(z.string().max(64)).max(50).optional(),
  source: z.string().max(40).nullable().optional(), // absent in backups made before wishlist sync
  status: z.enum(STATUSES),
  origin: z.enum(ORIGINS),
  statusChangedAt: optTs,
  ...stamps,
});

/** Who you played with; absent in backups made before names were kept. */
const names = z.array(z.string().max(64)).max(50).optional();

const playthroughRow = z.object({
  id,
  gameId: id,
  active: z.boolean(),
  target: z.enum(TARGETS),
  startedOn: isoDate.nullable(),
  onHold: z.boolean().optional(), // absent in backups made before on-hold existed
  clockStartMin: z.number().int().min(0),
  playedMin: z.number().int().min(0),
  currentArea: text,
  lastPlayedOn: isoDate.nullable(),
  notes: text,
  hltbMainMin: mins,
  hltbExtraMin: mins,
  hltb100Min: mins,
  // Absent in backups made before runs had a name, an ending and a review.
  name: text.optional(),
  result: z.enum(RUN_RESULTS).nullable().optional(),
  endedOn: isoDate.nullable().optional(),
  review: text.optional(),
  storyOn: isoDate.nullable().optional(),
  storyMin: mins.optional(),
  playedWith: names,
  ...stamps,
});

const sessionRow = z.object({
  id,
  playthroughId: id,
  playedOn: isoDate,
  minutes: z.number().int(),
  note: text,
  /** Missing in backups from before Steam days: inferred from the note when restoring. */
  source: z.enum(PLAY_SOURCES).optional(),
  /** Time of day; checked against the minutes when restoring (normalizeSessions), and dropped if it doesn't fit. */
  hours: z.unknown().optional(),
  createdAt: optTs,
});

const runNoteRow = z.object({
  id,
  playthroughId: id,
  notedOn: isoDate,
  kind: z.enum(RUN_NOTE_KINDS),
  text: z.string().min(1),
  ...stamps,
});

const listRow = z.object({
  id,
  name: z.string().trim().min(1).max(120),
  note: text,
  numbered: z.boolean(),
  position: z.number().int(),
  view: z.enum(LIST_VIEWS).nullable().optional(), // absent, like the two below, in backups made before lists had views and covers
  coverGameId: id.nullable().optional(),
  coverPath: z.string().regex(LIST_COVER_NAME).nullable().optional(),
  ...stamps,
});
const listItemRow = z.object({ id, listId: id, gameId: id, position: z.number().int(), note: text });

const completionRow = z.object({
  id,
  gameId: id,
  playthroughId: id.nullable(),
  startedOn: isoDate.nullable().optional(), // absent in backups made before start dates on completions
  completedOn: isoDate,
  playedMin: mins,
  score: z.number().int().min(1).max(10).nullable(),
  hundredPercent: z.boolean().nullable(),
  recommend: z.enum(RECOMMEND).nullable(),
  notes: text,
  hltbMainMin: mins,
  storyOn: isoDate.nullable().optional(),
  storyMin: mins.optional(),
  playedWith: names,
  ...stamps,
});

const achievementRow = z.object({
  id,
  gameId: id,
  name: z.string().trim().min(1),
  description: text,
  type: z.enum(ACHIEVEMENT_TYPES),
  status: z.enum(ACHIEVEMENT_STATUSES),
  unlockedOn: isoDate.nullable(),
  rarityPct: z.number().min(0).max(100).nullable(),
  notes: text,
  steamApiName: text.optional(),
  iconUrl: text.optional(),
  iconGrayUrl: text.optional(),
  hidden: z.boolean().optional(),
  target: z.boolean().optional(),
  targetedAt: ts.nullable().optional(),
  ...stamps,
});

const lookupRow = z.object({
  id,
  name: z.string().trim().min(1),
  status: z.enum(LOOKUP_STATUSES),
  hltbMainMin: mins,
  hltbExtraMin: mins,
  hltb100Min: mins,
  matchedAs: text,
  matchPct: z.number().min(0).max(100).nullable(),
  hltbUrl: text.optional(),
  notes: text,
  gameId: id.nullable(),
  ...stamps,
});

const priceRow = z.object({
  gameId: id,
  currency: z.string().min(1).optional(),
  currentMinor: z.number().int().min(0).nullable().optional(),
  regularMinor: z.number().int().min(0).nullable().optional(),
  lowestMinor: z.number().int().min(0).nullable().optional(),
  cutPct: z.number().int().nullable().optional(),
  store: text.optional(),
  url: text.optional(),
  source: z.enum(["steam", "itad", "ggdeals"]).nullable().optional(),
  stores: z.array(z.record(z.string(), z.unknown())).nullable().optional(),
  checkedAt: ts.nullable().optional(),
  overrideMinor: z.number().int().min(0).nullable().optional(),
  overrideNote: text.optional(),
  updatedAt: optTs,
});

const pointRow = z.object({
  id,
  gameId: id,
  store: z.string().min(1),
  kind: z.enum(["retail", "keyshop"]),
  source: z.enum(["itad", "ggdeals", "steam"]),
  currency: z.string().min(1),
  priceMinor: z.number().int().min(0),
  regularMinor: z.number().int().min(0).nullable().optional(),
  cutPct: z.number().int().nullable().optional(),
  observedAt: ts,
});

const wishItemRow = z.object({
  appId: z.number().int().positive(),
  title: z.string().trim().min(1),
  type: z.enum(["Game", "DLC"]),
  addedOn: isoDate.nullable().optional(),
  state: z.enum(["pending", "ignored", "added"]),
  createdAt: optTs,
  resolvedAt: ts.nullable().optional(),
});

const timeSourceRow = z.object({
  id,
  kind: z.enum(["prism", "playnite", "heroic", "lutris", "mcserver", "generic", "timer"]),
  name: z.string().trim().min(1),
  enabled: z.boolean(),
  config: z.record(z.string(), z.unknown()).default({}),
  lastReportAt: ts.nullable().optional(),
  createdAt: optTs,
});
const timeLinkRow = z.object({
  id,
  sourceId: id,
  externalKey: z.string().min(1),
  displayName: z.string(),
  gameId: id.nullable(),
  ignored: z.boolean().default(false),
  lastTotalMin: z.number().int().nullable().optional(),
  openSessionAt: ts.nullable().optional(),
  pending: z
    .array(
      z.object({ date: isoDate, minutes: z.number().int().min(1), hours: z.unknown().optional() }).transform(({ hours, ...part }) => {
        const fits = fitHours(hours, part.minutes);
        return fits ? { ...part, hours: fits } : part;
      }),
    )
    .max(50)
    .default([]),
  lastSeenAt: ts.nullable().optional(),
  linkedAt: ts.nullable().optional(),
  createdAt: optTs,
});
const timeChoiceRow = z.object({
  id,
  gameId: id,
  steam: z.boolean().default(false),
  sourceId: id.nullable(),
  since: ts.nullable().optional(),
  createdAt: optTs,
});

// Accounts are listed in a backup for reference. Restoring never creates, changes or removes an account or password.
const userRow = z.object({ username: z.string(), displayName: z.string(), isAdmin: z.boolean() });

// Platform icons are listed for reference. The picture files stay on the server's disk; a restore never changes them.
const platformRow = z.object({ name: z.string(), key: z.string(), hasIcon: z.boolean() });

export const backupSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.literal(BACKUP_VERSION),
  exportedAt: ts,
  settings: z.unknown(),
  games: z.array(gameRow),
  playthroughs: z.array(playthroughRow),
  playSessions: z.array(sessionRow),
  completions: z.array(completionRow),
  achievements: z.array(achievementRow),
  lookupItems: z.array(lookupRow),
  gamePrices: z.array(priceRow).default([]),
  pricePoints: z.array(pointRow).default([]),
  steamWishlistItems: z.array(wishItemRow).default([]),
  users: z.array(userRow).default([]),
  platforms: z.array(platformRow).default([]),
  timeSources: z.array(timeSourceRow).default([]),
  timeLinks: z.array(timeLinkRow).default([]),
  timeChoices: z.array(timeChoiceRow).default([]),
  runNotes: z.array(runNoteRow).default([]),
  lists: z.array(listRow).default([]),
  listItems: z.array(listItemRow).default([]),
});
export type ParsedBackup = z.output<typeof backupSchema>;

const SECTION_LABELS: Record<string, string> = {
  exportedAt: "The export date",
  games: "Games",
  playthroughs: "Playthroughs",
  playSessions: "Play sessions",
  completions: "Completions",
  achievements: "Achievements",
  lookupItems: "Lookup items",
  gamePrices: "Prices",
  pricePoints: "Price history",
  steamWishlistItems: "Steam wishlist items",
  timeChoices: "Time source picks",
  runNotes: "Run notes",
  lists: "Lists",
  listItems: "List entries",
};

/** Validate an uploaded backup; throws ValidationError with a plain message. */
export function parseBackup(json: unknown): ParsedBackup {
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    throw new ValidationError("This file isn't a Game Tracker backup.");
  }
  const head = json as Record<string, unknown>;
  if (head.format !== BACKUP_FORMAT) throw new ValidationError("This file isn't a Game Tracker backup.");
  if (head.version !== BACKUP_VERSION) {
    throw new ValidationError(
      typeof head.version === "number" && head.version > BACKUP_VERSION
        ? "This backup was made by a newer version of Game Tracker. Update the app, then try again."
        : "This backup's version isn't supported.",
    );
  }
  const r = backupSchema.safeParse(json);
  if (!r.success) {
    throw new ValidationError(`The backup file is damaged: ${describeZodIssue(r.error.issues as never, SECTION_LABELS)}`);
  }
  checkReferences(r.data);
  return { ...r.data, playSessions: normalizeSessions(r.data.playSessions) };
}

/**
 * Steam rows are one per playthrough per day. Older backups have no `source` (the Steam sync wrote note "From Steam") and
 * may hold several Steam rows for one day: those are added into the lowest id so the unique index holds. Totals stay.
 */
function normalizeSessions(rows: ParsedBackup["playSessions"]): (ParsedBackup["playSessions"][number] & { source: PlaySource; hours: HourMinutes | null })[] {
  const out: (ParsedBackup["playSessions"][number] & { source: PlaySource; hours: HourMinutes | null })[] = [];
  const steamByDay = new Map<string, (typeof out)[number]>();
  for (const raw of [...rows].sort((a, b) => a.id - b.id)) {
    const r = { ...raw, hours: fitHours(raw.hours, raw.minutes) };
    const source = r.source ?? (r.note === "From Steam" ? "steam" : "manual");
    if (source !== "manual") {
      const key = `${r.playthroughId}:${r.playedOn}:${source}`;
      const kept = steamByDay.get(key);
      if (kept) {
        kept.minutes += r.minutes;
        kept.hours = addHours(kept.hours, r.hours, kept.minutes);
        continue;
      }
      const row = { ...r, source } as (typeof out)[number];
      steamByDay.set(key, row);
      out.push(row);
    } else out.push({ ...r, source });
  }
  return out;
}

function checkReferences(b: ParsedBackup) {
  const ids = (rows: { id: number }[], label: string) => {
    const set = new Set<number>();
    for (const r of rows) {
      if (set.has(r.id)) throw new ValidationError(`The backup file is damaged: ${label} id ${r.id} appears twice.`);
      set.add(r.id);
    }
    return set;
  };
  const gameIds = ids(b.games, "game");
  const ptIds = ids(b.playthroughs, "playthrough");
  ids(b.playSessions, "play session");
  ids(b.completions, "completion");
  ids(b.achievements, "achievement");
  ids(b.lookupItems, "lookup item");
  const missing = (what: string, rowId: number, ref: string, refId: number) =>
    new ValidationError(`The backup file is damaged: ${what} ${rowId} refers to ${ref} ${refId}, which isn't in the file.`);
  const active = new Set<number>();
  for (const p of b.playthroughs) {
    if (!gameIds.has(p.gameId)) throw missing("playthrough", p.id, "game", p.gameId);
    if (p.active) {
      if (active.has(p.gameId)) {
        throw new ValidationError(`The backup file is damaged: game ${p.gameId} has more than one current playthrough.`);
      }
      active.add(p.gameId);
    }
  }
  for (const s of b.playSessions) if (!ptIds.has(s.playthroughId)) throw missing("play session", s.id, "playthrough", s.playthroughId);
  ids(b.runNotes, "run note");
  for (const n of b.runNotes) if (!ptIds.has(n.playthroughId)) throw missing("run note", n.id, "playthrough", n.playthroughId);
  for (const c of b.completions) {
    if (!gameIds.has(c.gameId)) throw missing("completion", c.id, "game", c.gameId);
    if (c.playthroughId != null && !ptIds.has(c.playthroughId)) throw missing("completion", c.id, "playthrough", c.playthroughId);
  }
  for (const a of b.achievements) if (!gameIds.has(a.gameId)) throw missing("achievement", a.id, "game", a.gameId);
  const priced = new Set<number>();
  for (const p of b.gamePrices) {
    if (!gameIds.has(p.gameId)) throw new ValidationError(`The backup file is damaged: a price refers to game ${p.gameId}, which isn't in the file.`);
    if (priced.has(p.gameId)) throw new ValidationError(`The backup file is damaged: game ${p.gameId} has two prices.`);
    priced.add(p.gameId);
  }
  ids(b.pricePoints, "price point");
  for (const p of b.pricePoints) {
    if (!gameIds.has(p.gameId)) throw new ValidationError(`The backup file is damaged: a price point refers to game ${p.gameId}, which isn't in the file.`);
  }
  const apps = new Set<number>();
  for (const w of b.steamWishlistItems) {
    if (apps.has(w.appId)) throw new ValidationError(`The backup file is damaged: Steam wishlist item ${w.appId} appears twice.`);
    apps.add(w.appId);
  }
  for (const l of b.lookupItems) if (l.gameId != null && !gameIds.has(l.gameId)) throw missing("lookup item", l.id, "game", l.gameId);
  const listIds = ids(b.lists, "list");
  ids(b.listItems, "list entry");
  const listed = new Set<string>();
  for (const i of b.listItems) {
    if (!listIds.has(i.listId)) throw missing("list entry", i.id, "list", i.listId);
    if (!gameIds.has(i.gameId)) throw missing("list entry", i.id, "game", i.gameId);
    const key = `${i.listId}:${i.gameId}`;
    if (listed.has(key)) throw new ValidationError(`The backup file is damaged: game ${i.gameId} is on list ${i.listId} twice.`);
    listed.add(key);
  }
  const sourceIds = new Set(b.timeSources.map((s) => s.id));
  for (const l of b.timeLinks) {
    if (!sourceIds.has(l.sourceId)) throw missing("time key", l.id, "time source", l.sourceId);
    if (l.gameId != null && !gameIds.has(l.gameId)) throw missing("time key", l.id, "game", l.gameId);
  }
  for (const c of b.timeChoices) {
    if (!gameIds.has(c.gameId)) throw missing("time source pick", c.id, "game", c.gameId);
    if (c.sourceId != null && !sourceIds.has(c.sourceId)) throw missing("time source pick", c.id, "time source", c.sourceId);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Restore

const CHUNK = 500;

async function insertAll(tx: Tx, table: PgTable, rows: JsonRow[]) {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK).map((r) => fromJsonRow(table, r));
    await tx.insert(table).values(chunk as never);
  }
}

/** Replace all data with the backup's contents (accounts, auth sessions and app metadata are kept). */
export async function restoreBackup(
  db: Db,
  json: unknown,
  source: ActivitySource = "ui",
): Promise<Mutation<RestoreCounts>> {
  const b = parseBackup(json);
  return db.transaction((tx) => restoreInto(tx, b, json, source, true));
}

/**
 * The restore itself, inside the caller's transaction. `resetSequences` is false for the restore test, which rolls
 * back: setval isn't transactional, so it would leave the id counters wrong.
 */
export async function restoreInto(
  tx: Tx,
  b: ParsedBackup,
  json: unknown,
  source: ActivitySource,
  resetSequences: boolean,
): Promise<Mutation<RestoreCounts>> {
  const settings = coerceSettings(b.settings);
  // Backups from before time sources have no such sections: leave the sources you have as they are.
  const hasTime = Array.isArray((json as { timeSources?: unknown }).timeSources);
  if (hasTime) for (const t of [schema.timeLinks, schema.timeSources]) await tx.delete(t);
  // Children first; FK cascades would handle most of it, but be explicit.
  for (const t of [steamWishlistItems, pricePoints, gamePrices, schema.playSessions, runNotes, completions, achievements, lookupItems, playthroughs, listItems, lists, games, schema.settings, schema.activity]) {
    await tx.delete(t);
  }
  try {
    await insertAll(tx, games, b.games.map((g) => ({ ...g, titleKey: titleKey(g.title), deletedAt: null })));
    await insertAll(tx, playthroughs, b.playthroughs);
    await insertAll(tx, playSessions, b.playSessions);
    await insertAll(tx, runNotes, b.runNotes);
    await insertAll(tx, completions, b.completions);
    await insertAll(tx, achievements, b.achievements);
    await insertAll(tx, lookupItems, b.lookupItems);
    await insertAll(tx, gamePrices, b.gamePrices);
    await insertAll(tx, pricePoints, b.pricePoints);
    await insertAll(tx, steamWishlistItems, b.steamWishlistItems);
    await insertAll(tx, lists, b.lists);
    await insertAll(tx, listItems, b.listItems);
    if (hasTime) {
      await insertAll(tx, schema.timeSources, b.timeSources);
      await insertAll(tx, schema.timeLinks, b.timeLinks);
      await insertAll(tx, schema.timeChoices, b.timeChoices);
    }
  } catch (e) {
    const detail = e instanceof Error ? e.message.split("\n")[0] : String(e);
    throw new ValidationError(`The backup couldn't be restored because some of its data isn't valid (${detail}).`);
  }
  await tx.insert(schema.settings).values({ id: 1, data: settings });
  // Steam totals kept from before the restore would read as play time now.
  await forgetUntracked(tx);
  await forgetPlayTimes(tx);
  if (resetSequences) await resetIdSequences(tx, [games, playthroughs, playSessions, runNotes, completions, achievements, lookupItems, pricePoints, lists, listItems, schema.activity, ...(hasTime ? [schema.timeSources, schema.timeLinks, schema.timeChoices] : [])]);
  const activityId = await record(tx, {
    action: "backup.restore",
    summary: `Restored backup from ${b.exportedAt}`,
    undo: null,
    source,
  });
  return {
    result: {
      games: b.games.length,
      playthroughs: b.playthroughs.length,
      playSessions: b.playSessions.length,
      completions: b.completions.length,
      achievements: b.achievements.length,
      lookupItems: b.lookupItems.length,
      gamePrices: b.gamePrices.length,
      pricePoints: b.pricePoints.length,
      runNotes: b.runNotes.length,
      lists: b.lists.length,
      listItems: b.listItems.length,
    },
    activityId,
  };
}
