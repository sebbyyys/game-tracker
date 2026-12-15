import type { PGlite } from "@electric-sql/pglite";
import journal from "../../server/drizzle/meta/_journal.json";

/** The server's own migration files, bundled as text. */
const files = import.meta.glob("../../server/drizzle/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/**
 * Runs the server's Drizzle migrations in journal order. The applied tags are kept in a small table of our own, so a
 * reload only runs what is new. (Drizzle's own migrator reads the files from disk, which the browser doesn't have.)
 */
export async function runMigrations(client: PGlite): Promise<number> {
  await client.exec(`create table if not exists demo_migrations (tag text primary key, applied_at timestamptz not null default now())`);
  const done = new Set((await client.query<{ tag: string }>(`select tag from demo_migrations`)).rows.map((r) => r.tag));
  let ran = 0;
  for (const entry of journal.entries) {
    if (done.has(entry.tag)) continue;
    const sql = files[`../../server/drizzle/${entry.tag}.sql`];
    if (sql === undefined) throw new Error(`Migration ${entry.tag} is missing from the demo bundle.`);
    const statements = sql
      .split(/-->\s*statement-breakpoint/)
      .map((s) => s.trim())
      .filter(Boolean);
    await client.transaction(async (tx) => {
      for (const s of statements) await tx.exec(s);
      await tx.query(`insert into demo_migrations (tag) values ($1)`, [entry.tag]);
    });
    ran++;
  }
  return ran;
}
