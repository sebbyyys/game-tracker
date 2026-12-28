/** Pure helpers for the Lamplight dashboard: what an evening is, the hero's sentences and the goal zones. */
import { addDays, formatDuration, pluralize, type Target } from "@gt/core";

/** Fewer days with play than this is too little history to say what an evening is. */
export const EVENING_MIN_DAYS = 5;

/** The usual length of an evening's play: the median of the minutes played per day, to 5 minutes. Null with too little history. */
export function usualEvening(sessions: readonly { playedOn: string; minutes: number }[]): number | null {
  const days = new Map<string, number>();
  for (const s of sessions) if (s.minutes > 0) days.set(s.playedOn, (days.get(s.playedOn) ?? 0) + s.minutes);
  if (days.size < EVENING_MIN_DAYS) return null;
  const v = [...days.values()].sort((a, b) => a - b);
  const mid = v.length >> 1;
  const median = v.length % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
  return Math.max(5, Math.round(median / 5) * 5);
}

export function eveningsText(minutes: number, evening: number | null): string | null {
  if (!evening || minutes <= 0) return null;
  const n = Math.max(1, Math.round(minutes / evening));
  return `about ${n} ${n === 1 ? "evening" : "evenings"}`;
}

const TO_THE: Record<Target, string> = { Main: "to the end of the main story", "Main+Extra": "to the end of the main story and extras", "100%": "to 100%" };
const PAST: Record<Target, string> = { Main: "You're past the main story length.", "Main+Extra": "You're past the length with extras.", "100%": "You're past the 100% length." };

/**
 * The one plain sentence (or three) under the hero's title. `ago` is "today", "3 days ago" and the like; null when never
 * played. With progress towards game length off, `targetMin` is null and `length` says how long the game is instead.
 */
export function heroFacts(f: { area: string | null; ago: string | null; playedMin: number; targetMin: number | null; length?: string | null; target: Target; ongoing: boolean; evening: number | null; unlocked: number; achievements: number }): string {
  const area = f.area?.trim().replace(/[.!?]+$/, "");
  const where = f.ago ? (area ? `In ${area}, last played ${f.ago}.` : `Last played ${f.ago}.`) : area ? `In ${area}.` : "Not played yet.";
  const out = [where];
  if (!f.ongoing && f.targetMin != null && f.targetMin > 0) {
    const left = f.targetMin - f.playedMin;
    const ev = eveningsText(left, f.evening);
    out.push(left > 0 ? `${formatDuration(left)} ${TO_THE[f.target]}${ev ? `, ${ev}` : ""}.` : PAST[f.target]);
  }
  if (f.length) out.push(`${f.length}.`);
  if (f.achievements > 0) out.push(`${f.unlocked} of ${pluralize(f.achievements, "achievement")}.`);
  return out.join(" ");
}

/** Within this much of the end a game "is only" that far from it. */
const NEARLY = 6 * 60;

export interface Verdict {
  before: string;
  /** The game the sentence names, drawn as a button between `before` and `after`. */
  game?: { id: number; title: string };
  after: string;
}

/** Where the year's goal stands, and the game on the go that is closest to done, or (progress off) the one last played. */
export function verdict(v: { done: number; goal: number; year: number; near: { id: number; title: string; left: number } | null; recent?: { id: number; title: string } | null; /** Said first, when nothing else on the page says it. */ weekMin?: number }): Verdict {
  const game = v.near ? { id: v.near.id, title: v.near.title } : undefined;
  const left = v.near ? formatDuration(v.near.left) : "";
  const week = v.weekMin ? `You've played ${formatDuration(v.weekMin)} this week` : "";
  if (v.done >= v.goal) {
    const head = week ? `${week}, and your ${v.year} goal of ${v.goal} ${v.goal === 1 ? "game" : "games"} is done.` : `You've finished ${v.done} ${v.done === 1 ? "game" : "games"} in ${v.year}, so your goal of ${v.goal} is done.`;
    if (v.recent) return { before: `${head} You last played `, game: v.recent, after: "." };
    return game ? { before: `${head} `, game, after: ` is ${left} from the end.` } : { before: head, after: "" };
  }
  const need = v.goal - v.done;
  const goalSays = need === 1 ? `One more finished game makes your ${v.goal} for ${v.year}` : `${need} more finished games make your ${v.goal} for ${v.year}`;
  const head = week ? `${week}; ${goalSays.replace(/^One/, "one")}` : goalSays;
  if (v.recent) return { before: `${head}, and you last played `, game: v.recent, after: "." };
  if (!game) return { before: `${head}.`, after: "" };
  return { before: `${head}, and `, game, after: v.near!.left <= NEARLY ? ` is only ${left} from the end.` : ` is the closest, with ${left} to go.` };
}

export type ZoneState = "behind" | "on" | "ahead" | "done";

/** A goal as a bar in three zones: behind the pace for today, on it, and ahead. Positions are percentages of the bar. */
export function zones(value: number, goal: number, expected: number, slack: number) {
  const max = Math.max(goal, value) || 1;
  const at = (v: number) => Math.round(Math.max(0, Math.min(100, (v / max) * 100)) * 10) / 10;
  const state: ZoneState = value >= goal ? "done" : value < expected - slack ? "behind" : value > expected + slack ? "ahead" : "on";
  return { lo: at(expected - slack), hi: at(expected + slack), at: at(value), goalAt: at(goal), state };
}

/** How far through the current week or month today is, 0 to 1, today included. */
export function elapsed(period: "week" | "month", today: string): number {
  const d = new Date(`${today}T00:00:00Z`);
  if (period === "week") return (((d.getUTCDay() + 6) % 7) + 1) / 7;
  return d.getUTCDate() / new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
}

/** The range the evening length is read from. */
export const EVENING_DAYS = 180;
export const eveningFrom = (today: string) => addDays(today, -EVENING_DAYS);

/** Completed's line under the title: how many, how they scored and the long one. */
export function doneSentence(rows: readonly { title: string; score: number | null; playedMin: number | null }[], year: number | "all"): string {
  if (!rows.length) return year === "all" ? "Nothing finished yet." : `Nothing finished in ${year}.`;
  const scores = rows.map((r) => r.score).filter((s): s is number => s != null);
  const scored = scores.length ? `, scored ${(scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1)} out of 10 on average` : "";
  const longest = rows.reduce((a, b) => ((b.playedMin ?? 0) > (a.playedMin ?? 0) ? b : a));
  const long = rows.length > 1 && longest.playedMin ? ` ${longest.title} was the long one at ${formatDuration(longest.playedMin)}.` : "";
  return `${rows.length} ${rows.length === 1 ? "game" : "games"} finished${year === "all" ? "" : ` in ${year}`}${scored}.${long}`;
}
