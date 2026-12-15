/**
 * Steam play time → tracker.
 *
 * One GetOwnedGames call per run. For every tracked game with a Steam app the cache columns (steam_playtime_min,
 * steam_last_played_on, steam_playtime_synced_at) are refreshed; the first time a game is seen that is the baseline and
 * nothing else happens. Later, a gain of 10 minutes or more:
 *  - playing: a play session of that length is added to the active playthrough, dated Steam's last-played day;
 *  - backlog and owned: started right away ("auto"), or offered as a suggestion ("ask"); nothing when "off";
 *  - completed: cache only.
 * A tracked game that isn't marked owned but shows up in the Steam library becomes owned.
 * Everything a run changes (apart from the cache) is one undoable activity, "steam.playtime".
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { formatDuration, todayIn, type Settings } from "@gt/core";
import { record, restoreOp, type UndoOp } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { games, playSessions, playthroughs } from "../db/schema.ts";
import type { OwnedGame } from "../import/steam.ts";
import { getSettings } from "../services/settings.ts";
import { suggestStartPlaying } from "./suggestions.ts";

export const MIN_DELTA_MIN = 10;

export interface PlaytimeRunResult {
  games: number;
  sessions: number;
  started: number;
  suggested: number;
  nowOwned: number;
  activityId: number | null;
}

export async function syncPlaytime(
  db: Db,
  owned: OwnedGame[],
  opts: { timeZone: string; now: Date; source?: string },
): Promise<PlaytimeRunResult> {
  const out: PlaytimeRunResult = { games: 0, sessions: 0, started: 0, suggested: 0, nowOwned: 0, activityId: null };
  const byApp = new Map(owned.map((o) => [o.appId, o]));
  const today = todayIn(opts.timeZone, opts.now);
  return db.transaction(async (tx) => {
    const settings: Settings = await getSettings(tx);
    const mode = settings.steam.playtimeSync;
    const rows = await tx
      .select()
      .from(games)
      .where(and(isNull(games.deletedAt), sql`${games.steamAppId} is not null`))
      .orderBy(games.id)
      .for("update");
    const undo: UndoOp[] = [];
    const notes: string[] = [];
    let addedMin = 0;

    for (const g of rows) {
      const o = byApp.get(g.steamAppId!);
      if (!o) continue;
      out.games++;
      let owned = g.owned;

      // Owned detection: it's in your Steam library now.
      if (!g.owned) {
        undo.push(restoreOp("games", g, { owned: true }));
        await tx.update(games).set({ owned: true }).where(eq(games.id, g.id));
        owned = true;
        out.nowOwned++;
      }

      // The cache is refreshed whatever else happens (no activity of its own). When a small gain (under 10 minutes)
      // would act on this game, the minutes baseline stays put so they add up to 10 over later runs.
      const gain = g.steamPlaytimeMin == null ? 0 : o.playtimeMin - g.steamPlaytimeMin;
      const wouldAct = mode !== "off" && (g.status === "playing" || (g.status === "backlog" && owned));
      const hold = wouldAct && gain > 0 && gain < MIN_DELTA_MIN;
      await tx
        .update(games)
        .set({ ...(hold ? {} : { steamPlaytimeMin: o.playtimeMin }), steamLastPlayedOn: o.lastPlayedOn, steamPlaytimeSyncedAt: opts.now })
        .where(eq(games.id, g.id));

      if (g.steamPlaytimeMin == null) continue; // first time seen: baseline only
      const delta = o.playtimeMin - g.steamPlaytimeMin;
      if (delta < MIN_DELTA_MIN || mode === "off") continue;

      if (g.status === "playing") {
        const [pt] = await tx.select().from(playthroughs).where(and(eq(playthroughs.gameId, g.id), eq(playthroughs.active, true))).for("update");
        if (!pt) continue;
        const playedOn = o.lastPlayedOn ?? today;
        const [s] = await tx.insert(playSessions).values({ playthroughId: pt.id, playedOn, minutes: delta, note: "From Steam" }).returning({ id: playSessions.id });
        undo.push({ op: "delete", table: "playSessions", id: s!.id });
        const lastPlayedOn = pt.lastPlayedOn && pt.lastPlayedOn > playedOn ? pt.lastPlayedOn : playedOn;
        const changes = { playedMin: pt.playedMin + delta, lastPlayedOn };
        undo.push(restoreOp("playthroughs", pt, changes));
        await tx.update(playthroughs).set(changes).where(eq(playthroughs.id, pt.id));
        out.sessions++;
        addedMin += delta;
      } else if (g.status === "backlog" && owned) {
        if (mode === "auto") {
          const statusChangedAt = opts.now;
          undo.push(restoreOp("games", g, { status: "playing", statusChangedAt }));
          await tx.update(games).set({ status: "playing", statusChangedAt }).where(eq(games.id, g.id));
          const [stray] = await tx.select().from(playthroughs).where(and(eq(playthroughs.gameId, g.id), eq(playthroughs.active, true))).for("update");
          if (stray) {
            undo.push(restoreOp("playthroughs", stray, { active: false }));
            await tx.update(playthroughs).set({ active: false }).where(eq(playthroughs.id, stray.id));
          }
          const [pt] = await tx
            .insert(playthroughs)
            .values({ gameId: g.id, active: true, target: "Main", startedOn: today, clockStartMin: delta, playedMin: delta, lastPlayedOn: o.lastPlayedOn })
            .returning({ id: playthroughs.id });
          undo.push({ op: "delete", table: "playthroughs", id: pt!.id });
          out.started++;
          addedMin += delta;
        } else {
          const r = await suggestStartPlaying(tx, g, { delta, steamPlaytimeMin: o.playtimeMin }, { now: opts.now, timeZone: opts.timeZone });
          if (r === "created") out.suggested++;
        }
      }
    }

    if (out.sessions) notes.push(`${out.sessions} ${out.sessions === 1 ? "session" : "sessions"} added`);
    if (out.started) notes.push(`${out.started} ${out.started === 1 ? "game" : "games"} started`);
    if (out.nowOwned) notes.push(`${out.nowOwned} now owned`);
    if (undo.length) {
      const time = addedMin ? ` (${formatDuration(addedMin)})` : "";
      out.activityId = await record(tx, { action: "steam.playtime", summary: `Steam play time: ${notes.join(", ")}${time}`, undo, source: opts.source ?? "system" });
    }
    return out;
  });
}
