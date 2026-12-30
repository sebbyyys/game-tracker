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
 * A tracked game that isn't marked owned but shows up in the Steam library becomes owned, dated by `gotFromWishlist`.
 * Everything a run changes (apart from the cache) is one undoable activity, "steam.playtime". The first run after local
 * midnight also writes one plain note ("steam.daily", no undo) listing yesterday's Steam time per game.
 *
 * `only` limits a run to one game ("Sync Steam" on a game): no other game is touched and no daily note is written.
 *
 * A playing game that still has a "start playing" suggestion was started without the time waiting in it: that time goes on
 * its run once (see `repairStart`), as an undoable change of its own.
 *
 * A game marked complete while a run was on its way (`completionsBefore`, the newest completion when the run was asked
 * for) was played before the finish: the time goes on the run just finished instead of asking to start again.
 *
 * Sessions read from Steam's log on a gaming PC (play-times.ts), when there are any, say when a gain was played.
 */
import { and, desc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { addDays, daysBetween, formatDuration, lifetimeMin, mergeDays, runTime, splitPlayByDay, todayIn, type DayMinutes, type Settings, type Suggestion } from "@gt/core";
import { record, restoreOp, type UndoOp } from "../activity.ts";
import { inBrackets, wishlistedSince } from "../services/edit-words.ts";
import { firstPlayed } from "../import/steam-licences.ts";
import { gotFromWishlist } from "../services/games.ts";
import { followRunHours } from "../services/lifecycle.ts";
import type { Db, Tx } from "../db/client.ts";
import { activity, completions, games, playSessions, playthroughs, suggestions } from "../db/schema.ts";
import type { OwnedGame } from "../import/steam.ts";
import { getSettings } from "../services/settings.ts";
import { openWaiting, resolveWaiting, type Waiting } from "../services/waiting.ts";
import { applyGain } from "../time/apply.ts";
import { countingFor, noteSteamTakeover, notYetCounted, sinceSwitch } from "../time/counting.ts";
import { forgetPlayTimes, readPlayBook, sessionDays, type KeptPlay } from "./play-times.ts";
import { addSteamDays } from "./steam-days.ts";

export { addSteamDays };

export const MIN_DELTA_MIN = 10;

/** The time of day of a gain is only known after a short gap: after a longer one it may be from several sittings. */
const TIMED_GAP_MS = 3 * 3600_000;
const TIMED_MAX_MIN = 16 * 60;
/**
 * Steam may count a session only once the game closes, or later, while every read in between moves "the last read" on.
 * So a session that ended after this long before the last read may still be waiting for its minutes, all of it.
 */
const SESSION_SLACK_MS = 45 * 60_000;
/** A rest this small beside the sessions is rounding, not other play. */
const ROUNDING_MIN = 5;

/** When the minutes gained since the last read were played: Steam's last-played time if it is new, else now. */
export const playEnd = (lastPlayedAt: Date | null | undefined, previousSync: Date | null, now: Date): Date =>
  lastPlayedAt && lastPlayedAt <= now && (!previousSync || lastPlayedAt > previousSync) ? lastPlayedAt : now;

/** The days (and hours, when they are known) the minutes gained since the last read were played on. */
export function playParts(o: { lastPlayedAt?: Date | null; previousRead: Date | null; now: Date; delta: number; fullGain: number; timeZone: string; kept?: KeptPlay }): DayMinutes[] {
  const end = playEnd(o.lastPlayedAt, o.previousRead, o.now);
  const logged = o.kept && o.previousRead && sessionDays(o.kept, { endedAfter: o.previousRead.getTime() - SESSION_SLACK_MS, to: o.now.getTime(), minutes: o.delta, timeZone: o.timeZone });
  if (logged) {
    const rest = o.delta - logged.minutes;
    // What the sessions don't cover (another device, no log) goes as it would without them, its time of day unknown.
    const other = rest > 0 && rest <= ROUNDING_MIN ? [{ date: logged.newestDay, minutes: rest }] : splitPlayByDay(end, rest, o.timeZone);
    return mergeDays(logged.days, other);
  }
  // Steam's own last-played time, new since a recent read, and the whole gain (none of it cut off at a switch).
  const timed =
    end === o.lastPlayedAt &&
    o.previousRead !== null &&
    o.now.getTime() - o.previousRead.getTime() <= TIMED_GAP_MS &&
    o.delta === o.fullGain &&
    o.delta <= TIMED_MAX_MIN;
  // Noted as given out, so a session that arrives later doesn't use this stretch again.
  if (timed && o.kept) o.kept.taken.push({ appId: o.kept.appId, start: end.getTime() - o.delta * 60_000, end: end.getTime() });
  return splitPlayByDay(end, o.delta, o.timeZone, timed);
}

export interface PlaytimeRunResult {
  games: number;
  sessions: number;
  started: number;
  suggested: number;
  nowOwned: number;
  /** Minutes put on a run: added to it, or the run just started. */
  addedMin: number;
  /** Why new time wasn't applied (one-game runs), or "finished" when it went to a run just completed. */
  note: "off" | "other-source" | "finished" | null;
  activityId: number | null;
  /** One change per game that got the time waiting from before it was started. */
  repairActivityIds: number[];
}

export async function syncPlaytime(
  db: Db,
  owned: OwnedGame[],
  opts: { timeZone: string; now: Date; source?: string; only?: { gameId: number }; completionsBefore?: number },
): Promise<PlaytimeRunResult> {
  const out: PlaytimeRunResult = { games: 0, sessions: 0, started: 0, suggested: 0, nowOwned: 0, addedMin: 0, note: null, activityId: null, repairActivityIds: [] };
  const only = opts.only;
  const byApp = new Map(owned.map((o) => [o.appId, o]));
  const today = todayIn(opts.timeZone, opts.now);
  return db.transaction(async (tx) => {
    const settings: Settings = await getSettings(tx);
    const mode = settings.steam.playtimeSync;
    const rows = await tx
      .select()
      .from(games)
      .where(and(isNull(games.deletedAt), sql`${games.steamAppId} is not null`, only ? eq(games.id, only.gameId) : undefined))
      .orderBy(games.id)
      .for("update");
    // Off: what a gaming PC sent goes too.
    if (mode === "off") await forgetPlayTimes(tx);
    const play = await readPlayBook(tx);
    const undo: UndoOp[] = [];
    const notes: string[] = [];
    const wished: string[] = [];
    const steamOn = mode !== "off";
    const readNow = new Map(rows.flatMap((g) => (byApp.has(g.steamAppId!) ? [[g.id, byApp.get(g.steamAppId!)!.playtimeMin] as const] : [])));
    const counting = await countingFor(tx, rows.map((g) => g.id), steamOn, readNow);
    const firstTime: number[] = [];
    const played = await firstPlayed(tx, rows.filter((g) => !g.owned && byApp.has(g.steamAppId!)).map((g) => g.id));
    for (const g of rows) {
      const o = byApp.get(g.steamAppId!);
      if (!o) continue;
      out.games++;
      let owned = g.owned;

      // Owned detection: it's in your Steam library now.
      if (!g.owned) {
        const changes: Partial<typeof games.$inferSelect> = { owned: true };
        gotFromWishlist(g, changes, today, played.get(g.id));
        const since = wishlistedSince(g, changes);
        if (since) wished.push(`${g.title}, ${since}`);
        undo.push(restoreOp("games", g, changes));
        await tx.update(games).set(changes).where(eq(games.id, g.id));
        owned = true;
        out.nowOwned++;
      }

      // The cache is refreshed whatever else happens (no activity of its own). When a small gain (under 10 minutes)
      // would act on this game, the minutes baseline stays put so they add up to 10 over later runs.
      const gain = g.steamPlaytimeMin == null ? 0 : o.playtimeMin - g.steamPlaytimeMin;
      const c = counting.get(g.id);
      const counts = !c || c.counting === null || c.counting === "steam";
      const [finished] =
        opts.completionsBefore !== undefined && g.status === "completed"
          ? await tx.select().from(completions).where(and(eq(completions.gameId, g.id), gt(completions.id, opts.completionsBefore))).orderBy(desc(completions.id)).limit(1)
          : [];
      const wouldAct = counts && mode !== "off" && (g.status === "playing" || g.status === "completed" || (g.status === "backlog" && owned));
      // Playing games take every gain; the 10-minute hold is only for the backlog / completed suggestion and auto-start.
      const hold = !finished && wouldAct && g.status !== "playing" && gain > 0 && gain < MIN_DELTA_MIN;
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
      if (only && gain > 0 && (mode === "off" || !counts)) out.note = mode === "off" ? "off" : "other-source";
      if (o.playtimeMin <= g.steamPlaytimeMin || mode === "off" || !counts) continue;
      let delta = sinceSwitch(o.playtimeMin - g.steamPlaytimeMin, opts.now, c?.since ?? null);
      const kept = play.of(g.steamAppId!);
      let parts = playParts({ lastPlayedAt: o.lastPlayedAt, previousRead: g.steamPlaytimeSyncedAt, now: opts.now, delta, fullGain: o.playtimeMin - g.steamPlaytimeMin, timeZone: opts.timeZone, kept });
      // A held gain comes round again, so its stretch of the sessions stays free for then.
      if (!hold) play.give(kept);
      if (g.steamPlaytimeMin === 0) {
        // Steam's first time for this game: another source may have added the same play already.
        parts = await notYetCounted(tx, g.id, parts, "steam");
        delta = parts.reduce((n, p) => n + p.minutes, 0);
      }
      if (delta <= 0) continue;

      if (finished) {
        if (await addToFinishedRun(tx, g, finished, parts, delta, o.playtimeMin)) {
          out.addedMin += delta;
          out.note = "finished";
          // No undo, so taking the completion back keeps this time on the reopened run.
          await record(tx, { action: "steam.playtime", summary: `Steam play time for ${g.title}: ${formatDuration(delta)} added to the run just finished`, undo: null, source: opts.source ?? "system" });
        }
        continue;
      }

      const r = await applyGain(
        tx,
        { game: g, source: "steam", label: "Steam", delta, parts, mode, today, now: opts.now, timeZone: opts.timeZone, beforeMin: g.steamPlaytimeMin, totalMin: o.playtimeMin, backlogOk: owned, minDelta: MIN_DELTA_MIN },
        undo,
      );
      if (r === "session") out.sessions++;
      else if (r === "started") out.started++;
      else if (r === "suggested") out.suggested++;
      if (r === "session" || r === "started") out.addedMin += delta;
    }

    await play.save(opts.now);
    await noteSteamTakeover(tx, firstTime, { steamOn, actor: opts.source ?? "system" });

    if (out.sessions) notes.push(`${out.sessions} ${out.sessions === 1 ? "session" : "sessions"} added`);
    if (out.started) notes.push(`${out.started} ${out.started === 1 ? "game" : "games"} started`);
    if (out.nowOwned) notes.push(`${out.nowOwned} now owned${inBrackets(wished.join("; "))}`);
    if (undo.length) {
      const time = out.addedMin && out.note !== "finished" ? ` (${formatDuration(out.addedMin)})` : "";
      const what = only && rows[0] ? ` for ${rows[0].title}` : "";
      out.activityId = await record(tx, { action: "steam.playtime", summary: `Steam play time${what}: ${notes.join(", ")}${time}`, undo, source: opts.source ?? "system" });
    }
    // After the new time, each as a change of its own, so each can be undone on its own.
    for (const g of rows) {
      const from = counting.get(g.id)?.counting ?? "steam";
      if (mode === "off" || from !== "steam" || g.status !== "playing" || !byApp.has(g.steamAppId!)) continue;
      const done = await repairStart(tx, g, today, opts.source ?? "system");
      if (!done) continue;
      out.addedMin += done.minutes;
      out.repairActivityIds.push(done.activityId);
    }
    if (!only) await writeDailyNote(tx, today, opts.now, opts.source ?? "system");
    return out;
  });
}

/** A waiting suggestion may only repair a run started at most this many days after its last day. */
const REPAIR_DAYS = 14;

/**
 * A playing game whose Steam time is still waiting was started without it. It belongs on the active run when that run was
 * made after the time was first seen and started within two weeks of the last day of it. A day you or another tracker
 * logged on the run is left out, so nothing is counted twice; a Steam row there is time seen after the waiting time, so
 * the two add up. A run whose clock was set to the total including this time (a replay, or the first run of a game
 * played before) has it taken out of the clock; otherwise it is added to the run. The suggestion is resolved; null when no time was added.
 */
async function repairStart(tx: Tx, game: typeof games.$inferSelect, today: string, source: string): Promise<{ minutes: number; activityId: number } | null> {
  const waiting = await openWaiting(tx, game.id, today);
  const payload = waiting?.row.payload as Suggestion["payload"] | undefined;
  if (!waiting || waiting.src.source !== "steam" || !payload?.days?.length || payload.repaired) return null;
  const [pt] = await tx.select().from(playthroughs).where(and(eq(playthroughs.gameId, game.id), eq(playthroughs.active, true))).for("update");
  if (!pt?.startedOn || pt.createdAt <= waiting.row.createdAt) return null;
  if (daysBetween(waiting.days[waiting.days.length - 1]!.date, pt.startedOn) > REPAIR_DAYS) return null;
  const logged = new Set(
    (await tx.select({ day: playSessions.playedOn }).from(playSessions).where(and(eq(playSessions.playthroughId, pt.id), ne(playSessions.source, "steam")))).map((r) => r.day),
  );
  const days = waiting.days.filter((d) => !logged.has(d.date));
  // Kept when the change is undone (the offer opens again, but no later sync adds the time by itself).
  await tx.update(suggestions).set({ payload: { ...payload, repaired: true } }).where(eq(suggestions.id, waiting.row.id));
  const undo: UndoOp[] = [];
  await resolveWaiting(tx, waiting, "accepted", undo);
  const minutes = days.reduce((n, d) => n + d.minutes, 0);
  if (!minutes) return null;
  const runs = await tx.select().from(playthroughs).where(eq(playthroughs.gameId, game.id));
  const done = await tx.select().from(completions).where(eq(completions.gameId, game.id));
  const withIt = lifetimeMin(
    { steamPlaytimeMin: payload.steamPlaytimeMin ?? waiting.beforeMin + waiting.minutes },
    runs.filter((x) => x.id !== pt.id),
    done,
  );
  const inClock = pt.clockStartMin === withIt;
  const latest = days[days.length - 1]!.date;
  const changes = {
    ...(inClock ? { clockStartMin: Math.max(0, pt.clockStartMin - minutes) } : { playedMin: pt.playedMin + minutes }),
    lastPlayedOn: pt.lastPlayedOn && pt.lastPlayedOn > latest ? pt.lastPlayedOn : latest,
  };
  undo.push(restoreOp("playthroughs", pt, changes));
  await tx.update(playthroughs).set(changes).where(eq(playthroughs.id, pt.id));
  await addSteamDays(tx, pt.id, days, undo, waiting.src);
  const activityId = await record(tx, { action: "steam.playtime", summary: `Steam play time for ${game.title}: ${formatDuration(minutes)} from before you started it`, undo, source });
  return { minutes, activityId };
}

/**
 * Time played before a game was marked complete but read after it: onto the run just finished, and onto the completion's
 * hours when they are still the ones the app filled in (hours you typed yourself stay). False when the completion has no
 * run (finished without tracking); Steam's total is kept on the game either way.
 */
async function addToFinishedRun(
  tx: Tx,
  game: typeof games.$inferSelect,
  done: typeof completions.$inferSelect,
  parts: DayMinutes[],
  delta: number,
  totalMin: number,
): Promise<boolean> {
  if (done.playthroughId === null) return false;
  const [pt] = await tx.select().from(playthroughs).where(eq(playthroughs.id, done.playthroughId)).for("update");
  if (!pt) return false;
  const latest = parts[parts.length - 1]!.date;
  const after = { playedMin: pt.playedMin + delta, lastPlayedOn: pt.lastPlayedOn && pt.lastPlayedOn > latest ? pt.lastPlayedOn : latest };
  await addSteamDays(tx, pt.id, parts, [], { source: "steam", label: "Steam" });
  await tx.update(playthroughs).set(after).where(eq(playthroughs.id, pt.id));
  // No undo: this time stays when the completion is taken back.
  await followRunHours(tx, { game, pt, done, playedMin: after.playedMin, steamMin: totalMin }, []);
  return true;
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
