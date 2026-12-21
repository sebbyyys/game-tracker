import { z } from "zod";
import type { Settings } from "./types.ts";

export const DEFAULT_SETTINGS: Settings = {
  yearlyGoal: 40,
  hoursPerWeek: 10,
  statsYear: null,
  quickWinUnderHours: 10,
  staleAfterDays: 14,
  priorityPoints: { High: 30, Medium: 20, Low: 10, Unset: 15 },
  lengthBuckets: [
    { label: "Short (under 10h)", fromHours: 0, pickBonus: 10 },
    { label: "Medium (10 to 25h)", fromHours: 10, pickBonus: 6 },
    { label: "Long (25 to 50h)", fromHours: 25, pickBonus: 3 },
    { label: "Epic (50h+)", fromHours: 50, pickBonus: 0 },
  ],
  scoreBands: [
    { label: "Skip it", fromScore: 1 },
    { label: "Meh", fromScore: 4 },
    { label: "Good", fromScore: 6 },
    { label: "Great", fromScore: 8 },
    { label: "Masterpiece", fromScore: 10 },
  ],
  releaseEras: [1980, 1990, 2000, 2010, 2020],
  platforms: ["Linux", "Windows", "Xbox Series X", "PS2", "Xbox 360", "Emulator", "Mobile"],
  prices: { excludedStores: [], region: "GB", shownStores: [], alertKeyshops: true, showKeyshops: true },
  details: { autoFill: true },
  steam: { playtimeSync: "ask", wishlistSync: "ask" },
  playing: { showTimeLeft: true, pinnedGameId: null },
  goals: {},
  notify: { digestDay: 1, digestHour: 9 },
};

/** Steam wishlist sync mode. Older settings stored a boolean: true meant "auto", false meant "off". */
export const wishlistSyncSchema = z.preprocess((v) => (v === true ? "auto" : v === false ? "off" : v), z.enum(["ask", "auto", "off"])).default("ask");

const nonNeg = z.number().finite().min(0);

export const settingsSchema = z
  .object({
    yearlyGoal: z.number().int().min(1).max(1000),
    hoursPerWeek: z.number().finite().gt(0).max(168),
    statsYear: z.number().int().min(1970).max(2100).nullable(),
    quickWinUnderHours: nonNeg,
    staleAfterDays: z.number().int().min(1).max(3650),
    priorityPoints: z.object({ High: nonNeg, Medium: nonNeg, Low: nonNeg, Unset: nonNeg }),
    lengthBuckets: z
      .array(z.object({ label: z.string().trim().min(1), fromHours: nonNeg, pickBonus: z.number().finite() }))
      .min(1),
    scoreBands: z
      .array(z.object({ label: z.string().trim().min(1), fromScore: z.number().int().min(1).max(10) }))
      .min(1),
    releaseEras: z.array(z.number().int().min(1950).max(2100)).min(1),
    platforms: z.array(z.string().trim().min(1)),
    prices: z
      .object({
        excludedStores: z.array(z.string().trim().min(1).max(100)).max(200).default([]),
        region: z
          .string()
          .trim()
          .regex(/^[A-Za-z]{2}$/, "Region must be a two-letter country code, e.g. GB.")
          .transform((v) => v.toUpperCase())
          .default("GB"),
        shownStores: z.array(z.string().trim().min(1).max(100)).max(3).default([]),
        alertKeyshops: z.boolean().default(true),
        showKeyshops: z.boolean().default(true),
      })
      .default({ excludedStores: [], region: "GB", shownStores: [], alertKeyshops: true, showKeyshops: true }),
    details: z.object({ autoFill: z.boolean().default(true) }).default({ autoFill: true }),
    steam: z
      .object({ playtimeSync: z.enum(["ask", "auto", "off"]).default("ask"), wishlistSync: wishlistSyncSchema })
      .default({ playtimeSync: "ask", wishlistSync: "ask" }),
    playing: z
      .object({ showTimeLeft: z.boolean().default(true), pinnedGameId: z.number().int().positive().nullable().default(null) })
      .default({ showTimeLeft: true, pinnedGameId: null }),
    goals: z
      .object({
        weekHours: z.number().finite().gt(0).max(168).nullable().optional(),
        monthHours: z.number().finite().gt(0).max(744).nullable().optional(),
        monthAchievements: z.number().int().min(1).max(10000).nullable().optional(),
        monthGames: z.number().int().min(1).max(100).nullable().optional(),
      })
      .default({}),
    notify: z
      .object({
        stale: z.boolean().optional(),
        digest: z.boolean().optional(),
        digestDay: z.number().int().min(1).max(7).default(1),
        digestHour: z.number().int().min(0).max(23).default(9),
      })
      .default({ digestDay: 1, digestHour: 9 }),
  })
  .transform((s) => normalizeSettings(s));

/** Sort the ordered lists so calculations can rely on ascending order. */
export function normalizeSettings(s: Settings): Settings {
  return {
    ...s,
    lengthBuckets: [...s.lengthBuckets].sort((a, b) => a.fromHours - b.fromHours),
    scoreBands: [...s.scoreBands].sort((a, b) => a.fromScore - b.fromScore),
    releaseEras: [...new Set(s.releaseEras)].sort((a, b) => a - b),
    platforms: [...new Set(s.platforms)],
    prices: { ...s.prices, excludedStores: [...new Set(s.prices.excludedStores)] },
  };
}
