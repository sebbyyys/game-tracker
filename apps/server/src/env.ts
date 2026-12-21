import { z } from "zod";

/**
 * Configuration from environment variables (documented in .env.example).
 * Parsed once at start; invalid config stops the process with a plain message.
 */
const bool = z
  .string()
  .optional()
  .transform((v) => v != null && ["1", "true", "yes", "on"].includes(v.trim().toLowerCase()));

const DB_URL_REQUIRED = "DATABASE_URL is required, e.g. postgres://game_tracker:secret@192.168.1.10:5432/game_tracker";

const envSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(8080),
    HOST: z.string().default("0.0.0.0"),
    TZ: z.string().default("Europe/London"),
    DATA_DIR: z.string().default("/data"),
    DATABASE_URL: z.string({ error: DB_URL_REQUIRED }).min(1, DB_URL_REQUIRED),
    AUTH_MODE: z.enum(["password", "none"]).default("password"),
    /** Creates the first account (only while there are no users). After that, accounts live in the database. */
    APP_USERNAME: z.string().trim().default("admin"),
    APP_PASSWORD: z.string().optional(),
    APP_PASSWORD_HASH: z.string().optional(),
    SESSION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    API_TOKEN: z.string().optional(),
    /** Steam import (Settings → Import): a Steam Web API key and your SteamID64, vanity name or profile link. */
    STEAM_API_KEY: z.string().trim().optional(),
    STEAM_ID: z.string().trim().optional(),
    /** Optional art/wishlist sources; empty means the feature is off. */
    STEAMGRIDDB_API_KEY: z.string().trim().optional(),
    IGDB_CLIENT_ID: z.string().trim().optional(),
    IGDB_CLIENT_SECRET: z.string().trim().optional(),
    ITAD_API_KEY: z.string().trim().optional(),
    GGDEALS_API_KEY: z.string().trim().optional(),
    /** Notifications (price drops, launch days): your ntfy topic and/or Discord webhook. Empty means that channel is off. */
    NTFY_URL: z.string().trim().optional(),
    NTFY_TOKEN: z.string().trim().optional(),
    DISCORD_WEBHOOK_URL: z.string().trim().optional(),
    /** Public address of this app (e.g. https://games.example.com), used to make links in notifications absolute. */
    APP_URL: z.string().trim().optional(),
    /** A Minecraft server's stats folder (world/stats), mounted read-only; its players' play time is read hourly. Empty means off. */
    MC_STATS_DIR: z.string().trim().optional(),
    TRUST_PROXY: bool,
    COOKIE_SECURE: z.enum(["auto", "true", "false"]).default("auto"),
    BASE_PATH: z
      .string()
      .default("")
      .transform((v) => v.trim().replace(/\/+$/, ""))
      .refine((v) => v === "" || /^\/[A-Za-z0-9._~\-/]*$/.test(v), "BASE_PATH must start with / (e.g. /games) or be empty"),
    BACKUP_TIME: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "BACKUP_TIME must be HH:MM")
      .default("03:30"),
    BACKUP_KEEP: z.coerce.number().int().min(1).max(365).default(14),
    STATIC_DIR: z.string().optional(),
    /**
     * on (default): the server looks up Steam art and Backloggd links for new games (the browser never contacts
     * outside sites). off: nothing leaves the server; the app is fully offline.
     */
    ENRICH: z
      .string()
      .default("on")
      .transform((v) => v.trim().toLowerCase())
      .refine((v) => ["on", "off", "true", "false", "1", "0", "yes", "no"].includes(v), "ENRICH must be on or off")
      .transform((v) => ["on", "true", "1", "yes"].includes(v)),
  })
  .superRefine((e, ctx) => {
    if (e.API_TOKEN !== undefined && e.API_TOKEN.length > 0 && e.API_TOKEN.length < 16) {
      ctx.addIssue({ code: "custom", path: ["API_TOKEN"], message: "API_TOKEN must be at least 16 characters (try: openssl rand -hex 32)." });
    }
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: e.TZ });
    } catch {
      ctx.addIssue({ code: "custom", path: ["TZ"], message: `TZ "${e.TZ}" isn't a known time zone, e.g. Europe/London.` });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ""));
  const r = envSchema.safeParse(cleaned);
  if (!r.success) {
    const lines = r.error.issues.map((i) => `  ${i.path.join(".") || "config"}: ${i.message}`);
    throw new Error(`Configuration problem:\n${lines.join("\n")}`);
  }
  return r.data;
}
