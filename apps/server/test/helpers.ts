import { connectPglite, type DbHandle } from "../src/db/client.ts";

/** Fresh, migrated in-memory Postgres per call. */
export function testDb(): Promise<DbHandle> {
  return connectPglite();
}
