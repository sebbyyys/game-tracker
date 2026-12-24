/**
 * Third-party play time: Prism, Heroic, Lutris, Playnite, a Minecraft server, the in-app timer, or anything that can send an
 * HTTP request.
 *
 * A source reports either a lifetime total for a key ("totalMin": the gain since the last report is the new play time; the
 * first report only sets the baseline, unless it says what the baseline was, "baselineMin") or a start/stop pair. A key that has had a total ignores start and
 * stop from then on, so the same play is never counted by both (the Minecraft server source aside). A key is linked to a game by you; time reported before that is
 * kept (at most 50 day entries) and applied when you link it. Only one source adds time to a game (counting.ts); the
 * others just have their totals noted. Linked time goes through the same rules as Steam's (applyGain): an open run gets
 * it, a backlog game is started or suggested.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { formatDuration, mergeDays, SOURCE_LABEL, splitPlayByDay, todayIn, type DayMinutes, type PlaySource } from "@gt/core";
import { record, type UndoOp } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import { games, timeLinks, timeSources } from "../db/schema.ts";
import { ConflictError, NotFoundError, ValidationError } from "../services/errors.ts";
import { getSettings } from "../services/settings.ts";
import { applyGain, type GainResult } from "./apply.ts";
import { countingFor, countingOf, countName, notYetCounted, setPick, sinceSwitch, steamSyncOn, type Counting, type CountPick } from "./counting.ts";

export const TIME_KINDS = ["prism", "playnite", "heroic", "lutris", "mcserver", "generic", "timer"] as const;
export type TimeKind = (typeof TIME_KINDS)[number];
/** The longest a start/stop pair counts, in minutes. */
export const MAX_SESSION_MIN = 16 * 60;
const PENDING_CAP = 50;
/**
 * Sources whose total comes with the moment the play ended (Heroic's "last played", Prism's last launch plus its
 * length). Lutris only notes the start, Playnite and others send no dependable time, so their totals get no time of day.
 */
const END_IS_KNOWN = ["heroic", "prism"];
/** A total sent longer after that moment may hold several sittings (the computer was away from the server). */
const FRESH_MS = 3 * 3600_000;
/** The computer's clock and the server's need not agree. */
const CLOCK_SLACK_MS = 5 * 60_000;
const TIMER_SOURCE = "Session timer";

type SourceRow = typeof timeSources.$inferSelect;
type LinkRow = typeof timeLinks.$inferSelect;

export interface TimeCtx {
  now: Date;
  timeZone: string;
  /** Activity-log source: "api", "ui" or "system". */
  actor: string;
  /** False when the server has no Steam key, so Steam can't be the counting source. */
  steamConfigured?: boolean;
}

export interface ReportInput {
  /** A source's name (created when new) or id. */
  source: string;
  kind?: TimeKind;
  key: string;
  name?: string | undefined;
  totalMin?: number | undefined;
  /** What the total stood at before the key's first report (0 for a game first played since syncing began). */
  baselineMin?: number | undefined;
  event?: "start" | "stop" | undefined;
  /** When it happened: the end of the play, for a total. */
  at?: Date | undefined;
}

export interface ReportResult {
  /** False while the key isn't linked to a game yet. */
  linked: boolean;
  /** Minutes this report added to a game (0 for a baseline, a start, an unlinked key, or a game that can't take time). */
  addedMin: number;
  /** What happened to the minutes. */
  outcome: GainResult | "baseline" | "started-session" | "kept" | "ignored" | "empty" | "not-counted";
  activityId: number | null;
}

const playSource = (kind: string): PlaySource => ((TIME_KINDS as readonly string[]).includes(kind) ? (kind as PlaySource) : "generic");

const sum = (parts: DayMinutes[]) => parts.reduce((n, p) => n + p.minutes, 0);
const pendingOf = (l: Pick<LinkRow, "pending">): DayMinutes[] => (Array.isArray(l.pending) ? (l.pending as DayMinutes[]) : []);

async function findSource(tx: Tx, ref: string): Promise<SourceRow | undefined> {
  const t = ref.trim();
  if (/^\d{1,9}$/.test(t)) {
    const [byId] = await tx.select().from(timeSources).where(eq(timeSources.id, Number(t)));
    if (byId) return byId;
  }
  const [byName] = await tx.select().from(timeSources).where(sql`lower(${timeSources.name}) = ${t.toLowerCase()}`);
  return byName;
}

async function getOrCreateSource(tx: Tx, ref: string, kind: TimeKind): Promise<SourceRow> {
  const found = await findSource(tx, ref);
  if (found) return found;
  const name = ref.trim();
  const [made] = await tx.insert(timeSources).values({ kind, name }).onConflictDoNothing().returning();
  return made ?? (await findSource(tx, ref))!;
}

/** Start/stop minutes: whole minutes between the two times, at most 16 hours; under a minute counts for nothing. */
export function sessionMinutes(start: Date, end: Date): number {
  const m = Math.floor((end.getTime() - start.getTime()) / 60_000);
  return m < 1 ? 0 : Math.min(m, MAX_SESSION_MIN);
}

/** Hand minutes to the linked game under Steam's rules. Returns what happened. */
async function deliver(
  tx: Tx,
  o: { link: LinkRow; source: SourceRow; parts: DayMinutes[]; ctx: TimeCtx; explicit?: boolean; undo: UndoOp[] },
): Promise<{ result: GainResult; title: string | null }> {
  const delta = sum(o.parts);
  if (!o.link.gameId || delta <= 0) return { result: "none", title: null };
  const [g] = await tx.select().from(games).where(and(eq(games.id, o.link.gameId), isNull(games.deletedAt))).for("update");
  if (!g) return { result: "none", title: null };
  const settings = await getSettings(tx);
  const kind = playSource(o.source.kind);
  const result = await applyGain(
    tx,
    {
      game: g,
      source: kind,
      label: kind === "generic" ? o.source.name : SOURCE_LABEL[kind],
      delta,
      parts: o.parts,
      mode: settings.steam.playtimeSync,
      today: todayIn(o.ctx.timeZone, o.ctx.now),
      now: o.ctx.now,
      timeZone: o.ctx.timeZone,
      beforeMin: g.steamPlaytimeMin ?? 0,
      totalMin: (g.steamPlaytimeMin ?? 0) + delta,
      explicit: o.explicit ?? false,
    },
    o.undo,
  );
  return { result, title: g.title };
}

async function logActivity(tx: Tx, o: { action: string; summary: string; undo: UndoOp[]; ctx: TimeCtx }): Promise<number | null> {
  return o.undo.length ? record(tx, { action: o.action, summary: o.summary, undo: o.undo, source: o.ctx.actor }) : null;
}

const timeText = (m: number) => (m >= 60 ? formatDuration(m) : `${m}m`);

export async function reportTime(db: Db, ctx: TimeCtx, input: ReportInput): Promise<ReportResult> {
  if (input.totalMin === undefined && !input.event) throw new ValidationError("Send either totalMin (lifetime play time in minutes) or event (start or stop).");
  return db.transaction(async (tx) => {
    const source = await getOrCreateSource(tx, input.source, input.kind ?? "generic");
    const key = input.key.trim();
    const made = await tx.insert(timeLinks).values({ sourceId: source.id, externalKey: key, displayName: (input.name ?? key).slice(0, 200) }).onConflictDoNothing().returning({ id: timeLinks.id });
    const [link] = await tx.select().from(timeLinks).where(and(eq(timeLinks.sourceId, source.id), eq(timeLinks.externalKey, key))).for("update");
    if (!link) throw new NotFoundError("That key couldn't be saved.");
    await tx.update(timeSources).set({ lastReportAt: ctx.now }).where(eq(timeSources.id, source.id));
    const name = input.name?.trim();
    const seen = { lastSeenAt: ctx.now, ...(name && name !== link.displayName ? { displayName: name.slice(0, 200) } : {}) };
    if (!source.enabled || link.ignored) {
      await tx.update(timeLinks).set(seen).where(eq(timeLinks.id, link.id));
      return { linked: link.gameId !== null, addedMin: 0, outcome: "ignored" as const, activityId: null };
    }

    const at = input.at && input.at.getTime() <= ctx.now.getTime() + 5 * 60_000 ? input.at : ctx.now;
    let minutes = 0;
    // Whether the time of day is known too: only when [at - minutes, at] is really when the play happened.
    let timed = false;
    const set: Partial<typeof timeLinks.$inferInsert> = { ...seen };
    let outcome: ReportResult["outcome"] = "empty";
    // A key with totals takes its time from those alone: start and stop (the old Prism commands, next to the launcher
    // script) would count the same play twice. The Minecraft server's totals come from no launcher, so it is left as it was.
    if (input.event && link.lastTotalMin !== null && source.kind !== "mcserver") {
      set.openSessionAt = null;
      outcome = "ignored";
    } else if (input.event === "start") {
      set.openSessionAt = at;
      outcome = "started-session";
    } else if (input.event === "stop") {
      if (link.openSessionAt) {
        minutes = sessionMinutes(link.openSessionAt, at);
        // Cut to the 16-hour cap, there is no telling which part was played.
        timed = at.getTime() - link.openSessionAt.getTime() < (MAX_SESSION_MIN + 1) * 60_000;
      }
      set.openSessionAt = null;
    } else if (input.totalMin !== undefined) {
      const total = input.totalMin;
      // baselineMin only stands in for a key's very first report. A key already known from start and stop may have had this play counted.
      const before = link.lastTotalMin ?? (made.length ? (input.baselineMin ?? null) : null);
      if (before == null || total < before) outcome = "baseline";
      else minutes = total - before;
      // One sitting that just ended: the previous total is known and the gain fits between that report and `at`.
      timed =
        END_IS_KNOWN.includes(source.kind) &&
        input.at === at &&
        ctx.now.getTime() - at.getTime() <= FRESH_MS &&
        link.lastTotalMin !== null &&
        link.lastSeenAt !== null &&
        minutes <= MAX_SESSION_MIN &&
        at.getTime() - minutes * 60_000 >= link.lastSeenAt.getTime() - CLOCK_SLACK_MS;
      set.lastTotalMin = total;
      set.openSessionAt = null; // a session still open when totals begin is part of a later total
    }
    if (minutes > 0 && link.gameId && source.kind !== "timer") {
      const c = await countingOf(tx, link.gameId, steamSyncOn(await getSettings(tx), ctx.steamConfigured));
      if (c.counting !== null && c.counting !== source.id) {
        minutes = 0;
        outcome = "not-counted";
      } else {
        // A total's `at` can be when the game was launched, so only the time of this report bounds it.
        const gain = minutes;
        minutes = sinceSwitch(minutes, input.event ? at : ctx.now, c.since);
        // Cut at the switch, what is left of a total can't be placed. A start and stop still end where they did.
        if (!input.event && minutes < gain) timed = false;
      }
    }
    const parts = splitPlayByDay(at, minutes, ctx.timeZone, timed);
    const delta = sum(parts);

    if (delta === 0) {
      await tx.update(timeLinks).set(set).where(eq(timeLinks.id, link.id));
      return { linked: link.gameId !== null, addedMin: 0, outcome, activityId: null };
    }
    if (!link.gameId) {
      set.pending = mergeDays(pendingOf(link), parts).slice(-PENDING_CAP);
      await tx.update(timeLinks).set(set).where(eq(timeLinks.id, link.id));
      return { linked: false, addedMin: 0, outcome: "kept" as const, activityId: null };
    }
    await tx.update(timeLinks).set(set).where(eq(timeLinks.id, link.id));
    const undo: UndoOp[] = [];
    const { result, title } = await deliver(tx, { link, source, parts, ctx, undo });
    const added = result === "session" || result === "started" ? delta : 0;
    const activityId = await logActivity(tx, { action: "time.report", summary: `${source.name}: ${title ?? "a game"} ${timeText(delta)}${result === "started" ? " (started)" : ""}`, undo, ctx });
    return { linked: true, addedMin: added, outcome: result, activityId };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Sources and keys

export interface SourceInfo {
  id: number;
  kind: string;
  name: string;
  enabled: boolean;
  lastReportAt: string | null;
  linkCount: number;
}
export interface LinkInfo {
  id: number;
  sourceId: number;
  sourceName: string;
  sourceKind: string;
  key: string;
  displayName: string;
  gameId: number | null;
  gameTitle: string | null;
  ignored: boolean;
  pendingMin: number;
  lastSeenAt: string | null;
  /** The source that counts for the game instead of this key's, or null when this one does. */
  countsFrom: string | null;
}
/** A game with more than one source of play time: the only case where there is something to pick. */
export interface GameCounting extends Omit<Counting, "since"> {
  gameId: number;
  title: string;
}

export async function listTime(db: Db, o: { steamConfigured?: boolean } = {}): Promise<{ sources: SourceInfo[]; links: LinkInfo[]; games: GameCounting[] }> {
  const srcs = await db.select().from(timeSources).where(sql`${timeSources.kind} <> 'timer'`).orderBy(timeSources.id);
  const links = await db
    .select({ l: timeLinks, title: games.title })
    .from(timeLinks)
    .leftJoin(games, and(eq(games.id, timeLinks.gameId), isNull(games.deletedAt)))
    .orderBy(timeLinks.id);
  const ok = new Set(srcs.map((s) => s.id));
  const titles = new Map(links.filter((r) => r.title !== null && r.l.gameId !== null).map((r) => [r.l.gameId!, r.title!]));
  const counting = await countingFor(db, [...titles.keys()], steamSyncOn(await getSettings(db), o.steamConfigured));
  return {
    games: [...counting]
      .filter(([, c]) => c.options.length > 1)
      .map(([gameId, { since: _since, ...c }]) => ({ gameId, title: titles.get(gameId)!, ...c }))
      .sort((a, b) => a.title.localeCompare(b.title)),
    sources: srcs.map((s) => ({ id: s.id, kind: s.kind, name: s.name, enabled: s.enabled, lastReportAt: s.lastReportAt?.toISOString() ?? null, linkCount: links.filter((r) => r.l.sourceId === s.id).length })),
    links: links
      .filter((r) => ok.has(r.l.sourceId))
      .map((r) => {
        const s = srcs.find((x) => x.id === r.l.sourceId)!;
        const c = r.l.gameId !== null && !r.l.ignored && s.enabled ? counting.get(r.l.gameId) : undefined;
        const countsFrom = c && c.counting !== null && c.counting !== s.id ? countName(c, c.counting) : null;
        return { countsFrom, id: r.l.id, sourceId: s.id, sourceName: s.name, sourceKind: s.kind, key: r.l.externalKey, displayName: r.l.displayName, gameId: r.title === null ? null : r.l.gameId, gameTitle: r.title, ignored: r.l.ignored, pendingMin: sum(pendingOf(r.l)), lastSeenAt: r.l.lastSeenAt?.toISOString() ?? null };
      }),
  };
}

export async function updateSource(db: Db, id: number, patch: { enabled?: boolean | undefined; name?: string | undefined }): Promise<SourceRow> {
  const set = { ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}), ...(patch.name?.trim() ? { name: patch.name.trim().slice(0, 80) } : {}) };
  if (!Object.keys(set).length) throw new ValidationError("Nothing to change.");
  try {
    const [row] = await db.update(timeSources).set(set).where(eq(timeSources.id, id)).returning();
    if (!row) throw new NotFoundError("That time source doesn't exist.");
    return row;
  } catch (e) {
    if (e instanceof NotFoundError) throw e;
    throw new ConflictError("Another time source already has that name.");
  }
}

/** Removes the source and its keys. Time already added to games stays. */
export async function deleteSource(db: Db, id: number): Promise<{ id: number }> {
  const [row] = await db.delete(timeSources).where(and(eq(timeSources.id, id), sql`${timeSources.kind} <> 'timer'`)).returning({ id: timeSources.id });
  if (!row) throw new NotFoundError("That time source doesn't exist.");
  return row;
}

/**
 * Link a key to a game (null unlinks), ignore/unignore it, or say which source counts for the game (`from`).
 * Linking applies the time kept while it was unlinked, unless another source counts for that game. Minutes another source
 * already added on the same days are left out.
 */
export async function updateLink(
  db: Db,
  ctx: TimeCtx,
  id: number,
  patch: { gameId?: number | null | undefined; ignored?: boolean | undefined; from?: CountPick | undefined },
): Promise<{ link: { id: number; gameId: number | null; ignored: boolean }; activityId: number | null; addedMin: number; skippedMin: number; countsFrom: string | null }> {
  return db.transaction(async (tx) => {
    const [link] = await tx.select().from(timeLinks).where(eq(timeLinks.id, id)).for("update");
    if (!link) throw new NotFoundError("That key doesn't exist.");
    const [source] = await tx.select().from(timeSources).where(eq(timeSources.id, link.sourceId));
    if (patch.gameId) {
      const [g] = await tx.select({ id: games.id }).from(games).where(and(eq(games.id, patch.gameId), isNull(games.deletedAt)));
      if (!g) throw new NotFoundError("That game doesn't exist.");
    }
    const gameId = patch.gameId === undefined ? link.gameId : patch.gameId;
    const ignored = patch.ignored ?? (patch.gameId ? false : link.ignored);
    const pending = pendingOf(link);
    const linking = gameId !== null && gameId !== link.gameId;
    const applyNow = linking && pending.length > 0 && !ignored;
    const steamOn = steamSyncOn(await getSettings(tx), ctx.steamConfigured);
    const before = linking ? await countingOf(tx, gameId, steamOn) : undefined;
    const linkedAt = gameId === null ? null : linking ? ctx.now : link.linkedAt;
    await tx.update(timeLinks).set({ gameId, ignored, linkedAt, ...(applyNow || ignored ? { pending: [] } : {}) }).where(eq(timeLinks.id, id));

    const done = { link: { id, gameId, ignored }, activityId: null as number | null, addedMin: 0, skippedMin: 0, countsFrom: null as string | null };
    if (gameId === null || (patch.from === undefined && !applyNow)) return done;
    const undo: UndoOp[] = [];
    if (patch.from !== undefined) await setPick(tx, gameId, patch.from, { steamOn, now: ctx.now, ...(before ? { before } : {}) }, undo);
    const after = await countingOf(tx, gameId, steamOn);
    const [game] = await tx.select({ title: games.title }).from(games).where(eq(games.id, gameId));
    let summary = `Time for ${game!.title} now comes from ${countName(after, after.counting)}`;
    if (applyNow) {
      if (after.counting !== null && after.counting !== source!.id) {
        done.skippedMin = sum(pending);
        done.countsFrom = countName(after, after.counting);
      } else {
        const parts = await notYetCounted(tx, gameId, pending, playSource(source!.kind));
        const delta = sum(parts);
        done.skippedMin = sum(pending) - delta;
        const { result } = await deliver(tx, { link: { ...link, gameId }, source: source!, parts, ctx, undo });
        if (result === "session" || result === "started") done.addedMin = delta;
        if (delta > 0) summary = `${source!.name}: ${game!.title} ${timeText(delta)}${result === "started" ? " (started)" : ""}`;
      }
    }
    done.activityId = await logActivity(tx, { action: "time.link", summary, undo, ctx });
    return done;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The in-app timer: one running at a time, kept in the database so it survives reloads.

export interface TimerInfo {
  gameId: number;
  title: string;
  startedAt: string;
}

export async function runningTimer(db: Db | Tx): Promise<TimerInfo | null> {
  const [r] = await db
    .select({ l: timeLinks, title: games.title })
    .from(timeLinks)
    .innerJoin(timeSources, eq(timeSources.id, timeLinks.sourceId))
    .innerJoin(games, eq(games.id, timeLinks.gameId))
    .where(and(eq(timeSources.kind, "timer"), sql`${timeLinks.openSessionAt} is not null`, isNull(games.deletedAt)))
    .limit(1);
  return r ? { gameId: r.l.gameId!, title: r.title, startedAt: r.l.openSessionAt!.toISOString() } : null;
}

export async function startTimer(db: Db, ctx: TimeCtx, gameId: number): Promise<TimerInfo> {
  return db.transaction(async (tx) => {
    const [g] = await tx.select().from(games).where(and(eq(games.id, gameId), isNull(games.deletedAt)));
    if (!g) throw new NotFoundError("That game doesn't exist.");
    if (g.status === "completed") throw new ConflictError("That game is completed. Start a new run before timing it.");
    if (await runningTimer(tx)) throw new ConflictError("A timer is already running. Stop it first.");
    const source = await getOrCreateSource(tx, TIMER_SOURCE, "timer");
    await tx.insert(timeLinks).values({ sourceId: source.id, externalKey: String(gameId), displayName: g.title, gameId }).onConflictDoNothing();
    await tx.update(timeLinks).set({ openSessionAt: ctx.now, gameId, displayName: g.title }).where(and(eq(timeLinks.sourceId, source.id), eq(timeLinks.externalKey, String(gameId))));
    return { gameId, title: g.title, startedAt: ctx.now.toISOString() };
  });
}

export async function stopTimer(db: Db, ctx: TimeCtx): Promise<{ minutes: number; title: string | null; outcome: GainResult | "short"; activityId: number | null }> {
  return db.transaction(async (tx) => {
    const t = await runningTimer(tx);
    if (!t) throw new ConflictError("No timer is running.");
    const [source] = await tx.select().from(timeSources).where(eq(timeSources.kind, "timer"));
    const [link] = await tx.select().from(timeLinks).where(and(eq(timeLinks.sourceId, source!.id), eq(timeLinks.externalKey, String(t.gameId)))).for("update");
    await tx.update(timeLinks).set({ openSessionAt: null, lastSeenAt: ctx.now }).where(eq(timeLinks.id, link!.id));
    await tx.update(timeSources).set({ lastReportAt: ctx.now }).where(eq(timeSources.id, source!.id));
    const minutes = sessionMinutes(link!.openSessionAt!, ctx.now);
    if (minutes === 0) return { minutes: 0, title: t.title, outcome: "short" as const, activityId: null };
    const undo: UndoOp[] = [];
    const parts = splitPlayByDay(ctx.now, minutes, ctx.timeZone, ctx.now.getTime() - link!.openSessionAt!.getTime() < (MAX_SESSION_MIN + 1) * 60_000);
    const { result } = await deliver(tx, { link: link!, source: source!, parts, ctx, explicit: true, undo });
    const activityId = await logActivity(tx, { action: "time.timer", summary: `Timer: ${t.title} ${timeText(minutes)}`, undo, ctx });
    return { minutes, title: t.title, outcome: result, activityId };
  });
}
