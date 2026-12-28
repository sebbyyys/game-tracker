import { addDays, formatDuration, type PlayingRow, type Target } from "@gt/core";
import { hexToOklch, oklchToHex } from "../../../lib/accent.ts";
import { shortDate } from "../../../lib/dates.ts";

/* Pure helpers for the Handheld look, tested in lib.test.ts. */

/** What a target is called in a sentence. */
export const targetWords = (t: Target | null) => (t === "100%" ? "100% time" : t === "Main+Extra" ? "main and extras time" : "main story time");

export interface SentenceGame {
  title: string;
  target: Target | null;
  targetMin: number | null;
  playedMin: number;
  ongoing: boolean;
  onHold: boolean;
}

/** The dashboard's one line: where the year's goal stands, and the game closest to done, or (progress off) the one last played. */
export function dashSentence({ weekMin, ...args }: Parameters<typeof goalSentence>[0] & { /** The week's hours, said first. */ weekMin?: number }): string {
  return `${weekMin ? `You've played ${formatDuration(weekMin)} this week. ` : ""}${goalSentence(args)}`;
}

function goalSentence({ done, goal, year, thisYear, games, progress, recent }: { done: number; goal: number; year: number; thisYear: number; games: readonly SentenceGame[]; progress: boolean; recent?: string | null }): string {
  if (year < thisYear) return `You finished ${done} of ${goal} ${goal === 1 ? "game" : "games"} in ${year}.`;
  if (done >= goal) return `That is ${done} of ${goal}: your ${year} goal is done.`;
  const open = games.filter((g): g is SentenceGame & { targetMin: number } => progress && !g.ongoing && !g.onHold && (g.targetMin ?? 0) > 0);
  const past = open.find((g) => g.playedMin >= g.targetMin);
  if (past) return `${past.title} is past its ${targetWords(past.target)}. Finishing it makes ${done + 1} of ${goal} for ${year}.`;
  const left = goal - done;
  const near = [...open].sort((a, b) => a.targetMin - a.playedMin - (b.targetMin - b.playedMin))[0];
  const fromDone = progress ? near && `${near.title} is ${formatDuration(near.targetMin - near.playedMin)} from done` : recent ? `you last played ${recent}` : undefined;
  if (done === 0) return `Nothing finished yet towards ${goal} for ${year}${fromDone ? `, and ${fromDone}` : ""}.`;
  if (!fromDone) return `${left} more ${left === 1 ? "finish" : "finishes"} will make ${goal} for ${year}.`;
  const lead = left === 1 ? `One more finish makes ${goal} for ${year}` : `${left} more finishes make ${goal} for ${year}`;
  return `${lead}, and ${fromDone}.`;
}

export type GoalWord = "done" | "behind" | "on" | "ahead";
export const GOAL_WORDS: Record<GoalWord, string> = { done: "Done", behind: "Behind", on: "On pace", ahead: "Ahead" };

/** Where a goal stands against an even pace. `expected` null (no pace to hold it to) reads as on pace. */
export function goalWord(value: number, goal: number, expected: number | null, slack: number): GoalWord {
  if (value >= goal) return "done";
  if (expected == null) return "on";
  if (value < expected - slack) return "behind";
  return value > expected + slack ? "ahead" : "on";
}

/** The bar's width and where the behind, on pace and ahead bands start and end, as percentages of it. */
export function goalZones(value: number, goal: number, expected: number | null, slack: number) {
  const max = Math.max(goal * 1.12, value, 1);
  const at = (v: number) => (Math.min(max, Math.max(0, v)) / max) * 100;
  const e = expected ?? 0;
  return { max, lo: at(e - slack), hi: at(e + slack), fill: at(value), mark: at(goal) };
}

/** An even pace's share of a week or month goal by today (weeks start on Monday). */
export function expectedSoFar(period: "week" | "month", goal: number, today: string): number {
  const d = new Date(`${today}T00:00:00Z`);
  if (period === "week") return (goal * (((d.getUTCDay() + 6) % 7) + 1)) / 7;
  const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  return (goal * d.getUTCDate()) / days;
}

/** The seven days ending today with the minutes played on each. */
export function lastSevenDays(sessions: readonly { playedOn: string; minutes: number }[], today: string): { date: string; minutes: number }[] {
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i - 6);
    return { date, minutes: sessions.reduce((sum, s) => (s.playedOn === date ? sum + s.minutes : sum), 0) };
  });
}

/** The items a "Pick for me" flick lights, ending on the winner: at most `steps` of them, wrapping round a short list. */
export function flickPath(count: number, winner: number, steps = 18): number[] {
  if (count <= 0) return [];
  if (count === 1) return [0];
  const w = Math.min(Math.max(winner, 0), count - 1);
  return Array.from({ length: steps }, (_, i) => (((w - (steps - 1 - i)) % count) + count) % count);
}

/** How long the flick rests on step `i` of `steps`, in ms: quick at first, slowing into the winner. */
export const flickDelay = (i: number, steps: number) => 45 + (i / Math.max(1, steps)) ** 3 * 220;

/**
 * A cartridge's plastic colour from its art: the art's hue at one steady lightness and a limited strength, so text on a
 * tinted surface keeps its contrast whatever the cover is. Grey art stays grey.
 */
export function tintFrom(hex: string): string {
  const o = hexToOklch(hex);
  if (o.c < 0.025) return oklchToHex({ l: 0.58, c: 0.012, h: 200 });
  return oklchToHex({ l: 0.58, c: Math.min(0.13, Math.max(0.075, o.c * 1.3)), h: o.h });
}

/** The colour of a game with no art: a steady one picked from its title. */
export function titleTint(title: string): string {
  let h = 2166136261;
  for (let i = 0; i < title.length; i++) h = Math.imul(h ^ title.charCodeAt(i), 16777619);
  return oklchToHex({ l: 0.56, c: 0.075, h: (h >>> 0) % 360 });
}

/** A spine's width in px: thicker is a longer game, between 46 and 132. No length (or no end) gets one neutral width. */
export function spineWidth(mainMin: number | null | undefined): number {
  if (!mainMin) return 52;
  return Math.min(132, Math.max(46, Math.round(40 + mainMin / 30)));
}

/** A length that fits the foot of a spine: "45m", "12h". */
export const shortHours = (min: number) => (min < 60 ? `${min}m` : `${Math.round(min / 60)}h`);

function span(weeks: number): string {
  if (weeks < 1.5) return "about a week";
  if (weeks < 9) return `about ${Math.round(weeks)} weeks`;
  if (weeks < 46) return `about ${Math.round(weeks / 4.35)} months`;
  if (weeks < 79) return "about a year";
  return `about ${Math.round(weeks / 52)} years`;
}

/** The line under "Backlog": how many games, how long they are together, and how long that is at your pace. */
export function shelfSummary({ games, mainMin, perWeek }: { games: string; mainMin: number; perWeek: number | null | undefined }): string {
  if (!mainMin) return `${games}.`;
  const total = `${games}, ${formatDuration(mainMin)} of main story`;
  if (!perWeek || perWeek <= 0) return `${total}.`;
  const rate = perWeek < 60 ? `${Math.round(perWeek)}m` : `${Math.round(perWeek / 60)}h`;
  return `${total}: ${span(mainMin / perWeek)} at ${rate} a week.`;
}

/** The line under "Completed" while the wall shows. */
export function wallSummary({ count, year, total, playedMin, average, full }: { count: number; year: number | "all"; total: number; playedMin: number; average: number | null; full: number }): string {
  const parts = [`${count} ${count === 1 ? "game" : "games"}${year === "all" ? "" : ` in ${year}`}`];
  if (playedMin) parts.push(`${formatDuration(playedMin)} of play`);
  if (average != null) parts.push(`${average.toFixed(1)} average score`);
  if (full) parts.push(`${full} at 100%`);
  return `${parts.join(", ")}.${count < total ? ` ${total} in total.` : ""}`;
}

/** The titles finished in each month, one row per year (the chosen year, or every year that has any). Newest first. */
export function wallMonths(done: readonly { completedOn: string | undefined; title: string }[], year: number | "all"): { year: number; months: { titles: string[] }[] }[] {
  const years = year === "all" ? [...new Set(done.flatMap((d) => (d.completedOn ? [Number(d.completedOn.slice(0, 4))] : [])))].sort((a, b) => b - a) : [year];
  return years.map((y) => ({
    year: y,
    months: Array.from({ length: 12 }, (_, m) => {
      const prefix = `${y}-${String(m + 1).padStart(2, "0")}`;
      return { titles: done.filter((d) => d.completedOn?.startsWith(prefix)).map((d) => d.title) };
    }),
  }));
}

/** A game's minutes on each of the last `days` days ending today, oldest first, and on how many it was played. */
export function gameDays(sessions: readonly { gameId: number; playedOn: string; minutes: number }[], gameId: number, today: string, days = 28): { days: { date: string; minutes: number }[]; played: number } {
  const out = Array.from({ length: days }, (_, i) => ({ date: addDays(today, i - days + 1), minutes: 0 }));
  const at = new Map(out.map((d) => [d.date, d]));
  for (const s of sessions) {
    const d = s.gameId === gameId ? at.get(s.playedOn) : undefined;
    if (d) d.minutes += s.minutes;
  }
  return { days: out, played: out.filter((d) => d.minutes > 0).length };
}

/** The sentence under a progress bar: when the game would be done at its pace, or why there is no date. */
export function paceLine(r: PlayingRow, ongoing: boolean, today: string): string {
  if (r.onHold) return "On hold.";
  if (ongoing) return "Ongoing, so there is no finish line.";
  if (r.targetMin == null) return "No target time for this game yet.";
  if (r.playedMin >= r.targetMin) return `Past its ${targetWords(r.target)}.`;
  if (r.paceMinPerWeek && r.estFinish) return `At ${formatDuration(Math.round(r.paceMinPerWeek))} a week, done around ${shortDate(r.estFinish, today)}.`;
  const why = r.daysActive == null ? "no start date" : r.daysActive <= 0 ? "started today" : r.playedMin > 0 ? "nothing logged since the start" : "nothing logged yet";
  return `No finish date yet: ${why}.`;
}
