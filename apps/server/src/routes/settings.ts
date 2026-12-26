import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { Settings } from "@gt/core";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { apiError } from "../http/errors.ts";
import { errorResponses, json, mutation } from "../http/schemas.ts";
import { describeZodIssue, getSettings, saveSettings, SETTINGS_LABELS } from "../services/index.ts";
import { noteGoalSaved } from "../services/setup.ts";
import { noteSteamSyncOn, serverSyncsSteam, steamSyncOn } from "../time/counting.ts";

const TAG = "Settings";

const nonNeg = z.number().min(0);

const fields = {
  yearlyGoal: z.number().int().openapi({ description: "Games to complete per year (1–1000).", example: 40 }),
  hoursPerWeek: z.number().openapi({ description: "Hours you expect to play per week (more than 0, at most 168).", example: 10 }),
  statsYear: z.number().int().nullable().openapi({ description: "Year the stats pages show; null follows the current year.", example: null }),
  quickWinUnderHours: nonNeg.openapi({ description: "Games shorter than this (hours) count as quick wins." }),
  staleAfterDays: z.number().int().openapi({ description: "A playing game is stale after this many days without a session (1–3650)." }),
  priorityPoints: z
    .object({ High: nonNeg, Medium: nonNeg, Low: nonNeg, Unset: nonNeg })
    .openapi({ description: "Pick-score points per backlog priority." }),
  lengthBuckets: z
    .array(z.object({ label: z.string(), fromHours: nonNeg, pickBonus: z.number() }))
    .openapi({ description: "Length buckets (by HLTB main hours) and their pick-score bonus. Sorted by fromHours." }),
  scoreBands: z
    .array(z.object({ label: z.string(), fromScore: z.number().int() }))
    .openapi({ description: "Labels for completion scores 1–10. Sorted by fromScore." }),
  releaseEras: z.array(z.number().int()).openapi({ description: "Start years of each release era, ascending." }),
  platforms: z.array(z.string()).openapi({ description: "Platform choices offered in the UI." }),
  defaultPlatform: z.string().nullable().openapi({ description: "The platform newly added games get, whatever the source says (restores, seeds and sheet imports keep their own). Must be one of platforms, else stored as null. Null = no default." }),
  prices: z
    .object({
      excludedStores: z.array(z.string()).openapi({ description: "Store names (see GET /api/prices/stores) ignored when picking the lowest price." }),
      region: z.string().openapi({ description: "Two-letter country code for prices.", example: "GB" }),
      shownStores: z.array(z.string()).max(3).optional().openapi({ description: "Up to 3 store names shown side by side on the wishlist. Left out: keeps the current value." }),
      showKeyshops: z.boolean().optional().openapi({ description: "Look up and show key shop prices (GG.deals, and key shops IsThereAnyDeal lists). Default on. Left out: keeps the current value." }),
      alertKeyshops: z.boolean().optional().openapi({ description: "Price alerts also count key-shop prices (GG.deals). Default on. Left out: keeps the current value." }),
    })
    .openapi({ description: "Wishlist price tracking." }),
  details: z
    .object({ autoFill: z.boolean().openapi({ description: "Fill empty year, genre, type, lengths and ids automatically (IGDB, then the Steam store). Default on." }) })
    .openapi({ description: "Automatic game details." }),
  steam: z
    .object({
      playtimeSync: z.enum(["ask", "auto", "off"]).openapi({ description: "When a backlog game gains play time on Steam: ask first (default), start it automatically, or do nothing." }),
      wishlistSync: z
        .preprocess((v) => (v === true ? "auto" : v === false ? "off" : v), z.enum(["ask", "auto", "off"]))
        .openapi({ description: "New games on your Steam wishlist: ask first (default for new installs; they wait in a list on the Wishlist page), add them automatically, or do nothing. Older clients may send true (auto) or false (off)." }),
    })
    .openapi({ description: "Steam sync (needs STEAM_API_KEY and STEAM_ID on the server)." }),
  playing: z
    .object({
      showProgress: z.boolean().openapi({ description: "Progress towards game length: % done, time left and estimated finish, worked out from How Long to Beat. Default off." }),
      pinnedGameId: z.number().int().positive().nullable().optional().openapi({ description: "Game id pinned to the top of Now playing, or null for none." }),
    })
    .openapi({ description: "Now playing display options." }),
  goals: z
    .object({
      weekHours: z.number().nullable().optional().openapi({ description: "Hours to play each week (Monday start); null or left out = off." }),
      monthHours: z.number().nullable().optional().openapi({ description: "Hours to play each month; null = off." }),
      monthAchievements: z.number().int().nullable().optional().openapi({ description: "Achievements to unlock each month; null = off." }),
      monthGames: z.number().int().nullable().optional().openapi({ description: "Games to finish each month; null = off." }),
    })
    .openapi({ description: "Optional extra goals shown on the Dashboard goal panel (the yearly goal is yearlyGoal)." }),
  notify: z
    .object({
      stale: z.boolean().optional().openapi({ description: "Nudge when a playing game goes stale. Left out = on when ntfy or Discord is set up." }),
      digest: z.boolean().optional().openapi({ description: "Send the weekly digest. Left out = on when ntfy or Discord is set up." }),
      digestDay: z.number().int().openapi({ description: "Digest day, 1 (Monday) to 7 (Sunday)." }),
      digestHour: z.number().int().openapi({ description: "Digest hour in the server's time zone, 0 to 23." }),
      progress: z.boolean().optional().openapi({ description: "Post to Discord when a game is started or finished. Left out = off." }),
    })
    .openapi({ description: "Stale-game nudges, the weekly digest and the Discord posts about games." }),
  backlog: z
    .object({
      views: z
        .array(
          z.object({
            id: z.string(),
            name: z.string(),
            q: z.string(),
            own: z.enum(["all", "owned", "wishlist"]),
            kind: z.enum(["all", "finishable", "ongoing"]).optional(),
            tags: z.array(z.string()),
            filters: z.record(z.string(), z.array(z.string())),
            sort: z.object({ id: z.string(), desc: z.boolean() }).nullable(),
          }),
        )
        .nullable()
        .optional()
        .openapi({ description: "Saved Backlog views. null = nothing saved yet (the starter views show). Sending the list replaces it." }),
      whatNext: z
        .object({
          priority: nonNeg.max(3),
          length: nonNeg.max(3),
          waiting: nonNeg.max(3),
          owned: nonNeg.max(3),
          price: nonNeg.max(3),
        })
        .openapi({ description: "How much each thing counts in the Backlog \"What next\" ranking (0 = ignore, 1 = normal, up to 3)." }),
    })
    .openapi({ description: "Backlog page: saved views and the \"What next\" weights." }),
  dataCheck: z
    .object({ hidden: z.array(z.string()).openapi({ description: "Keys of the findings marked as fine (see GET /api/data/check). Sending the list replaces it." }) })
    .openapi({ description: "Check my data." }),
};

const SettingsModel = z
  .object({
    ...fields,
    effectiveStatsYear: z.number().int().openapi({ description: "statsYear, or the current year when statsYear is null." }),
  })
  .openapi("Settings");

const SettingsUpdate = z.object({ ...fields, prices: fields.prices.partial(), steam: fields.steam.partial(), playing: fields.playing.partial(), goals: fields.goals.partial(), backlog: z.object({ views: fields.backlog.shape.views, whatNext: fields.backlog.shape.whatNext.partial() }).partial(), notify: fields.notify.partial() }).partial().openapi("SettingsUpdate", {
  description: "Any subset of the settings; fields left out keep their current value. The merged result is validated as a whole.",
});

const withEffective = (s: Settings, today: string) => ({ ...s, effectiveStatsYear: s.statsYear ?? Number(today.slice(0, 4)) });

/** Validation failures in the body use the friendly field names ("Yearly goal must be at least 1."). */
const settingsHook = (
  result: { success: true } | { success: false; error: { issues: readonly unknown[] } },
  c: Context,
) => {
  if (result.success) return undefined;
  const issues = result.error.issues as Parameters<typeof describeZodIssue>[0];
  return c.json(apiError("validation", describeZodIssue(issues, SETTINGS_LABELS), issues), 400);
};

export function registerSettingsRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/settings",
      tags: [TAG],
      summary: "Read the settings",
      description: "All settings, plus `effectiveStatsYear` (the year the stats use right now).",
      responses: { 200: json(SettingsModel), 401: errorResponses[401] },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      return c.json(withEffective(await getSettings(db), today()), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/settings",
      tags: [TAG],
      summary: "Change settings",
      description:
        'Send only the settings to change, e.g. `{"yearlyGoal": 50}`. They are merged over the current settings and checked as a whole; ' +
        "a problem is reported as one plain sentence. Lists (eras, buckets, bands) are sorted automatically.",
      request: { body: { required: true, content: { "application/json": { schema: SettingsUpdate } } } },
      responses: { 200: json(mutation(SettingsModel)), 400: errorResponses[400], 401: errorResponses[401] },
    }),
    async (c) => {
      const { db, today, env } = c.get("deps");
      const steamWasOff = (await getSettings(db)).steam.playtimeSync === "off";
      const input = c.req.valid("json");
      const r = await saveSettings(db, input, sourceOf(c.get("auth")));
      // For the Get started card: saving the goal ticks that step, even when the number stays the same.
      if (input.yearlyGoal !== undefined) await noteGoalSaved(db);
      // Switching Steam play time back on can move a game's time to Steam; say so.
      if (steamWasOff) await noteSteamSyncOn(db, { steamOn: steamSyncOn(r.result, serverSyncsSteam(env)), actor: sourceOf(c.get("auth")) });
      return c.json({ result: withEffective(r.result, today()), activityId: r.activityId }, 200);
    },
    settingsHook,
  );
}
