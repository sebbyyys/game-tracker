/**
 * Play time on Steam games that aren't in the tracker.
 *
 * The sync reads the whole library anyway. For every app the tracker doesn't have, its last total is kept, and a later
 * gain of 10 minutes or more waits here (with its days) until you add the game, say "Not now" (quiet for 30 days) or
 * "Never for this game" (the wishlist's ignore list, with Undo). Nothing is ever added by itself.
 *
 * All of it is one `meta` value. It isn't in backups, and a restore or "Start fresh" forgets it: the next sync then sees
 * every game for the first time, so old totals can't turn into play time.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { formatDuration, mergeDays, PLAYED_BEFORE_MIN, titleKey, type DayMinutes, type Game } from "@gt/core";
import { record, toJsonRow, type ActivitySource, type UndoOp } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import { games, meta, steamWishlistItems as wishlist } from "../db/schema.ts";
import { rankTitle } from "../enrich/match.ts";
import type { OwnedGame } from "../import/steam.ts";
import { ConflictError } from "../services/errors.ts";
import { insertGame } from "../services/games.ts";
import { startFromSteam } from "../services/lifecycle.ts";
import { getSettings } from "../services/settings.ts";
import { readPlayBook } from "./play-times.ts";
import { MIN_DELTA_MIN, playParts } from "./playtime-sync.ts";
import { DISMISS_DAYS } from "./suggestions.ts";

export const UNTRACKED_KEY = "steam_untracked";

const DAY_MS = 86_400_000;
/** A game Steam says was last played this long before the previous read gained nothing new. */
const STALE_MS = 14 * DAY_MS;
/** How far Steam's total may run over the time that passed and still be all new. */
const NEW_SLACK_MIN = 5;

const Minutes = z.number().int().nonnegative();
const Waiting = z.object({
  name: z.string(),
  /** Played and not added yet. */
  minutes: Minutes.positive(),
  /** Steam's total, those minutes included. */
  total: Minutes,
  days: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), minutes: Minutes, hours: z.record(z.string(), z.number()).optional() })).min(1),
  lastPlayedOn: z.string().nullable(),
  lastPlayedAt: z.iso.datetime().nullable(),
  /** Set once the game is in the tracker or on the never list; the offer is kept a day more, so Undo brings it back. */
  trackedAt: z.iso.datetime().optional(),
});
/** Anything else in the row (damaged, another version) reads as nothing kept. */
const State = z.object({
  v: z.literal(1),
  readAt: z.iso.datetime(),
  totals: z.record(z.string(), Minutes),
  waiting: z.record(z.string(), Waiting),
  quiet: z.record(z.string(), z.iso.datetime()),
});
type State = z.infer<typeof State>;
type Waiting = z.infer<typeof Waiting>;

async function readState(db: Db | Tx, lock = false): Promise<State | null> {
  const q = db.select({ value: meta.value }).from(meta).where(eq(meta.key, UNTRACKED_KEY));
  const [row] = await (lock ? q.for("update") : q);
  const parsed = State.safeParse(row?.value);
  return parsed.success ? parsed.data : null;
}

const writeState = (db: Tx, value: State) => db.insert(meta).values({ key: UNTRACKED_KEY, value }).onConflictDoUpdate({ target: meta.key, set: { value } });

export const forgetUntracked = async (db: Db | Tx) => void (await db.delete(meta).where(eq(meta.key, UNTRACKED_KEY)));

/** Steam's total as last counted for each game that isn't tracked. */
export const untrackedTotals = async (db: Db): Promise<Record<string, number>> => (await readState(db))?.totals ?? {};

/** Which apps the tracker already has (deleted games too) or you never want, and which names a game without a Steam app goes by. */
async function trackedApps(db: Db | Tx) {
  const rows = await db.select({ appId: games.steamAppId, title: games.title, titleKey: games.titleKey }).from(games);
  const never = await db.select({ appId: wishlist.appId }).from(wishlist).where(eq(wishlist.state, "ignored"));
  const ids = new Set([...rows.flatMap((r) => (r.appId === null ? [] : [r.appId])), ...never.map((r) => r.appId)]);
  const untagged = rows.filter((r) => r.appId === null);
  return {
    app: (appId: number) => ids.has(appId),
    title: (name: string) => {
      const key = titleKey(name);
      return untagged.some((r) => r.titleKey === key || rankTitle(r.title, name) !== null);
    },
  };
}

/**
 * An app the previous read didn't have (bought, or a free game first played, since then): all of its time is new when
 * Steam says it was played after that read and there was time enough for it. Otherwise it may be old play.
 */
const allNew = (g: OwnedGame, previousRead: Date, now: Date) =>
  g.lastPlayedAt != null && g.lastPlayedAt > previousRead && g.playtimeMin <= (now.getTime() - previousRead.getTime()) / 60_000 + NEW_SLACK_MIN;

/** Take in one read of the library. Call it after the tracked games' sync, in the same turn. */
export async function noteUntracked(db: Db, owned: OwnedGame[], o: { now: Date; timeZone: string }): Promise<void> {
  await db.transaction(async (tx) => {
    // Off means none, and nothing is counted up for later.
    if ((await getSettings(tx)).steam.playtimeSync === "off") return forgetUntracked(tx);
    // No games, or not a minute of play in any of them (a hidden profile), says nothing.
    if (!owned.some((g) => g.playtimeMin > 0)) return;
    const prev = await readState(tx, true);
    const tracked = await trackedApps(tx);
    const now = o.now.getTime();
    const next: State = {
      v: 1,
      readAt: o.now.toISOString(),
      totals: { ...prev?.totals },
      waiting: { ...prev?.waiting },
      quiet: Object.fromEntries(Object.entries(prev?.quiet ?? {}).filter(([, until]) => Date.parse(until) > now)),
    };
    const previousRead = prev ? new Date(prev.readAt) : null;
    const play = await readPlayBook(tx);
    for (const g of owned) {
      const id = String(g.appId);
      const had = next.waiting[id];
      // Added or ruled out since it was offered (by app, or added by hand under its name).
      if (tracked.app(g.appId) || (had && tracked.title(g.name))) {
        delete next.totals[id];
        // Kept for a day, so taking that back brings the offer back.
        const trackedAt = had?.trackedAt ?? o.now.toISOString();
        if (had && now - Date.parse(trackedAt) < DAY_MS) next.waiting[id] = { ...had, trackedAt };
        else delete next.waiting[id];
        continue;
      }
      const before = next.totals[id] ?? had?.total ?? (previousRead && allNew(g, previousRead, o.now) ? 0 : undefined);
      const waiting: Waiting | undefined = had ? { ...had, trackedAt: undefined } : undefined;
      if (waiting) next.waiting[id] = waiting;
      if (before === undefined) {
        next.totals[id] = g.playtimeMin; // first sight of old time: only where it starts from
        continue;
      }
      const gain = g.playtimeMin - before;
      // Under 10 minutes the start stays put, so short sittings add up. A total that dropped keeps the higher one, so
      // the same time can't be played "again".
      if (gain < MIN_DELTA_MIN) {
        next.totals[id] = before;
        continue;
      }
      next.totals[id] = g.playtimeMin;
      if (waiting) waiting.total = g.playtimeMin;
      if (next.quiet[id]) continue;
      if (g.lastPlayedAt && previousRead && g.lastPlayedAt.getTime() < previousRead.getTime() - STALE_MS) continue;
      if (!waiting && tracked.title(g.name)) continue;
      const kept = play.of(g.appId);
      const parts = playParts({ lastPlayedAt: g.lastPlayedAt, previousRead, now: o.now, delta: gain, fullGain: gain, timeZone: o.timeZone, kept });
      play.give(kept);
      next.waiting[id] = {
        name: g.name,
        minutes: (waiting?.minutes ?? 0) + gain,
        total: g.playtimeMin,
        days: mergeDays(waiting?.days ?? [], parts),
        lastPlayedOn: g.lastPlayedOn,
        lastPlayedAt: g.lastPlayedAt?.toISOString() ?? null,
      };
    }
    await play.save(o.now);
    await writeState(tx, next);
  });
}

export interface UntrackedPlay {
  appId: number;
  name: string;
  minutes: number;
  days: { date: string; minutes: number }[];
}

/** What waits for a press, last played first. None while Steam play time is off. */
export async function listUntracked(db: Db): Promise<UntrackedPlay[]> {
  if ((await getSettings(db)).steam.playtimeSync === "off") return [];
  const waiting = Object.entries((await readState(db))?.waiting ?? {});
  if (!waiting.length) return [];
  const tracked = await trackedApps(db);
  const last = (days: DayMinutes[]) => days[days.length - 1]!.date;
  return waiting
    .filter(([id, w]) => !tracked.app(Number(id)) && !tracked.title(w.name))
    .sort(([, a], [, b]) => last(b.days).localeCompare(last(a.days)) || a.name.localeCompare(b.name))
    .map(([id, w]) => ({ appId: Number(id), name: w.name, minutes: w.minutes, days: w.days.map((d) => ({ date: d.date, minutes: d.minutes })) }));
}

/** One press on one app's offer. The row stays locked meanwhile, so a second press waits and then finds it dealt with. */
async function onOffer<T>(db: Db, appId: number, job: (tx: Tx, offer: Waiting, state: State) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const state = await readState(tx, true);
    const offer = state?.waiting[String(appId)];
    const [never] = await tx.select({ appId: wishlist.appId }).from(wishlist).where(and(eq(wishlist.appId, appId), eq(wishlist.state, "ignored")));
    if (!state || !offer || never) throw new ConflictError("That was already dealt with.");
    const result = await job(tx, offer, state);
    await writeState(tx, state);
    return result;
  });
}

/** Add the game, start it and put the waiting time on its days: one change, one Undo. */
export async function addUntracked(db: Db, appId: number, ctx: { today: string; now: Date; source: ActivitySource }): Promise<{ result: Game; activityId: number }> {
  return onOffer(db, appId, async (tx, offer, state) => {
    const tracked = await trackedApps(tx);
    if (tracked.app(appId) || tracked.title(offer.name)) throw new ConflictError("That game is already in your tracker.");
    const beforeMin = Math.max(0, offer.total - offer.minutes);
    const first = offer.days[0]!.date;
    const { row, undo } = await insertGame(tx, { title: offer.name, owned: true, playedBefore: beforeMin >= PLAYED_BEFORE_MIN, addedOn: first, status: "backlog", origin: "backlog" });
    await tx
      .update(games)
      .set({
        steamAppId: appId,
        steamPlaytimeMin: offer.total,
        steamLastPlayedOn: offer.lastPlayedOn,
        steamLastPlayedAt: offer.lastPlayedAt ? new Date(offer.lastPlayedAt) : null,
        steamPlaytimeSyncedAt: new Date(state.readAt),
      })
      .where(eq(games.id, row.id));
    const { game } = await startFromSteam(tx, row.id, { today: ctx.today, mode: "new", startedOn: first, extra: { minutes: offer.minutes, days: offer.days, beforeMin, src: { source: "steam", label: "Steam" } } }, undo);
    // Waiting in the wishlist's suggestions too: it has been added now.
    const wished = await tx.update(wishlist).set({ state: "added", resolvedAt: ctx.now }).where(and(eq(wishlist.appId, appId), eq(wishlist.state, "pending"))).returning({ appId: wishlist.appId });
    if (wished.length) undo.push({ op: "update", table: "steamWishlistItems", id: appId, values: { state: "pending", resolvedAt: null } });
    const activityId = await record(tx, { action: "game.startPlaying", summary: `Added ${row.title} and started playing it, with ${formatDuration(offer.minutes)} from Steam`, undo, source: ctx.source });
    offer.trackedAt = ctx.now.toISOString();
    delete state.totals[String(appId)];
    return { result: game, activityId };
  });
}

/** "Not now": quiet about this game for 30 days. */
export const dismissUntracked = (db: Db, appId: number, now: Date) =>
  onOffer(db, appId, async (_tx, _offer, state) => {
    state.quiet[String(appId)] = new Date(now.getTime() + DISMISS_DAYS * DAY_MS).toISOString();
    delete state.waiting[String(appId)];
  });

/**
 * "Never for this game" (a demo, a tool): the same list as an ignored wishlist item. Undo puts that list back as it was
 * (a wishlist item that was waiting waits again), and the offer comes back with it.
 */
export const ignoreUntracked = (db: Db, appId: number, ctx: { now: Date; source: ActivitySource }) =>
  onOffer(db, appId, async (tx, offer, state) => {
    const [before] = await tx.select().from(wishlist).where(eq(wishlist.appId, appId)).for("update");
    const ignored = { state: "ignored", resolvedAt: ctx.now };
    await tx.insert(wishlist).values({ appId, title: offer.name, ...ignored }).onConflictDoUpdate({ target: wishlist.appId, set: ignored });
    const undo: UndoOp[] = before
      ? [{ op: "update", table: "steamWishlistItems", id: appId, values: toJsonRow({ state: before.state, resolvedAt: before.resolvedAt }) }]
      : [{ op: "delete", table: "steamWishlistItems", id: appId }];
    const activityId = await record(tx, { action: "game.neverOffer", summary: `Stopped offering ${offer.name}`, undo, source: ctx.source });
    delete state.totals[String(appId)];
    return { result: { appId }, activityId };
  });
