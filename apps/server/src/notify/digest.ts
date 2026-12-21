/**
 * The weekly digest: a short summary of the week (hours against the week before, top game, sessions, unlocks, finished
 * games, wishlist deals, stale games). `buildDigest` is pure; `gatherDigest` reads the numbers from the database.
 */
import { and, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { addDays, formatDuration, weekStartOf, weekSummary } from "@gt/core";
import type { Db } from "../db/client.ts";
import { achievements, completions, games, notifications, playSessions, playthroughs } from "../db/schema.ts";
import { getSettings } from "../services/settings.ts";
import { staleCandidates, planStale } from "./stale.ts";
import type { NotifyInput } from "./notifier.ts";

export interface DigestInput {
  /** The last day the digest covers (a Sunday for the scheduled one, today for "send a test now"). */
  ref: string;
  sessions: { playedOn: string; minutes: number; gameId: number; title: string }[];
  unlocks: { gameId: number; name: string; unlockedOn: string | null }[];
  finished: string[];
  priceDrops: number;
  staleCount: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The digest text: Markdown-friendly lines that also read fine as plain text in the bell. */
export function buildDigest(i: DigestInput): Pick<NotifyInput, "title" | "body"> {
  const w = weekSummary(i.sessions, i.unlocks, i.ref);
  const lines: string[] = [];
  // Before Sunday the week is unfinished (a test send), so it is set against the same days of the week before.
  const unfinished = i.ref < addDays(w.weekStart, 6);
  if (w.thisMin === 0 && w.lastMin === 0) lines.push("- No play logged this week or the week before.");
  else if (w.thisMin === 0 && unfinished) lines.push(`- Nothing logged yet this week. The week before: ${formatDuration(w.lastMin)}.`);
  else {
    const than = unfinished ? "by this point the week before" : "the week before";
    const cmp = w.deltaMin === 0 ? `the same as ${than}` : `${formatDuration(Math.abs(w.deltaMin))} ${w.deltaMin > 0 ? "more" : "less"} than ${than} (${formatDuration(w.lastToDateMin)})`;
    lines.push(`- Played ${formatDuration(w.thisMin)}, ${cmp}.`);
  }
  const perGame = new Map<number, { title: string; min: number }>();
  for (const s of i.sessions) {
    if (!(s.minutes > 0) || s.playedOn < w.weekStart || s.playedOn > i.ref) continue;
    const g = perGame.get(s.gameId) ?? { title: s.title, min: 0 };
    g.min += s.minutes;
    perGame.set(s.gameId, g);
  }
  const top = [...perGame.values()].sort((a, b) => b.min - a.min || a.title.localeCompare(b.title))[0];
  if (top) lines.push(`- Top game: ${top.title} (${formatDuration(top.min)}).`);
  if (w.sessions > 0) lines.push(`- ${plural(w.sessions, "session")} on ${plural(w.days, "day")}.`);
  if (w.unlockCount > 0) lines.push(`- ${plural(w.unlockCount, "achievement")} unlocked.`);
  if (i.finished.length > 0) lines.push(`- Finished: ${i.finished.join(", ")}.`);
  if (i.priceDrops > 0) lines.push(`- ${plural(i.priceDrops, "wishlist price drop")}.`);
  if (i.staleCount > 0) lines.push(`- ${plural(i.staleCount, "game")} gone stale in Now playing.`);
  return { title: "Your week in games", body: lines.join("\n") };
}

/** Read the numbers for the week that holds `ref` and the one before it. */
export async function gatherDigest(db: Db, ref: string): Promise<DigestInput> {
  const weekStart = weekStartOf(ref);
  const prevStart = addDays(weekStart, -7);
  const sessions = await db
    .select({ playedOn: playSessions.playedOn, minutes: playSessions.minutes, gameId: playthroughs.gameId, title: games.title })
    .from(playSessions)
    .innerJoin(playthroughs, eq(playthroughs.id, playSessions.playthroughId))
    .innerJoin(games, eq(games.id, playthroughs.gameId))
    .where(and(gte(playSessions.playedOn, prevStart), lte(playSessions.playedOn, ref), isNull(games.deletedAt)));
  const unlocks = await db
    .select({ gameId: achievements.gameId, name: achievements.name, unlockedOn: achievements.unlockedOn })
    .from(achievements)
    .innerJoin(games, eq(games.id, achievements.gameId))
    .where(and(gte(achievements.unlockedOn, weekStart), lte(achievements.unlockedOn, ref), isNull(games.deletedAt)));
  const finished = await db
    .select({ title: games.title })
    .from(completions)
    .innerJoin(games, eq(games.id, completions.gameId))
    .where(and(gte(completions.completedOn, weekStart), lte(completions.completedOn, ref), isNull(games.deletedAt)))
    .orderBy(completions.completedOn, completions.id);
  const [drops] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.kind, "price_drop"), gte(notifications.createdAt, new Date(`${weekStart}T00:00:00Z`))));
  const { staleAfterDays } = await getSettings(db);
  const stale = planStale(await staleCandidates(db), staleAfterDays, ref, {});
  return {
    ref,
    sessions,
    unlocks,
    finished: [...new Set(finished.map((f) => f.title))],
    priceDrops: drops?.n ?? 0,
    staleCount: stale.send.length,
  };
}
