import { z } from "zod";
import { MAX_MONEY_MINOR } from "../money.ts";
import { MAX_NAME_LENGTH, MAX_PEOPLE_PER_RUN, normalizeNames } from "../names.ts";
import { DEFAULT_SETTINGS, settingsSchema } from "../settings.ts";
import { similarTitleKey, titleKey } from "../titles.ts";
import type {
  Achievement,
  Completion,
  Game,
  LookupItem,
  Playthrough,
  Settings,
} from "../types.ts";
import {
  ACHIEVEMENT_STATUSES,
  ACHIEVEMENT_TYPES,
  GAME_TYPES,
  LOOKUP_STATUSES,
  PRIORITIES,
  RECOMMEND,
  TARGETS,
} from "../types.ts";

/**
 * Pure transform from the Google Sheets JSON export (`seed-data.json`) to an import plan.
 * No I/O: the server writes the plan to the database, tests feed it straight to the calculations.
 *
 * Merge rules (from the brief):
 *  - A title in `nowPlaying` or `completed` that also appears in `backlog` is the same game (exact title match,
 *    case/whitespace-insensitive via `titleKey`). One Game, with the furthest status.
 *  - A backlog entry with `finishedFlag: true` is completed even without a completion record.
 *  - Titles only in `completed` (or only in `nowPlaying`) become new Games with origin "direct".
 *  - Near-duplicates (same title once accents/punctuation are stripped) are reported, never merged.
 */

const minutes = z
  .number()
  .finite()
  .min(0)
  .transform((n) => Math.round(n))
  .nullable()
  .optional()
  .transform((v) => v ?? null);
const str = z
  .string()
  .nullable()
  .optional()
  .transform((v) => (v == null || v.trim() === "" ? null : v.trim()));
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "expected yyyy-mm-dd")
  .nullable()
  .optional()
  .transform((v) => v ?? null);
/** What was paid, in hundredths, and its currency. */
const price = {
  paidMinor: z.number().int().min(0).max(MAX_MONEY_MINOR).nullable().optional().transform((v) => v ?? null),
  paidCurrency: z.string().regex(/^[A-Z]{3}$/).nullable().optional().transform((v) => v ?? null),
};
const names = z.array(z.string().trim().max(MAX_NAME_LENGTH)).max(MAX_PEOPLE_PER_RUN).optional().transform((v) => normalizeNames(v ?? []));
const bool = (def: boolean) =>
  z
    .boolean()
    .nullable()
    .optional()
    .transform((v) => v ?? def);
const nullableEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .enum(values)
    .nullable()
    .optional()
    .transform((v) => v ?? null);

const backlogRow = z.object({
  title: z.string().trim().min(1),
  releaseYear: z.number().int().nullable().optional().transform((v) => v ?? null),
  playedBefore: bool(false),
  owned: bool(true),
  type: z.enum(GAME_TYPES).nullable().optional().transform((v) => v ?? "Game"),
  platform: str,
  genre: str,
  hltbMainMin: minutes,
  hltbExtraMin: minutes,
  hltbCompletionistMin: minutes,
  priority: nullableEnum(PRIORITIES),
  added: isoDate,
  notes: str,
  finishedFlag: bool(false),
  backloggdUrl: str,
  hltbUrl: str,
  ...price,
});

const nowPlayingRow = z.object({
  title: z.string().trim().min(1),
  platform: str,
  target: z.enum(TARGETS).nullable().optional().transform((v) => v ?? "Main"),
  started: isoDate,
  hoursStartedAtMin: minutes,
  hoursPlayedMin: minutes,
  hltbMainMin: minutes,
  hltbExtraMin: minutes,
  hltbCompletionistMin: minutes,
  currentArea: str,
  lastPlayed: isoDate,
  notes: str,
  backloggdUrl: str,
  hltbUrl: str,
  ...price,
  playedWith: names,
});

const completedRow = z.object({
  title: z.string().trim().min(1),
  platform: str,
  started: isoDate,
  completedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected yyyy-mm-dd"),
  hoursPlayedMin: minutes,
  hltbMainMin: minutes,
  hltbExtraMin: minutes,
  hltbCompletionistMin: minutes,
  score: z.number().int().min(1).max(10).nullable().optional().transform((v) => v ?? null),
  hundredPercent: z.boolean().nullable().optional().transform((v) => v ?? null),
  recommend: nullableEnum(RECOMMEND),
  notes: str,
  backloggdUrl: str,
  ...price,
  playedWith: names,
});

const achievementRow = z.object({
  game: z.string().trim().min(1),
  name: z.string().trim().min(1),
  description: str,
  type: z.enum(ACHIEVEMENT_TYPES).nullable().optional().transform((v) => v ?? "Base"),
  status: z.enum(ACHIEVEMENT_STATUSES).nullable().optional().transform((v) => v ?? "Locked"),
  unlockedOn: isoDate,
  rarityPct: z.number().min(0).max(100).nullable().optional().transform((v) => v ?? null),
  notes: str,
});

const lookupRow = z.object({
  name: z.string().trim().min(1),
  status: z.enum(LOOKUP_STATUSES).nullable().optional().transform((v) => v ?? "Pending"),
  hltbMainMin: minutes,
  hltbExtraMin: minutes,
  hltbCompletionistMin: minutes,
  matchedAs: str,
  matchPct: z.number().min(0).max(100).nullable().optional().transform((v) => v ?? null),
  notes: str,
});

export const seedFileSchema = z.object({
  meta: z.record(z.string(), z.unknown()).optional(),
  settings: z.unknown().optional(),
  backlog: z.array(backlogRow).default([]),
  nowPlaying: z.array(nowPlayingRow).default([]),
  completed: z.array(completedRow).default([]),
  achievements: z.array(achievementRow).default([]),
  lookup: z.array(lookupRow).default([]),
});
export type SeedFile = z.input<typeof seedFileSchema>;

/** Art fields are filled by the server after import, never by a seed file. */
export type PlannedGameFields = Omit<Game, "id" | "steamAppId" | "artStatus" | "artVersion" | "artKinds" | "tags" | "trackAchievements" | "achievementsSyncedAt" | "igdbId" | "detailsSkip" | "releaseDate" | "detailsCheckedAt" | "steamPlaytimeMin" | "steamLastPlayedOn" | "steamPlaytimeSyncedAt" | "priceTargetMinor" | "protondbTier" | "deckStatus" | "compatCheckedAt" | "ongoing" | "ongoingHint" | "ongoingReviewed" | "earlyAccess" | "releaseNote" | "genres" | "developers" | "series" | "criticScore" | "criticSource">;
export type PlannedPlaythrough = Omit<Playthrough, "id" | "gameId" | "name" | "result" | "endedOn" | "review">;
export type PlannedCompletion = Omit<Completion, "id" | "gameId" | "playthroughId">;
export type PlannedAchievement = Omit<Achievement, "id" | "gameId" | "steamApiName" | "hidden" | "target" | "targetedAt">;
export type PlannedLookup = Omit<LookupItem, "id" | "gameId" | "hltbUrl">;

export interface PlannedGame {
  /** titleKey(title); unique within a plan. */
  key: string;
  game: PlannedGameFields;
  /** The active playthrough (status playing) or the closed one a completion came from. */
  playthrough: PlannedPlaythrough | null;
  completions: PlannedCompletion[];
  achievements: PlannedAchievement[];
}

export interface ImportPlan {
  /** Settings from the file merged over defaults, or null when the file has none. */
  settings: Settings | null;
  games: PlannedGame[];
  lookup: PlannedLookup[];
  /** Human-readable notes about anything skipped or adjusted. */
  warnings: string[];
  /** Pairs of titles that look like the same game but were kept separate. */
  nearDuplicates: { a: string; b: string }[];
  counts: { backlog: number; playing: number; completed: number; achievements: number; lookup: number };
}

export class SeedParseError extends Error {
  readonly issues: z.core.$ZodIssue[];
  constructor(message: string, issues: z.core.$ZodIssue[]) {
    super(message);
    this.name = "SeedParseError";
    this.issues = issues;
  }
}

export function parseSeedFile(input: unknown): z.output<typeof seedFileSchema> {
  const r = seedFileSchema.safeParse(input);
  if (!r.success) {
    const first = r.error.issues[0];
    const where = first ? first.path.join(".") : "file";
    throw new SeedParseError(`The file doesn't match the expected export format (${where}: ${first?.message}).`, r.error.issues);
  }
  return r.data;
}

export function planSeedImport(input: unknown): ImportPlan {
  const file = parseSeedFile(input);
  const warnings: string[] = [];
  const byKey = new Map<string, PlannedGame>();
  const order: PlannedGame[] = [];

  let settings: Settings | null = null;
  if (file.settings != null) {
    const parsed = settingsSchema.safeParse({ ...DEFAULT_SETTINGS, ...(file.settings as object) });
    if (parsed.success) settings = parsed.data;
    else warnings.push("Settings in the file were invalid, so the current settings were kept.");
  }

  // 1. Backlog
  for (const row of file.backlog) {
    const key = titleKey(row.title);
    if (byKey.has(key)) {
      warnings.push(`"${row.title}" appears twice in the backlog; kept the first.`);
      continue;
    }
    const planned: PlannedGame = {
      key,
      game: {
        title: row.title,
        releaseYear: row.releaseYear,
        type: row.type,
        platform: row.platform,
        genre: row.genre,
        owned: row.owned,
        playedBefore: row.playedBefore,
        priority: row.priority,
        hltbMainMin: row.hltbMainMin,
        hltbExtraMin: row.hltbExtraMin,
        hltb100Min: row.hltbCompletionistMin,
        addedOn: row.added,
        notes: row.notes,
        backloggdUrl: row.backloggdUrl,
        hltbUrl: row.hltbUrl,
        status: row.finishedFlag ? "completed" : "backlog",
        origin: "backlog",
        ...priceOf(row),
      },
      playthrough: null,
      completions: [],
      achievements: [],
    };
    byKey.set(key, planned);
    order.push(planned);
  }

  // 2. Now playing
  for (const row of file.nowPlaying) {
    const key = titleKey(row.title);
    let planned = byKey.get(key);
    if (!planned) {
      planned = {
        key,
        game: {
          title: row.title,
          releaseYear: null,
          type: "Game",
          platform: row.platform,
          genre: null,
          owned: true,
          playedBefore: false,
          priority: null,
          hltbMainMin: row.hltbMainMin,
          hltbExtraMin: row.hltbExtraMin,
          hltb100Min: row.hltbCompletionistMin,
          addedOn: row.started,
          notes: null,
          backloggdUrl: row.backloggdUrl,
          hltbUrl: row.hltbUrl,
          status: "playing",
          origin: "direct",
          ...priceOf(row),
        },
        playthrough: null,
        completions: [],
        achievements: [],
      };
      byKey.set(key, planned);
      order.push(planned);
    } else {
      if (planned.game.status === "completed") {
        warnings.push(`"${row.title}" is marked finished in the backlog but also listed as now playing; it was kept as playing.`);
      }
      planned.game.status = "playing";
      planned.game.platform = row.platform ?? planned.game.platform;
      planned.game.backloggdUrl = planned.game.backloggdUrl ?? row.backloggdUrl;
      planned.game.hltbUrl = planned.game.hltbUrl ?? row.hltbUrl;
      if (planned.game.paidMinor === null) Object.assign(planned.game, priceOf(row));
    }
    const played = row.hoursPlayedMin ?? 0;
    const clockStart = row.hoursStartedAtMin ?? 0;
    planned.playthrough = {
      active: true,
      onHold: false,
      target: row.target,
      startedOn: row.started,
      clockStartMin: clockStart,
      playedMin: played,
      currentArea: row.currentArea,
      lastPlayedOn: row.lastPlayed,
      notes: row.notes,
      // Only keep playthrough-level HLTB values when they differ from the game's.
      hltbMainMin: differs(row.hltbMainMin, planned.game.hltbMainMin),
      hltbExtraMin: differs(row.hltbExtraMin, planned.game.hltbExtraMin),
      hltb100Min: differs(row.hltbCompletionistMin, planned.game.hltb100Min),
      playedWith: row.playedWith,
    };
    if (played < clockStart) {
      warnings.push(`"${row.title}": hours played (${played}m) is below hours at start (${clockStart}m); pace will show as unknown until you log time.`);
    }
  }

  // 3. Completed
  for (const row of file.completed) {
    const key = titleKey(row.title);
    let planned = byKey.get(key);
    if (!planned) {
      planned = {
        key,
        game: {
          title: row.title,
          releaseYear: null,
          type: "Game",
          platform: row.platform,
          genre: null,
          owned: true,
          playedBefore: false,
          priority: null,
          hltbMainMin: row.hltbMainMin,
          hltbExtraMin: row.hltbExtraMin,
          hltb100Min: row.hltbCompletionistMin,
          addedOn: null,
          notes: null,
          backloggdUrl: row.backloggdUrl,
          hltbUrl: null,
          status: "completed",
          origin: "direct",
          ...priceOf(row),
        },
        playthrough: null,
        completions: [],
        achievements: [],
      };
      byKey.set(key, planned);
      order.push(planned);
    } else {
      if (planned.game.status === "playing" && planned.playthrough) {
        warnings.push(`"${row.title}" is both now playing and completed; it was kept as completed.`);
        planned.playthrough.active = false;
      }
      planned.game.status = "completed";
      planned.game.platform = planned.game.platform ?? row.platform;
      planned.game.backloggdUrl = planned.game.backloggdUrl ?? row.backloggdUrl;
      // Fill gaps in the game's HLTB times from the completion row.
      planned.game.hltbMainMin = planned.game.hltbMainMin ?? row.hltbMainMin;
      planned.game.hltbExtraMin = planned.game.hltbExtraMin ?? row.hltbExtraMin;
      planned.game.hltb100Min = planned.game.hltb100Min ?? row.hltbCompletionistMin;
      if (planned.game.paidMinor === null) Object.assign(planned.game, priceOf(row));
    }
    planned.completions.push({
      startedOn: row.started ?? planned.playthrough?.startedOn ?? null,
      completedOn: row.completedOn,
      playedMin: row.hoursPlayedMin,
      score: row.score,
      hundredPercent: row.hundredPercent,
      recommend: row.recommend,
      notes: row.notes,
      hltbMainMin: differs(row.hltbMainMin, planned.game.hltbMainMin),
      playedWith: row.playedWith,
    });
  }

  // 4. Achievements
  const orphans = new Map<string, number>();
  let achievementCount = 0;
  for (const row of file.achievements) {
    const planned = byKey.get(titleKey(row.game));
    if (!planned) {
      orphans.set(row.game, (orphans.get(row.game) ?? 0) + 1);
      continue;
    }
    planned.achievements.push({
      name: row.name,
      description: row.description,
      type: row.type,
      status: row.status,
      unlockedOn: row.status === "Unlocked" ? row.unlockedOn : null,
      rarityPct: row.rarityPct,
      notes: row.notes,
    });
    achievementCount++;
  }
  for (const [game, n] of orphans) {
    warnings.push(`Skipped ${n} achievement${n === 1 ? "" : "s"} for "${game}": that game isn't in your backlog, now playing or completed lists. Add the game, then import again.`);
  }

  // 5. Lookup queue
  const lookup: PlannedLookup[] = file.lookup.map((row) => ({
    name: row.name,
    status: row.status,
    hltbMainMin: row.hltbMainMin,
    hltbExtraMin: row.hltbExtraMin,
    hltb100Min: row.hltbCompletionistMin,
    matchedAs: row.matchedAs,
    matchPct: row.matchPct,
    notes: row.notes,
  }));

  return {
    settings,
    games: order,
    lookup,
    warnings,
    nearDuplicates: findNearDuplicates(order.map((g) => g.game.title)),
    counts: {
      backlog: order.filter((g) => g.game.status === "backlog").length,
      playing: order.filter((g) => g.game.status === "playing").length,
      completed: order.filter((g) => g.game.status === "completed").length,
      achievements: achievementCount,
      lookup: lookup.length,
    },
  };
}

/** A row's price; a currency on its own says nothing. */
const priceOf = (row: { paidMinor: number | null; paidCurrency: string | null }) => ({ paidMinor: row.paidMinor, paidCurrency: row.paidMinor === null ? null : row.paidCurrency });

function differs(value: number | null, base: number | null): number | null {
  return value != null && value !== base ? value : null;
}

/** Titles whose loose keys collide but whose exact keys differ. */
export function findNearDuplicates(titles: string[]): { a: string; b: string }[] {
  const seen = new Map<string, string>();
  const pairs: { a: string; b: string }[] = [];
  for (const t of titles) {
    const loose = similarTitleKey(t);
    const prev = seen.get(loose);
    if (prev !== undefined && titleKey(prev) !== titleKey(t)) pairs.push({ a: prev, b: t });
    else if (prev === undefined) seen.set(loose, t);
  }
  return pairs;
}
