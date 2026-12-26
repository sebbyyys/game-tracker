/**
 * Row ↔ domain mapping and input validation.
 * Rows come from drizzle (`$inferSelect`); the API speaks the core domain types.
 * Input helpers validate user-supplied values (plain-language ValidationError) and produce insert/update values.
 */
import {
  ACHIEVEMENT_STATUSES,
  ACHIEVEMENT_TYPES,
  GAME_TYPES,
  LOOKUP_STATUSES,
  ORIGINS,
  PRIORITIES,
  RECOMMEND,
  RUN_RESULTS,
  STATUSES,
  TARGETS,
  MAX_MONEY_MINOR,
  cleanCurrency,
  isDefaultFocus,
  normalizeNames,
  normalizeTags,
  parseFocus,
  titleKey,
  type Achievement,
  type AchievementStatus,
  type AchievementType,
  type ArtKind,
  type ArtStatus,
  type Completion,
  type Game,
  type GameOrigin,
  type GameStatus,
  type GameType,
  type ISODate,
  type LookupItem,
  type LookupStatus,
  type Playthrough,
  type Priority,
  type Recommend,
  type RunResult,
  type Target,
  PLAY_SOURCES,
  type PlaySource,
  type ArtFocus,
  type ArtPrefs,
  type ArtShape,
  type RunNote,
  type RunNoteKind,
} from "@gt/core";
import { ValidationError } from "../services/errors.ts";
import type * as schema from "./schema.ts";

export type GameRow = typeof schema.games.$inferSelect;
export type PlaythroughRow = typeof schema.playthroughs.$inferSelect;
export type PlaySessionRow = typeof schema.playSessions.$inferSelect;
export type RunNoteRow = typeof schema.runNotes.$inferSelect;
export type CompletionRow = typeof schema.completions.$inferSelect;
export type AchievementRow = typeof schema.achievements.$inferSelect;
export type LookupRow = typeof schema.lookupItems.$inferSelect;

/** A logged play session (server-only domain type; the calculation module works from playthrough totals). */
export interface PlaySession {
  id: number;
  playthroughId: number;
  playedOn: ISODate;
  minutes: number;
  note: string | null;
  /** 'steam' = one row per playthrough per day written by the Steam sync; 'manual' = logged by you. */
  source: PlaySource;
  /** Minutes per local hour of that day; left out when the time of day isn't known. */
  hours?: Record<string, number>;
}

// ---------------------------------------------------------------------------------------------------------------
// Row → domain

/** What a game carries about its own pictures and focus; null when there is neither. */
export function artPrefsOf(r: { customCover: string | null; customBanner: string | null; coverFocus: unknown; bannerFocus: unknown; artFetched: string[] | null }): ArtPrefs | null {
  const coverFocus = parseFocus(r.coverFocus);
  const bannerFocus = parseFocus(r.bannerFocus);
  if (!r.customCover && !r.customBanner && !coverFocus && !bannerFocus) return null;
  return { cover: !!r.customCover, banner: !!r.customBanner, coverFocus, bannerFocus, fetched: (r.artFetched ?? []) as ArtShape[] };
}

export const toGame = (r: GameRow): Game => ({
  id: r.id,
  title: r.title,
  releaseYear: r.releaseYear,
  type: r.type as GameType,
  platform: r.platform,
  genre: r.genre,
  owned: r.owned,
  playedBefore: r.playedBefore,
  priority: r.priority as Priority | null,
  hltbMainMin: r.hltbMainMin,
  hltbExtraMin: r.hltbExtraMin,
  hltb100Min: r.hltb100Min,
  addedOn: r.addedOn,
  notes: r.notes,
  backloggdUrl: r.backloggdUrl,
  hltbUrl: r.hltbUrl,
  status: r.status as GameStatus,
  origin: r.origin as GameOrigin,
  steamAppId: r.steamAppId,
  artStatus: r.artStatus as ArtStatus | null,
  artVersion: r.artVersion,
  artKinds: r.artKinds as ArtKind[],
  artPrefs: artPrefsOf(r),
  tags: r.tags,
  trackAchievements: r.trackAchievements,
  achievementsSyncedAt: r.achievementsSyncedAt ? r.achievementsSyncedAt.toISOString() : null,
  igdbId: r.igdbId,
  detailsSkip: r.detailsSkip,
  releaseDate: r.releaseDate,
  detailsCheckedAt: r.detailsCheckedAt ? r.detailsCheckedAt.toISOString() : null,
  steamPlaytimeMin: r.steamPlaytimeMin,
  steamLastPlayedOn: r.steamLastPlayedOn,
  steamPlaytimeSyncedAt: r.steamPlaytimeSyncedAt ? r.steamPlaytimeSyncedAt.toISOString() : null,
  priceTargetMinor: r.priceTargetMinor,
  protondbTier: r.protondbTier,
  deckStatus: (r.deckStatus as Game["deckStatus"]) ?? null,
  compatCheckedAt: r.compatCheckedAt ? r.compatCheckedAt.toISOString() : null,
  ongoing: r.ongoing,
  ongoingHint: r.ongoingHint,
  ongoingReviewed: r.ongoingReviewed,
  earlyAccess: r.earlyAccess,
  releaseNote: r.releaseNote,
  genres: r.genres,
  developers: r.developers,
  series: r.series,
  criticScore: r.criticScore,
  criticSource: r.criticSource,
  paidMinor: r.paidMinor,
  paidCurrency: r.paidCurrency,
});

export const toPlaythrough = (r: PlaythroughRow): Playthrough => ({
  id: r.id,
  gameId: r.gameId,
  active: r.active,
  target: r.target as Target,
  startedOn: r.startedOn,
  onHold: r.onHold,
  clockStartMin: r.clockStartMin,
  playedMin: r.playedMin,
  currentArea: r.currentArea,
  lastPlayedOn: r.lastPlayedOn,
  notes: r.notes,
  hltbMainMin: r.hltbMainMin,
  hltbExtraMin: r.hltbExtraMin,
  hltb100Min: r.hltb100Min,
  name: r.name,
  result: r.result as RunResult | null,
  endedOn: r.endedOn,
  review: r.review,
  storyOn: r.storyOn,
  storyMin: r.storyMin,
  playedWith: r.playedWith,
});

export const toPlaySession = (r: PlaySessionRow): PlaySession => ({
  id: r.id,
  playthroughId: r.playthroughId,
  playedOn: r.playedOn,
  minutes: r.minutes,
  note: r.note,
  source: (PLAY_SOURCES as readonly string[]).includes(r.source) ? (r.source as PlaySource) : "manual",
  ...(r.hours ? { hours: r.hours } : {}),
});

export const toRunNote = (r: RunNoteRow): RunNote => ({
  id: r.id,
  playthroughId: r.playthroughId,
  notedOn: r.notedOn,
  kind: r.kind as RunNoteKind,
  text: r.text,
});

export const toCompletion = (r: CompletionRow): Completion => ({
  id: r.id,
  gameId: r.gameId,
  playthroughId: r.playthroughId,
  startedOn: r.startedOn,
  completedOn: r.completedOn,
  playedMin: r.playedMin,
  score: r.score,
  hundredPercent: r.hundredPercent,
  recommend: r.recommend as Recommend | null,
  notes: r.notes,
  hltbMainMin: r.hltbMainMin,
  storyOn: r.storyOn,
  storyMin: r.storyMin,
  playedWith: r.playedWith,
});

export const toAchievement = (r: AchievementRow): Achievement => ({
  id: r.id,
  gameId: r.gameId,
  name: r.name,
  description: r.description,
  type: r.type as AchievementType,
  status: r.status as AchievementStatus,
  unlockedOn: r.unlockedOn,
  rarityPct: r.rarityPct,
  notes: r.notes,
  steamApiName: r.steamApiName,
  hasIcon: r.iconUrl != null,
  hidden: r.hidden,
  target: r.target,
  targetedAt: r.targetedAt ? r.targetedAt.toISOString() : null,
});

export const toLookupItem = (r: LookupRow): LookupItem => ({
  id: r.id,
  name: r.name,
  status: r.status as LookupStatus,
  hltbMainMin: r.hltbMainMin,
  hltbExtraMin: r.hltbExtraMin,
  hltb100Min: r.hltb100Min,
  matchedAs: r.matchedAs,
  matchPct: r.matchPct,
  hltbUrl: r.hltbUrl,
  notes: r.notes,
  gameId: r.gameId,
});

// ---------------------------------------------------------------------------------------------------------------
// Input validation

type Check = (v: unknown, label: string) => unknown;
type FieldSpec = Record<string, readonly [label: string, check: Check]>;

const fail = (msg: string): never => {
  throw new ValidationError(msg);
};

const MAX_MINUTES = 1_000_000 * 60;

export const v = {
  text: (val: unknown, label: string) =>
    typeof val === "string" && val.trim() !== "" ? val.trim() : fail(`${label} can't be empty.`),
  optText: (val: unknown, label: string) => {
    if (val == null) return null;
    if (typeof val !== "string") return fail(`${label} must be text.`);
    return val.trim() === "" ? null : val.trim();
  },
  bool: (val: unknown, label: string) => (typeof val === "boolean" ? val : fail(`${label} must be yes or no.`)),
  optBool: (val: unknown, label: string) => (val == null ? null : v.bool(val, label)),
  /** A picture focus; the default one is stored as null, so each spot keeps its own framing. */
  optFocus: (val: unknown, label: string) => {
    if (val == null) return null;
    const f = parseFocus(val) ?? fail(`${label} needs x and y from 0 to 100, zoom from 1 to 2 and fit "fill" or "whole".`);
    return isDefaultFocus(f) ? null : f;
  },
  int:
    (min: number, max: number): Check =>
    (val, label) =>
      typeof val === "number" && Number.isInteger(val) && val >= min && val <= max
        ? val
        : fail(`${label} must be a whole number from ${min} to ${max}.`),
  optInt:
    (min: number, max: number): Check =>
    (val, label) =>
      val == null ? null : v.int(min, max)(val, label),
  minutes: (val: unknown, label: string) =>
    typeof val === "number" && Number.isInteger(val) && val >= 0 && val <= MAX_MINUTES
      ? val
      : fail(`${label} must be a duration of zero or more.`),
  optMinutes: (val: unknown, label: string) => (val == null ? null : v.minutes(val, label)),
  real:
    (min: number, max: number): Check =>
    (val, label) =>
      typeof val === "number" && Number.isFinite(val) && val >= min && val <= max
        ? val
        : fail(`${label} must be a number from ${min} to ${max}.`),
  optReal:
    (min: number, max: number): Check =>
    (val, label) =>
      val == null ? null : v.real(min, max)(val, label),
  oneOf:
    (list: readonly string[]): Check =>
    (val, label) =>
      typeof val === "string" && list.includes(val) ? val : fail(`${label} must be one of: ${list.join(", ")}.`),
  optOneOf:
    (list: readonly string[]): Check =>
    (val, label) =>
      val == null ? null : v.oneOf(list)(val, label),
  date: (val: unknown, label: string) => (isIsoDate(val) ? val : fail(`${label} must be a date like 2026-03-31.`)),
  optDate: (val: unknown, label: string) => (val == null || val === "" ? null : v.date(val, label)),
  tags: (val: unknown, label: string) => {
    if (!Array.isArray(val) || !val.every((t) => typeof t === "string")) return fail(`${label} must be a list of text.`);
    try {
      return normalizeTags(val);
    } catch (e) {
      return fail((e as Error).message);
    }
  },
  /** Who you played a run with. */
  names: (val: unknown, label: string) => {
    if (!Array.isArray(val) || !val.every((t) => typeof t === "string")) return fail(`${label} must be a list of text.`);
    try {
      return normalizeNames(val);
    } catch (e) {
      return fail((e as Error).message);
    }
  },
  optCurrency: (val: unknown, label: string) =>
    val == null || val === "" ? null : (cleanCurrency(typeof val === "string" ? val : null) ?? fail(`${label} must be a three-letter currency code like GBP.`)),
  /** An http(s) link, optionally on a given site (subdomains allowed). Empty → null. */
  optUrl:
    (site?: string): Check =>
    (val, label) => {
      const s = v.optText(val, label);
      if (s === null) return null;
      let u: URL;
      try {
        u = new URL(s as string);
      } catch {
        return fail(`${label} must be a full link starting with https://.`);
      }
      if (u.protocol !== "https:" && u.protocol !== "http:") return fail(`${label} must be a full link starting with https://.`);
      if (site && u.hostname !== site && !u.hostname.endsWith(`.${site}`)) return fail(`${label} must be a ${site} link.`);
      return u.toString();
    },
};

export function isIsoDate(val: unknown): val is string {
  if (typeof val !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const d = new Date(`${val}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === val;
}

/** Validate the known fields present in `input` (undefined = not given). Unknown keys are ignored. */
function clean(spec: FieldSpec, input: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(input)) {
    const f = spec[k];
    if (!f || val === undefined) continue;
    out[k] = f[1](val, f[0]);
  }
  return out;
}

const GAME_FIELDS: FieldSpec = {
  title: ["Title", v.text],
  releaseYear: ["Release year", v.optInt(1950, 2100)],
  type: ["Type", v.oneOf(GAME_TYPES)],
  platform: ["Platform", v.optText],
  genre: ["Genre", v.optText],
  owned: ["Owned", v.bool],
  playedBefore: ["Played before", v.bool],
  priority: ["Priority", v.optOneOf(PRIORITIES)],
  hltbMainMin: ["HLTB main", v.optMinutes],
  hltbExtraMin: ["HLTB main + extra", v.optMinutes],
  hltb100Min: ["HLTB 100%", v.optMinutes],
  addedOn: ["Got it on", v.optDate],
  paidMinor: ["Price paid", v.optInt(0, MAX_MONEY_MINOR)],
  paidCurrency: ["Currency", v.optCurrency],
  notes: ["Notes", v.optText],
  backloggdUrl: ["Backloggd link", v.optUrl()],
  hltbUrl: ["HLTB link", v.optUrl()],
  tags: ["Tags", v.tags],
  status: ["Status", v.oneOf(STATUSES)],
  origin: ["Origin", v.oneOf(ORIGINS)],
  trackAchievements: ["Track achievements", v.optBool],
  igdbId: ["IGDB id", v.optInt(1, 2_147_483_647)],
  steamAppId: ["Steam app id", v.optInt(1, 2_147_483_647)],
  priceTargetMinor: ["Price target", v.optInt(0, 100_000_000)],
  ongoing: ["Ongoing", v.bool],
  ongoingReviewed: ["Ongoing reviewed", v.bool],
  coverFocus: ["Cover position", v.optFocus],
  bannerFocus: ["Banner position", v.optFocus],
};
/** Status changes go through the lifecycle services; the external ids can only be set when a game is created. */
const { status: _s, igdbId: _i, steamAppId: _a, ...GAME_PATCH_FIELDS } = GAME_FIELDS;

const PLAYTHROUGH_FIELDS: FieldSpec = {
  target: ["Target", v.oneOf(TARGETS)],
  startedOn: ["Started on", v.optDate],
  onHold: ["On hold", v.bool],
  clockStartMin: ["Clock at start", v.minutes],
  playedMin: ["Time played", v.minutes],
  currentArea: ["Current area", v.optText],
  lastPlayedOn: ["Last played", v.optDate],
  notes: ["Notes", v.optText],
  hltbMainMin: ["HLTB main", v.optMinutes],
  hltbExtraMin: ["HLTB main + extra", v.optMinutes],
  hltb100Min: ["HLTB 100%", v.optMinutes],
  name: ["Run name", v.optText],
  result: ["Result", v.optOneOf(RUN_RESULTS)],
  endedOn: ["Ended on", v.optDate],
  review: ["Review", v.optText],
  storyOn: ["Story finished on", v.optDate],
  storyMin: ["Story hours", v.optMinutes],
  playedWith: ["Played with", v.names],
};

const COMPLETION_FIELDS: FieldSpec = {
  startedOn: ["Started on", v.optDate],
  completedOn: ["Completed on", v.date],
  playedMin: ["Time played", v.optMinutes],
  score: ["Score", v.optInt(1, 10)],
  hundredPercent: ["100%", v.optBool],
  recommend: ["Recommend", v.optOneOf(RECOMMEND)],
  notes: ["Notes", v.optText],
  hltbMainMin: ["HLTB main", v.optMinutes],
  storyOn: ["Story finished on", v.optDate],
  storyMin: ["Story hours", v.optMinutes],
  playedWith: ["Played with", v.names],
};

const ACHIEVEMENT_FIELDS: FieldSpec = {
  name: ["Name", v.text],
  description: ["Description", v.optText],
  type: ["Type", v.oneOf(ACHIEVEMENT_TYPES)],
  status: ["Status", v.oneOf(ACHIEVEMENT_STATUSES)],
  unlockedOn: ["Unlocked on", v.optDate],
  rarityPct: ["Rarity", v.optReal(0, 100)],
  notes: ["Notes", v.optText],
  target: ["Target", v.bool],
};

const LOOKUP_FIELDS: FieldSpec = {
  name: ["Name", v.text],
  status: ["Status", v.oneOf(LOOKUP_STATUSES)],
  hltbMainMin: ["HLTB main", v.optMinutes],
  hltbExtraMin: ["HLTB main + extra", v.optMinutes],
  hltb100Min: ["HLTB 100%", v.optMinutes],
  matchedAs: ["Matched as", v.optText],
  matchPct: ["Match %", v.optReal(0, 100)],
  hltbUrl: ["HowLongToBeat link", v.optUrl("howlongtobeat.com")],
  notes: ["Notes", v.optText],
};

// ---------------------------------------------------------------------------------------------------------------
// Input types and → insert/update values

/** Fields the server fills in itself (sync, details lookup, Steam import); not part of create/update input. */
type ServerManaged = "detailsSkip" | "achievementsSyncedAt" | "releaseDate" | "detailsCheckedAt" | "steamPlaytimeMin" | "steamLastPlayedOn" | "steamPlaytimeSyncedAt" | "protondbTier" | "deckStatus" | "compatCheckedAt" | "ongoingHint" | "earlyAccess" | "releaseNote" | "genres" | "developers" | "series" | "criticScore" | "criticSource";
export type GameInput = { title: string } & Partial<Omit<Game, "id" | "title" | "artPrefs" | ServerManaged>> & { igdbId?: number | null };
/** Status changes go through the lifecycle services, not plain updates. */
export type GamePatch = Partial<Omit<Game, "id" | "status" | "steamAppId" | "igdbId" | "artPrefs" | ServerManaged>> & { coverFocus?: ArtFocus | null; bannerFocus?: ArtFocus | null };
export type BulkGamePatch = Partial<Pick<Game, "priority" | "platform" | "owned" | "type" | "genre" | "ongoing">> & {
  /** Tags to add to / remove from every selected game (case-insensitive). */
  addTags?: string[];
  removeTags?: string[];
};

export type PlaythroughPatch = Partial<
  Pick<
    Playthrough,
    | "target"
    | "startedOn"
    | "onHold"
    | "clockStartMin"
    | "playedMin"
    | "currentArea"
    | "lastPlayedOn"
    | "notes"
    | "hltbMainMin"
    | "hltbExtraMin"
    | "hltb100Min"
    | "name"
    | "result"
    | "endedOn"
    | "review"
    | "storyOn"
    | "storyMin"
    | "playedWith"
  >
>;
export type CompletionPatch = Partial<Omit<Completion, "id" | "gameId" | "playthroughId">>;
export type AchievementInput = { name: string } & Partial<Omit<Achievement, "id" | "gameId" | "name">>;
export type AchievementPatch = Partial<Omit<Achievement, "id" | "gameId">>;
export type LookupInput = { name: string } & Partial<Omit<LookupItem, "id" | "gameId" | "name">>;
export type LookupPatch = Partial<Omit<LookupItem, "id" | "gameId">>;

type GameInsert = typeof schema.games.$inferInsert;
type PlaythroughUpdate = Partial<typeof schema.playthroughs.$inferInsert>;
type CompletionInsert = typeof schema.completions.$inferInsert;
type AchievementInsert = typeof schema.achievements.$inferInsert;
type LookupInsert = typeof schema.lookupItems.$inferInsert;

export function gameInsertValues(input: GameInput): GameInsert {
  const values = clean(GAME_FIELDS, input) as Partial<GameInsert>;
  const title = v.text(input.title, "Title");
  return { ...values, title, titleKey: titleKey(title) };
}

export function gamePatchValues(patch: GamePatch): Partial<GameInsert> {
  const values = clean(GAME_PATCH_FIELDS, patch) as Partial<GameInsert>;
  if (values.title !== undefined) values.titleKey = titleKey(values.title);
  return values;
}

const BULK_KEYS = ["priority", "platform", "owned", "type", "genre", "ongoing"] as const;
export function bulkGamePatchValues(patch: BulkGamePatch): Partial<GameInsert> {
  const picked: Record<string, unknown> = {};
  for (const k of BULK_KEYS) if (patch[k] !== undefined) picked[k] = patch[k];
  return clean(GAME_FIELDS, picked) as Partial<GameInsert>;
}

export const playthroughPatchValues = (patch: PlaythroughPatch): PlaythroughUpdate =>
  clean(PLAYTHROUGH_FIELDS, patch) as PlaythroughUpdate;

export const completionPatchValues = (patch: CompletionPatch): Partial<CompletionInsert> =>
  clean(COMPLETION_FIELDS, patch) as Partial<CompletionInsert>;

export function achievementInsertValues(gameId: number, input: AchievementInput): AchievementInsert {
  const values = clean(ACHIEVEMENT_FIELDS, input) as Partial<AchievementInsert>;
  return { ...values, gameId, name: v.text(input.name, "Name") };
}

export const achievementPatchValues = (patch: AchievementPatch): Partial<AchievementInsert> =>
  clean(ACHIEVEMENT_FIELDS, patch) as Partial<AchievementInsert>;

export function lookupInsertValues(input: LookupInput): LookupInsert {
  const values = clean(LOOKUP_FIELDS, input) as Partial<LookupInsert>;
  return { ...values, name: v.text(input.name, "Name") };
}

export const lookupPatchValues = (patch: LookupPatch): Partial<LookupInsert> =>
  clean(LOOKUP_FIELDS, patch) as Partial<LookupInsert>;
