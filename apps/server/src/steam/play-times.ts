/**
 * When Steam games were played, from Steam's log on a gaming PC (gt-launchers.py).
 *
 * The log never adds, removes or makes minutes: Steam's totals stay the only source of them. A session only says when
 * newly reported minutes were played (`playParts`), or fills in the time of day of days already logged (`fillHours`).
 *
 * All that is kept is one `meta` value: the sessions of the last two weeks, and the stretches already given to a gain, so
 * no stretch is given out twice. Gains timed by Steam's own last-played time are noted there too, as their session may
 * arrive later; only once a gaming PC has sent something, so there is no value on a server without one. Like the untracked
 * games' value it isn't in backups, and turning Play time from Steam off, a restore or "Start fresh" forgets it.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { addHours, hourTotal, mergeDays, splitPlayByDay, todayIn, type DayMinutes, type HourMinutes } from "@gt/core";
import { record, restoreOp, type ActivitySource, type UndoOp } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import { games, meta, playSessions, playthroughs } from "../db/schema.ts";

export const PLAY_TIMES_KEY = "steam_play_times";
export const MAX_SESSIONS = 1000;
export const MAX_SESSION_MIN = 16 * 60;

const KEEP_MS = 14 * 86_400_000;
const MIN_MS = 60_000;

/** One stretch of play on one Steam app, in milliseconds since 1970. */
export interface Span {
  appId: number;
  start: number;
  end: number;
}

/** One app's sessions for one gain: what was given out before, and what this gain takes. */
export interface KeptPlay {
  appId: number;
  sessions: Span[];
  given: Span[];
  taken: Span[];
}

const Stored = z.object({ appId: z.number().int().positive(), start: z.iso.datetime(), end: z.iso.datetime() });
/** Anything else in the row (damaged, another version) reads as nothing kept. */
const State = z.object({ v: z.literal(1), sessions: z.array(Stored), given: z.array(Stored) });
type State = { sessions: Span[]; given: Span[] };

const toSpan = (s: z.infer<typeof Stored>): Span => ({ appId: s.appId, start: Date.parse(s.start), end: Date.parse(s.end) });
const toStored = (s: Span) => ({ appId: s.appId, start: new Date(s.start).toISOString(), end: new Date(s.end).toISOString() });

/** `stored` is false with no value, or one that doesn't read. */
async function readState(tx: Tx): Promise<State & { stored: boolean }> {
  const [row] = await tx.select({ value: meta.value }).from(meta).where(eq(meta.key, PLAY_TIMES_KEY)).for("update");
  const parsed = State.safeParse(row?.value);
  return parsed.success
    ? { stored: true, sessions: parsed.data.sessions.map(toSpan), given: parsed.data.given.map(toSpan) }
    : { stored: false, sessions: [], given: [] };
}

const writeState = (tx: Tx, state: State) => {
  const value = { v: 1, sessions: state.sessions.map(toStored), given: state.given.map(toStored) };
  return tx.insert(meta).values({ key: PLAY_TIMES_KEY, value }).onConflictDoUpdate({ target: meta.key, set: { value } });
};

export const forgetPlayTimes = async (db: Db | Tx) => void (await db.delete(meta).where(eq(meta.key, PLAY_TIMES_KEY)));

/** Overlapping stretches of one app become one, so a session sent twice counts once. */
export function mergeSpans(spans: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.appId - b.appId || a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && last.appId === s.appId && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

/** The last two weeks, at most 1000, newest first. */
const recent = (spans: Span[], now: Date) =>
  mergeSpans(spans)
    .filter((s) => s.end > now.getTime() - KEEP_MS)
    .sort((a, b) => b.end - a.end)
    .slice(0, MAX_SESSIONS);

/** Keeps the sessions of a report for the syncs to come. Returns the ones new enough to keep. */
export async function keepPlayTimes(db: Db, sessions: Span[], now: Date): Promise<Span[]> {
  const fresh = sessions.filter((s) => s.end > now.getTime() - KEEP_MS);
  if (!fresh.length) return [];
  await db.transaction(async (tx) => {
    // The row must exist to be locked, so two senders can't write over each other.
    await tx.insert(meta).values({ key: PLAY_TIMES_KEY, value: {} }).onConflictDoNothing();
    const had = await readState(tx);
    await writeState(tx, { sessions: recent([...had.sessions, ...fresh], now), given: had.given });
  });
  return fresh;
}

/**
 * The kept sessions for one sync, locked until its transaction ends. `save` writes what the gains used. `of` is undefined
 * when no gaming PC has sent anything, and nothing is noted then.
 */
export async function readPlayBook(tx: Tx) {
  const state = await readState(tx);
  let used = false;
  return {
    of(appId: number): KeptPlay | undefined {
      if (!state.stored) return undefined;
      return { appId, sessions: state.sessions.filter((s) => s.appId === appId), given: state.given.filter((s) => s.appId === appId), taken: [] };
    },
    give(kept: KeptPlay | undefined) {
      if (!kept?.taken.length) return;
      state.given.push(...kept.taken);
      used = true;
    },
    async save(now: Date) {
      if (used) await writeState(tx, { sessions: state.sessions, given: recent(state.given, now) });
    },
  };
}

/** `spans` with `cut` taken out of them, the latest end first. */
function without(spans: Span[], cut: Span[]): Span[] {
  let out = spans;
  for (const c of cut) {
    out = out.flatMap((s) => (c.end <= s.start || c.start >= s.end ? [s] : [{ ...s, end: c.start }, { ...s, start: c.end }].filter((x) => x.end > x.start)));
  }
  return out.sort((a, b) => b.end - a.end);
}

/**
 * When `minutes` newly reported by Steam were played: back from the end of the newest session, through the sessions that
 * ended after `endedAfter` (each in full, up to `to`), less what is given out already. What gets used goes on `kept.taken`.
 * Null when there is nothing in them to use, so the gain goes as it would without sessions.
 */
export function sessionDays(kept: KeptPlay, o: { endedAfter: number; to: number; minutes: number; timeZone: string }) {
  const usable = kept.sessions.filter((s) => s.end > o.endedAfter && s.start < o.to).map((s) => ({ ...s, end: Math.min(s.end, o.to) }));
  let days: DayMinutes[] = [];
  let left = o.minutes;
  for (const s of without(usable, kept.given)) {
    const take = Math.min(left, Math.round((s.end - s.start) / MIN_MS));
    if (take <= 0) continue;
    days = mergeDays(days, splitPlayByDay(new Date(s.end), take, o.timeZone, true));
    kept.taken.push({ appId: s.appId, start: Math.max(s.start, s.end - take * MIN_MS), end: s.end });
    left -= take;
  }
  if (left === o.minutes) return null;
  const newestEnd = Math.max(...usable.map((s) => s.end));
  return { days, minutes: o.minutes - left, newestDay: todayIn(o.timeZone, new Date(newestEnd - 1)) };
}

/** `a` less `b`, hour by hour. */
function hoursLess(a: HourMinutes, b: HourMinutes): HourMinutes {
  return Object.fromEntries(Object.entries(a).flatMap(([h, m]) => (m > (b[h] ?? 0) ? [[h, m - (b[h] ?? 0)]] : [])));
}

/** The same hours shrunk to `minutes` in all, still in whole minutes. */
function shrunk(hours: HourMinutes, minutes: number): HourMinutes {
  const total = hourTotal(hours);
  if (total <= minutes) return hours;
  const parts = Object.entries(hours).map(([h, m]) => ({ h, exact: (m * minutes) / total }));
  let spare = minutes - parts.reduce((n, p) => n + Math.floor(p.exact), 0);
  const out: HourMinutes = {};
  for (const p of parts.sort((a, b) => (b.exact % 1) - (a.exact % 1))) {
    const m = Math.floor(p.exact) + (spare-- > 0 ? 1 : 0);
    if (m > 0) out[p.h] = m;
  }
  return out;
}

/** Sets the time of day on days Steam logged without one, as one change. Minutes, days and everything else stay. */
export async function fillHours(db: Db, sessions: Span[], o: { timeZone: string; source: ActivitySource }): Promise<{ filled: number; activityId: number | null }> {
  // What the log says was played, per app and local day.
  const log = new Map<number, DayMinutes[]>();
  for (const s of mergeSpans(sessions)) {
    const days = splitPlayByDay(new Date(s.end), (s.end - s.start) / MIN_MS, o.timeZone, true);
    log.set(s.appId, mergeDays(log.get(s.appId) ?? [], days));
  }
  const dates = [...new Set([...log.values()].flatMap((days) => days.map((d) => d.date)))];
  if (!dates.length) return { filled: 0, activityId: null };
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ row: playSessions, appId: games.steamAppId })
      .from(playSessions)
      .innerJoin(playthroughs, eq(playthroughs.id, playSessions.playthroughId))
      .innerJoin(games, eq(games.id, playthroughs.gameId))
      .where(and(eq(playSessions.source, "steam"), isNull(games.deletedAt), inArray(games.steamAppId, [...log.keys()]), inArray(playSessions.playedOn, dates)))
      .orderBy(playSessions.id)
      .for("update", { of: playSessions });
    const undo: UndoOp[] = [];
    for (const [appId, days] of log) {
      for (const day of days) {
        const logged = rows.filter((r) => r.appId === appId && r.row.playedOn === day.date).map((r) => r.row);
        const empty = logged.filter((r) => !r.hours);
        if (!empty.length || !day.hours) continue;
        // Hours another run of the game has already aren't given a second time.
        let pool = logged.reduce((left, r) => hoursLess(left, r.hours ?? {}), day.hours);
        pool = shrunk(pool, empty.reduce((n, r) => n + r.minutes, 0));
        for (const row of empty) {
          const hours = addHours(null, pool, row.minutes);
          if (!hours) continue;
          pool = hoursLess(pool, hours);
          undo.push(restoreOp("playSessions", row, { hours }));
          await tx.update(playSessions).set({ hours }).where(eq(playSessions.id, row.id));
        }
      }
    }
    if (!undo.length) return { filled: 0, activityId: null };
    const summary = `Filled in the time of day for ${undo.length} ${undo.length === 1 ? "day" : "days"}`;
    return { filled: undo.length, activityId: await record(tx, { action: "session.timeOfDay", summary, undo, source: o.source }) };
  });
}
