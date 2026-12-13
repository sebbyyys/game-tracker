import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema.ts";

export { schema };

/** Drizzle database handle; works for node-postgres (production) and PGlite (tests). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
/** A transaction handle has the same query API as Db. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

/** Migrations live in apps/server/drizzle in dev and next to the bundle (dist/drizzle) in the image. */
export function migrationsFolder(): string {
  if (process.env.MIGRATIONS_DIR) return process.env.MIGRATIONS_DIR;
  const here = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [join(here, "drizzle"), join(here, "../../drizzle"), join(here, "../drizzle")]) {
    if (existsSync(join(candidate, "meta/_journal.json"))) return candidate;
  }
  throw new Error(`Could not find the migrations folder near ${here}. Set MIGRATIONS_DIR.`);
}

export interface DbHandle {
  db: Db;
  close: () => Promise<void>;
  /** Cheap connectivity check for /healthz. */
  ping: () => Promise<void>;
}

/** Errors worth waiting out at startup: Postgres not reachable yet, or still starting up. */
const TRANSIENT_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
  "57P03", // cannot_connect_now: the database system is starting up
]);

export function isTransientDbError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && TRANSIENT_CODES.has(code);
}

/**
 * Retry `ping` while the database is unreachable (e.g. the LXC booted before Postgres, or the bundled
 * container is still initialising). Wrong passwords or a missing database fail at once.
 */
export async function waitForDatabase(
  ping: () => Promise<unknown>,
  { attempts = 30, delayMs = 2000, log = (_: string) => {} } = {},
): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      await ping();
      return;
    } catch (err) {
      if (!isTransientDbError(err) || i >= attempts) throw err;
      log(`Database not reachable yet (${(err as { code: string }).code}), retrying in ${delayMs / 1000}s (${i}/${attempts})…`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

/** Connect to Postgres and run pending migrations. */
export async function connectPostgres(url: string): Promise<DbHandle> {
  const { default: pg } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  // Return DATE columns as plain strings (drizzle mode:"string" relies on this too).
  pg.types.setTypeParser(1082, (v: string) => v);
  const pool = new pg.Pool({ connectionString: url, max: 10, idleTimeoutMillis: 30_000 });
  // An idle client losing its connection (Postgres restarted) must not crash the process; the pool reconnects.
  pool.on("error", (err) => console.error(`[db] idle connection error: ${err.message}`));
  await waitForDatabase(() => pool.query("select 1"), { log: (m) => console.log(`[db] ${m}`) });
  const db = drizzle(pool, { schema }) as unknown as Db;
  await migrate(db as never, { migrationsFolder: migrationsFolder() });
  return {
    db,
    close: () => pool.end(),
    ping: async () => {
      await pool.query("select 1");
    },
  };
}

/** In-process Postgres (PGlite) with migrations applied. Used by tests and `DATABASE_URL=pglite://memory`. */
export async function connectPglite(dataDir?: string): Promise<DbHandle> {
  const { PGlite } = await import("@electric-sql/pglite").catch(() => {
    throw new Error("DATABASE_URL=pglite://… is only for development and tests. Point DATABASE_URL at Postgres: postgres://user:pass@host:5432/db");
  });
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const client = new PGlite(dataDir);
  const db = drizzle(client, { schema }) as unknown as Db;
  await migrate(db as never, { migrationsFolder: migrationsFolder() });
  return {
    db,
    close: () => client.close(),
    ping: async () => {
      await client.query("select 1");
    },
  };
}

export async function connect(url: string): Promise<DbHandle> {
  if (url.startsWith("pglite://")) {
    const path = url.slice("pglite://".length);
    return connectPglite(path === "memory" || path === "" ? undefined : path);
  }
  return connectPostgres(url);
}
