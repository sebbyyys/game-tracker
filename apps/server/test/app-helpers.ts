import { createApp } from "../src/app.ts";
import type { Db } from "../src/db/client.ts";
import type { Enricher } from "../src/enrich/enricher.ts";
import type { SteamImporter } from "../src/import/steam.ts";
import { loadEnv, type Env } from "../src/env.ts";
import { testDb } from "./helpers.ts";

export const TEST_TOKEN = "test-token-0123456789abcdef";
export const TEST_PASSWORD = "correct horse battery staple";

/** An app over a fresh PGlite DB with "today" frozen at 2026-12-12. */
export async function testApp(
  overrides: Partial<Record<keyof Env, string>> = {},
  extra: { enricher?: (db: Db, env: Env) => Enricher; steam?: (db: Db, env: Env) => SteamImporter; iconFetch?: (url: string, init?: RequestInit) => Promise<Response>; now?: () => Date } = {},
) {
  const handle = await testDb();
  const env = loadEnv({
    DATABASE_URL: "pglite://memory",
    AUTH_MODE: "password",
    APP_PASSWORD: TEST_PASSWORD,
    API_TOKEN: TEST_TOKEN,
    ...overrides,
  } as NodeJS.ProcessEnv);
  const enricher = extra.enricher?.(handle.db, env);
  const steam = extra.steam?.(handle.db, env);
  const app = createApp({ db: handle.db, env, ping: handle.ping, today: () => "2026-12-12", version: "test", enricher, steam, iconFetch: extra.iconFetch, now: extra.now });
  const base = env.BASE_PATH;
  /** Request as Hermes (bearer token). JSON bodies are stringified. */
  const api = (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    if (!headers.has("authorization")) headers.set("authorization", `Bearer ${TEST_TOKEN}`);
    let body = init.body;
    if (init.json !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(init.json);
    }
    return app.request(`${base}${path}`, { ...init, headers, body });
  };
  return { app, api, db: handle.db, env, enricher, steam, close: handle.close };
}
