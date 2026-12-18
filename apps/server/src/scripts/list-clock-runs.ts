/**
 * Read-only: lists runs (playthroughs) whose clock didn't start at 0, with the game, the clock at the start and the time on the clock.
 * Only reads (connecting applies pending migrations, as on any start). Use it to check old runs that were started on top of earlier time.
 *
 *   DATABASE_URL=postgres://… node apps/server/src/scripts/list-clock-runs.ts
 *   DATABASE_URL=pglite://./.devdb node apps/server/src/scripts/list-clock-runs.ts   (stop the server first: PGlite allows one process)
 */
import { formatDuration } from "@gt/core";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { connect } from "../db/client.ts";
import { games, playthroughs } from "../db/schema.ts";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL (postgres://… or pglite://path).");
  process.exit(1);
}
const handle = await connect(url);
try {
  const rows = await handle.db
    .select({ id: playthroughs.id, title: games.title, active: playthroughs.active, result: playthroughs.result, clock: playthroughs.clockStartMin, played: playthroughs.playedMin, steam: games.steamPlaytimeMin })
    .from(playthroughs)
    .innerJoin(games, eq(games.id, playthroughs.gameId))
    .where(and(gt(playthroughs.clockStartMin, 0), isNull(games.deletedAt)))
    .orderBy(asc(games.title), asc(playthroughs.id));
  console.log(`${rows.length} run${rows.length === 1 ? "" : "s"} with a clock above 0 at the start (read-only, nothing changed):`);
  for (const r of rows) {
    const state = r.active ? "playing" : (r.result ?? "closed");
    console.log(
      `run ${r.id}\t${r.title}\t${state}\tclock at start ${formatDuration(r.clock)}\tplayed ${formatDuration(r.played)}\tthis run ${formatDuration(Math.max(0, r.played - r.clock))}\tsteam ${r.steam == null ? "-" : formatDuration(r.steam)}`,
    );
  }
} finally {
  await handle.close();
}
