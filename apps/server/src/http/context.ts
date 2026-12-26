import type { Db } from "../db/client.ts";
import type { Enricher } from "../enrich/enricher.ts";
import type { Env } from "../env.ts";
import type { SteamImporter } from "../import/steam.ts";
import type { Notifier } from "../notify/notifier.ts";
import type { Wishlist } from "../wishlist/index.ts";

/** Everything a request handler needs. Built once in main.ts (or per test). */
export interface AppDeps {
  db: Db;
  env: Env;
  /** Connectivity check for /healthz. */
  ping: () => Promise<void>;
  /** Today's date (yyyy-mm-dd) in the configured time zone. Injected so tests can freeze it. */
  today: () => string;
  /** Write a backup file now (Settings → "Back up now"); returns the file name or null. */
  backupNow?: () => Promise<string | null>;
  /** Writes the safety backup before "Start fresh" (file name given); tests inject a failing one. Default: the gzipped JSON backup writer. */
  resetBackupWriter?: (dir: string, fileName: string) => Promise<string>;
  /** Background art + link lookup; absent when ENRICH=off (and in most tests). */
  enricher?: Enricher;
  /** Steam import; absent unless STEAM_API_KEY and STEAM_ID are set. */
  steam?: SteamImporter;
  /** Wishlist search + price tracking; absent in most tests (routes then answer 503). */
  wishlist?: Wishlist;
  /** Fetch used for Steam achievement icons (tests inject a fake; default is the global fetch). */
  iconFetch?: (url: string, init?: RequestInit) => Promise<Response>;
  /** Sends notifications and keeps the inbox; createApp builds one from the env when none is given (tests). */
  notifier?: Notifier;
  /** The current time; injected so tests can control it. Default: new Date(). */
  now?: () => Date;
  /** App version, shown in /healthz and the UI footer. */
  version: string;
}

export interface AuthInfo {
  /** How this request was authenticated. "readonly" is a read-only API token. */
  via: "none" | "session" | "token" | "readonly";
  sessionId?: string;
  /** The account this request acts as (the first admin for the API_TOKEN and AUTH_MODE=none; a read-only token's maker). */
  userId?: number;
}

export type AppEnv = {
  Variables: {
    deps: AppDeps;
    auth: AuthInfo;
  };
};

/** Activity-log source for a request: "api" for bearer-token clients (Hermes), "ui" otherwise. */
export const sourceOf = (auth: AuthInfo): string => (auth.via === "token" || auth.via === "readonly" ? "api" : "ui");
