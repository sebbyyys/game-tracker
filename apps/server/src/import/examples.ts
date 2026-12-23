import { eq } from "drizzle-orm";
import { DEFAULT_SETTINGS, planSeedImport } from "@gt/core/server";
import type { Db } from "../db/client.ts";
import { lookupItems, meta, settings } from "../db/schema.ts";
import { recordExamples } from "../services/setup.ts";
import examples from "./examples-data.json" with { type: "json" };
import { applyImportPlan, countGames } from "./write.ts";

/**
 * First-start experience: instead of importing the whole spreadsheet, show a few example games per section,
 * copied verbatim from the user's real export (examples-data.json, same format as seed-data.json).
 * Importing the full seed-data.json later in merge mode folds into these rows without duplicates.
 */

export const EXAMPLES_SEEDED_KEY = "examples_seeded";

/** Insert the default settings row if there is none. */
export async function ensureSettingsRow(db: Db): Promise<void> {
  await db.insert(settings).values({ id: 1, data: DEFAULT_SETTINGS }).onConflictDoNothing({ target: settings.id });
}

async function markSeeded(db: Db): Promise<void> {
  await db
    .insert(meta)
    .values({ key: EXAMPLES_SEEDED_KEY, value: true })
    .onConflictDoUpdate({ target: meta.key, set: { value: true } });
}

/**
 * Seeds the example games once, on an empty database. Returns true when examples were written.
 * Never runs again after the first time (meta.examples_seeded), even if the user deletes every game.
 */
export async function seedExamplesIfEmpty(db: Db): Promise<boolean> {
  await ensureSettingsRow(db);
  const [flag] = await db.select({ key: meta.key }).from(meta).where(eq(meta.key, EXAMPLES_SEEDED_KEY));
  if (flag) return false;
  if ((await countGames(db)) > 0) {
    await markSeeded(db);
    return false;
  }
  const lookupsBefore = (await db.select({ id: lookupItems.id }).from(lookupItems)).map((l) => l.id);
  await applyImportPlan(db, planSeedImport(examples), {
    mode: "merge",
    includeSettings: true,
    source: "examples",
    label: "example games",
  });
  await recordExamples(db, lookupsBefore);
  await markSeeded(db);
  return true;
}
