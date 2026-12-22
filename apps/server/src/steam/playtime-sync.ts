/**
 * Steam play time → tracker.
 *
 * One GetOwnedGames call per run (hourly). For every tracked game with a Steam app the cache columns (steam_playtime_min,
 * steam_last_played_on/at, steam_playtime_synced_at) are refreshed; the first time a game is seen that is the baseline and
 * nothing else happens. Later, a gain:
 *  - playing: the minutes are split across the local days they were played (the play ends at Steam's last-played time when
 *    that is new, else now) and added to that day's single Steam row of the active playthrough;
 *  - backlog and owned, gain of 10 minutes or more: started right away ("auto", with the same per-day rows), or offered as
 *    a suggestion ("ask"); nothing when "off";
 *  - completed: cache only.
 * A game whose time comes from another source (time/counting.ts) only has the cache refreshed.
 * A tracked game that isn't marked owned but shows up in the Steam library becomes owned.
 * Everything a run changes (apart from the cache) is one undoable activity, "steam.playtime". The first run after local
 * midnight also writes one plain note ("steam.daily", no undo) listing yesterday's Steam time per game.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { addDays, formatDuration, splitPlayByDay, todayIn, type Settings } from "@gt/core";
import { record, restoreOp, type UndoOp } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import { activity, games, playSessions, playthroughs } from "../db/schema.ts";
import type { OwnedGame } from "../import/steam.ts";
import { getSettings } from "../services/settings.ts";
import { applyGain } from "../time/apply.ts";
import { countingFor, noteSteamTakeover, notYetCounted, sinceSwitch } from "../time/counting.ts";
import { addSteamDays } from "./steam-days.ts";

export { addSteamDays };

export const MIN_DELTA_MIN = 10;

/** When the minutes gained since the last read were played: Steam's last-played time if it is new, else now. */
export const playEnd = (lastPlayedAt: Date | null | undefined, previousSync: Date | null, now: Date): Date =>
  lastPlayedAt && lastPlayedAt <= now && (!previousSync || lastPlayedAt > previousSync) ? lastPlayedAt : now;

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
    const steamOn = mode !== "off";
    const readNow = new Map(rows.flatMap((g) => (byApp.has(g.steamAppId!) ? [[g.id, byApp.get(g.steamAppId!)!.playtimeMin] as const] : [])));
    const counting = await countingFor(tx, rows.map((g) => g.id), steamOn, readNow);
    const firstTime: number[] = [];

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
      const c = counting.get(g.id);
      const counts = !c || c.counting === null || c.counting === "steam";
      const wouldAct = counts && mode !== "off" && (g.status === "playing" || g.status === "completed" || (g.status === "backlog" && owned));
      // Playing games take every gain; the 10-minute hold is only for the backlog / completed suggestion and auto-start.
      const hold = wouldAct && g.status !== "playing" && gain > 0 && gain < MIN_DELTA_MIN;
      await tx
        .update(games)
        .set({
          ...(hold ? {} : { steamPlaytimeMin: o.playtimeMin }),
          steamLastPlayedOn: o.lastPlayedOn,
          steamLastPlayedAt: o.lastPlayedAt ?? null,
          steamPlaytimeSyncedAt: opts.now,
        })
        .where(eq(games.id, g.id));

      if (!hold && o.playtimeMin > 0 && (g.steamPlaytimeMin ?? 0) <= 0) firstTime.push(g.id);
      if (g.steamPlaytimeMin == null) continue; // first time seen: baseline only
      if (o.playtimeMin <= g.steamPlaytimeMin || mode === "off" || !counts) continue;
      let delta = sinceSwitch(o.playtimeMin - g.steamPlaytimeMin, opts.now, c?.since ?? null);
      let parts = splitPlayByDay(playEnd(o.lastPlayedAt, g.steamPlaytimeSyncedAt, opts.now), delta, opts.timeZone);
      if (g.steamPlaytimeMin === 0) {
        // Steam's first time for this game: another source may have added the same play already.
        parts = await notYetCounted(tx, g.id, parts, "steam");
        delta = parts.reduce((n, p) => n + p.minutes, 0);
      }
      if (delta <= 0) continue;

      const r = await applyGain(
        tx,
        { game: g, source: "steam", label: "Steam", delta, parts, mode, today, now: opts.now, timeZone: opts.timeZone, beforeMin: g.steamPlaytimeMin, totalMin: o.playtimeMin, backlogOk: owned, minDelta: MIN_DELTA_MIN },
        undo,
      );
      if (r === "session") out.sessions++;
      else if (r === "started") out.started++;
      else if (r === "suggested") out.suggested++;
      if (r === "session" || r === "started") addedMin += delta;
    }

    await noteSteamTakeover(tx, firstTime, { steamOn, actor: opts.source ?? "system" });

    if (out.sessions) notes.push(`${out.sessions} ${out.sessions === 1 ? "session" : "sessions"} added`);
    if (out.started) notes.push(`${out.started} ${out.started === 1 ? "game" : "games"} started`);
    if (out.nowOwned) notes.push(`${out.nowOwned} now owned`);
    if (undo.length) {
      const time = addedMin ? ` (${formatDuration(addedMin)})` : "";
      out.activityId = await record(tx, { action: "steam.playtime", summary: `Steam play time: ${notes.join(", ")}${time}`, undo, source: opts.source ?? "system" });
    }
    await writeDailyNote(tx, today, opts.now, opts.source ?? "system");
    return out;
  });
}

const DAY_LABEL = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");

/**
 * One plain note for yesterday's Steam time ("Tue 16 Dec: Hades 8h 46m, Balatro 1h 10m"), written on the first run after
 * local midnight and never twice for the same day. It has no undo (the minutes are already part of the hourly entries).
 */
async function writeDailyNote(tx: Tx, today: string, now: Date, source: string): Promise<void> {
  const day = addDays(today, -1);
  const prefix = `${DAY_LABEL(day)}: `;
  const [done] = await tx
    .select({ id: activity.id })
    .from(activity)
    .where(and(eq(activity.action, "steam.daily"), sql`${activity.summary} like ${prefix + "%"}`, sql`${activity.at} > ${new Date(now.getTime() - 60 * 86_400_000)}`))
    .limit(1);
  if (done) return;
  const rows = await tx
    .select({ title: games.title, minutes: sql<number>`sum(${playSessions.minutes})::int` })
    .from(playSessions)
    .innerJoin(playthroughs, eq(playthroughs.id, playSessions.playthroughId))
    .innerJoin(games, eq(games.id, playthroughs.gameId))
    .where(and(eq(playSessions.source, "steam"), eq(playSessions.playedOn, day), isNull(games.deletedAt)))
    .groupBy(games.id, games.title)
    .orderBy(sql`sum(${playSessions.minutes}) desc`, games.title);
  const list = rows.filter((r) => r.minutes > 0);
  if (!list.length) return;
  await record(tx, { action: "steam.daily", summary: `${prefix}${list.map((r) => `${r.title} ${formatDuration(r.minutes)}`).join(", ")}`, undo: null, source });
}
