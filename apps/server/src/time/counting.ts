/**
 * One source of play time per game. A game can be reached by Steam and by time sources (Prism, Heroic, a Minecraft
 * server and so on); only one of them adds time to it, so nothing is counted twice. Several keys of the same source all
 * count. Typed time and the session timer are your own entries and are never affected.
 *
 * Which one: your pick ("Time comes from") while it still applies; otherwise Automatic, which is Steam if play-time sync
 * is on and Steam has recorded time for the game, else the source linked first. A source that isn't counting still has
 * its totals noted, so switching later never adds old time.
 */
import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import type { DayMinutes, PlaySource, Settings, Suggestion } from "@gt/core";
import { record, restoreOp, type UndoOp } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import type { Env } from "../env.ts";
import { games, playSessions, playthroughs, suggestions, timeChoices, timeLinks, timeSources } from "../db/schema.ts";
import { NotFoundError, ValidationError } from "../services/errors.ts";
import { getSettings } from "../services/settings.ts";

/** Steam, or a time source's id. */
export type CountRef = "steam" | number;
export type CountPick = "auto" | CountRef;

export interface CountOption {
  from: CountRef;
  kind: string;
  name: string;
}

export interface Counting {
  /** The sources that apply to the game: Steam first, then by when they were linked. */
  options: CountOption[];
  automatic: CountRef | null;
  /** Your pick, or "auto" (also when the picked source no longer applies). */
  choice: CountPick;
  /** The one source that adds time. */
  counting: CountRef | null;
  /** When a pick last changed what counts. */
  since: Date | null;
}

interface SourceOfGame {
  id: number;
  kind: string;
  name: string;
  linkedAt: Date;
}
type StoredPick = { steam: boolean; sourceId: number | null; since: Date | null };

export function resolveCounting(o: { steam: boolean; sources: SourceOfGame[]; pick: StoredPick | null }): Counting {
  const sources = [...o.sources].sort((a, b) => a.linkedAt.getTime() - b.linkedAt.getTime() || a.id - b.id);
  const options: CountOption[] = [...(o.steam ? [{ from: "steam" as const, kind: "steam", name: "Steam" }] : []), ...sources.map((s) => ({ from: s.id, kind: s.kind, name: s.name }))];
  const automatic = options[0]?.from ?? null;
  const picked: CountRef | null = o.pick?.steam ? "steam" : (o.pick?.sourceId ?? null);
  const applies = picked !== null && options.some((x) => x.from === picked);
  return { options, automatic, choice: applies ? picked : "auto", counting: applies ? picked : automatic, since: o.pick?.since ?? null };
}

export const countName = (c: Counting, from: CountRef | null): string => c.options.find((o) => o.from === from)?.name ?? "another source";

/** Whether this server syncs Steam play time at all: it needs the key and id, and to be allowed online. */
export const serverSyncsSteam = (env: Env): boolean => !!(env.STEAM_API_KEY && env.STEAM_ID && env.ENRICH);

/** Steam only counts while the server can read Steam and play-time sync isn't off. */
export const steamSyncOn = (settings: Settings, configured = true): boolean => configured && settings.steam.playtimeSync !== "off";

/**
 * What counts for each of these games (games in the trash are left out). `steamMin` stands in for the stored Steam time,
 * for a sync that has just read a newer one.
 */
export async function countingFor(db: Db | Tx, gameIds: number[], steamOn: boolean, steamMin?: Map<number, number>): Promise<Map<number, Counting>> {
  const out = new Map<number, Counting>();
  if (gameIds.length === 0) return out;
  const rows = await db.select({ id: games.id, steam: games.steamPlaytimeMin }).from(games).where(and(inArray(games.id, gameIds), isNull(games.deletedAt)));
  const links = await db
    .select({ gameId: timeLinks.gameId, linkedAt: timeLinks.linkedAt, createdAt: timeLinks.createdAt, id: timeSources.id, kind: timeSources.kind, name: timeSources.name })
    .from(timeLinks)
    .innerJoin(timeSources, eq(timeSources.id, timeLinks.sourceId))
    .where(and(inArray(timeLinks.gameId, gameIds), eq(timeLinks.ignored, false), eq(timeSources.enabled, true), sql`${timeSources.kind} <> 'timer'`));
  const picks = await db.select().from(timeChoices).where(inArray(timeChoices.gameId, gameIds));
  const sources = new Map<number, Map<number, SourceOfGame>>();
  for (const l of links) {
    const mine = sources.get(l.gameId!) ?? new Map<number, SourceOfGame>();
    sources.set(l.gameId!, mine);
    const linkedAt = l.linkedAt ?? l.createdAt;
    const have = mine.get(l.id);
    if (!have || linkedAt < have.linkedAt) mine.set(l.id, { id: l.id, kind: l.kind, name: l.name, linkedAt });
  }
  for (const g of rows) {
    const steam = steamOn && (steamMin?.get(g.id) ?? g.steam ?? 0) > 0;
    out.set(g.id, resolveCounting({ steam, sources: [...(sources.get(g.id)?.values() ?? [])], pick: picks.find((p) => p.gameId === g.id) ?? null }));
  }
  return out;
}

const NOTHING: Counting = { options: [], automatic: null, choice: "auto", counting: null, since: null };
export async function countingOf(db: Db | Tx, gameId: number, steamOn: boolean): Promise<Counting> {
  return (await countingFor(db, [gameId], steamOn)).get(gameId) ?? NOTHING;
}

/** The newly counting source can't have more new time than has passed since the switch. */
export const sinceSwitch = (minutes: number, end: Date, since: Date | null): number =>
  since ? Math.max(0, Math.min(minutes, Math.floor((end.getTime() - since.getTime()) / 60_000))) : minutes;

/**
 * Leaves out the minutes another source already added to this game on the same days, for time that was kept while a key
 * was unlinked and for Steam's first recorded time. Typed time and the timer don't count against it.
 */
export async function notYetCounted(tx: Tx, gameId: number, parts: DayMinutes[], own: PlaySource): Promise<DayMinutes[]> {
  if (parts.length === 0) return parts;
  const had = new Map<string, number>();
  const rows = await tx
    .select({ date: playSessions.playedOn, minutes: sql<number>`sum(${playSessions.minutes})::int` })
    .from(playSessions)
    .innerJoin(playthroughs, eq(playthroughs.id, playSessions.playthroughId))
    .where(and(eq(playthroughs.gameId, gameId), inArray(playSessions.playedOn, parts.map((p) => p.date)), notInArray(playSessions.source, ["manual", "timer", own])))
    .groupBy(playSessions.playedOn);
  for (const r of rows) had.set(r.date, r.minutes);
  // Time waiting in a "start playing" suggestion is spoken for too.
  const [open] = await tx.select({ payload: suggestions.payload }).from(suggestions).where(and(eq(suggestions.gameId, gameId), eq(suggestions.kind, "start_playing"), isNull(suggestions.resolvedAt)));
  const waiting = open?.payload as Suggestion["payload"] | undefined;
  if (waiting && (waiting.source ?? "steam") !== own) for (const d of waiting.days ?? []) had.set(d.date, (had.get(d.date) ?? 0) + d.minutes);
  // Which of a day's minutes were counted already isn't known, so a part that shrinks loses its time of day.
  return parts.map((p) => (had.get(p.date) ? { date: p.date, minutes: p.minutes - had.get(p.date)! } : p)).filter((p) => p.minutes > 0);
}

/**
 * Records a pick for a game and returns what counts before and after. `before` is what counted until now (pass it when a
 * link was just added, so the new key isn't part of it).
 */
export async function setPick(tx: Tx, gameId: number, pick: CountPick, o: { steamOn: boolean; now: Date; before?: Counting }, undo: UndoOp[]): Promise<{ before: Counting; after: Counting }> {
  const current = await countingOf(tx, gameId, o.steamOn);
  const before = o.before ?? current;
  if (pick !== "auto" && !current.options.some((x) => x.from === pick)) throw new ValidationError("That source doesn't apply to this game.");
  const [row] = await tx.select().from(timeChoices).where(eq(timeChoices.gameId, gameId)).for("update");
  const next = pick === "auto" ? current.automatic : pick;
  const switched = before.counting !== null && next !== before.counting;
  if (!row && pick === "auto" && !switched) return { before, after: current };
  const values = { steam: pick === "steam", sourceId: typeof pick === "number" ? pick : null, since: switched ? o.now : (row?.since ?? null) };
  if (row) {
    if (row.steam !== values.steam || row.sourceId !== values.sourceId || row.since?.getTime() !== values.since?.getTime()) {
      undo.push(restoreOp("timeChoices", row, values));
      await tx.update(timeChoices).set(values).where(eq(timeChoices.id, row.id));
    }
  } else {
    const [made] = await tx.insert(timeChoices).values({ gameId, ...values }).returning({ id: timeChoices.id });
    undo.push({ op: "delete", table: "timeChoices", id: made!.id });
  }
  return { before, after: await countingOf(tx, gameId, o.steamOn) };
}

/** "Time comes from" for one game, as one undoable change. */
export async function chooseSource(db: Db, ctx: { now: Date; actor: string; steamConfigured?: boolean }, gameId: number, pick: CountPick): Promise<{ counting: Counting; activityId: number | null }> {
  return db.transaction(async (tx) => {
    const [g] = await tx.select({ title: games.title }).from(games).where(and(eq(games.id, gameId), isNull(games.deletedAt))).for("update");
    if (!g) throw new NotFoundError("That game doesn't exist.");
    const undo: UndoOp[] = [];
    const { after } = await setPick(tx, gameId, pick, { steamOn: steamSyncOn(await getSettings(tx), ctx.steamConfigured), now: ctx.now }, undo);
    const how = pick === "auto" ? `${countName(after, after.counting)} (automatic)` : countName(after, after.counting);
    const activityId = undo.length ? await record(tx, { action: "time.counting", summary: `Time for ${g.title} now comes from ${how}`, undo, source: ctx.actor }) : null;
    return { counting: after, activityId };
  });
}

/**
 * Call after Steam's first recorded time for these games was stored. Under Automatic that moves them from the source
 * that was counting to Steam, which the activity log says.
 */
export async function noteSteamTakeover(tx: Db | Tx, gameIds: number[], o: { steamOn: boolean; actor: string }): Promise<void> {
  if (!o.steamOn) return;
  const all = await countingFor(tx, gameIds, true);
  for (const [gameId, c] of all) {
    // options[0] is Steam, options[1] the source that was counting until now.
    if (c.choice !== "auto" || c.counting !== "steam" || c.options.length < 2) continue;
    const [g] = await tx.select({ title: games.title }).from(games).where(eq(games.id, gameId));
    await record(tx, { action: "time.counting", summary: `Time for ${g!.title} now comes from Steam, not ${c.options[1]!.name}. You can change this under Time comes from.`, undo: null, source: o.actor });
  }
}

/** The same, for when Steam play-time sync is switched back on in Settings. */
export async function noteSteamSyncOn(db: Db, o: { steamOn: boolean; actor: string }): Promise<void> {
  const linked = await db.selectDistinct({ gameId: timeLinks.gameId }).from(timeLinks);
  await noteSteamTakeover(db, linked.flatMap((l) => (l.gameId === null ? [] : [l.gameId])), o);
}
