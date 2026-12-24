import { getTableColumns } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import * as schema from "../src/db/schema.ts";
import { backupSchema, exportBackup, restoreBackup } from "../src/backup/json.ts";
import { createGame, endRun, startPlaying } from "../src/services/index.ts";
import { testDb } from "./helpers.ts";

/** Columns a restore leaves out on purpose. Anything else a table has must be accepted by the backup file's checks. */
const LEFT_OUT: Record<string, string[]> = {
  // titleKey is worked out from the title, deleted games are not in a backup, and the art lookup is a cache made again.
  games: ["titleKey", "deletedAt", "artStatus", "artVersion", "artKinds", "artFetched", "enrichedAt", "enrichError"],
};

const SECTIONS: [string, PgTable][] = [
  ["games", schema.games],
  ["playthroughs", schema.playthroughs],
  ["playSessions", schema.playSessions],
  ["runNotes", schema.runNotes],
  ["completions", schema.completions],
  ["achievements", schema.achievements],
  ["lookupItems", schema.lookupItems],
  ["gamePrices", schema.gamePrices],
  ["pricePoints", schema.pricePoints],
  ["steamWishlistItems", schema.steamWishlistItems],
  ["lists", schema.lists],
  ["listItems", schema.listItems],
  ["timeSources", schema.timeSources],
  ["timeLinks", schema.timeLinks],
  ["timeChoices", schema.timeChoices],
];

describe("a restore keeps every column", () => {
  it.each(SECTIONS)("%s", (section, table) => {
    let s = (backupSchema.shape as Record<string, unknown>)[section] as { element?: { shape: object }; unwrap?: () => unknown };
    if (!s.element) s = s.unwrap!() as typeof s;
    const accepted = new Set(Object.keys(s.element!.shape));
    const dropped = Object.keys(getTableColumns(table)).filter((c) => !accepted.has(c) && !LEFT_OUT[section]?.includes(c));
    expect(dropped).toEqual([]);
  });
});

describe("a dropped run", () => {
  it("comes back from a backup with its name, ending and review", async () => {
    const [from, to] = [await testDb(), await testDb()];
    try {
      const today = "2026-12-12";
      const g = (await createGame(from.db, { title: "Zz Run" }, "ui")).result;
      await startPlaying(from.db, g.id, { target: "Main", startedOn: "2026-12-01", today }, "ui");
      await endRun(from.db, g.id, { result: "dropped", endedOn: "2026-12-10", today }, "ui");
      await from.db.update(schema.playthroughs).set({ name: "First try", review: "Not for me" });
      const file = JSON.parse(JSON.stringify(await exportBackup(from.db)));
      await restoreBackup(to.db, file, "ui");
      const [run] = await to.db.select().from(schema.playthroughs);
      expect(run).toMatchObject({ name: "First try", result: "dropped", endedOn: "2026-12-10", review: "Not for me" });

      // A file from before runs had these fields still restores.
      for (const p of file.playthroughs) for (const k of ["name", "result", "endedOn", "review"]) delete p[k];
      await restoreBackup(to.db, file, "ui");
      expect((await to.db.select().from(schema.playthroughs))[0]).toMatchObject({ name: null, result: null, endedOn: null, review: null });
    } finally {
      await from.close();
      await to.close();
    }
  });
});
