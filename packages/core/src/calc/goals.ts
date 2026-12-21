import type { GoalsSettings, TrackerData } from "../types.ts";
import { mondayOf, type SessionPoint } from "./charts.ts";

// Optional extra goals (this week / this month). Pure: data + sessions + today in, progress rows out. Weeks start on Monday.

export type GoalKind = "weekHours" | "monthHours" | "monthAchievements" | "monthGames";

export const GOAL_KINDS: GoalKind[] = ["weekHours", "monthHours", "monthAchievements", "monthGames"];

export interface ExtraGoal {
  kind: GoalKind;
  label: string;
  /** Hours for the hour goals (one decimal), otherwise a count. */
  done: number;
  goal: number;
  /** done / goal, uncapped. */
  pct: number;
  /** First day of the period (Monday or the 1st). */
  from: string;
}

const LABELS: Record<GoalKind, string> = {
  weekHours: "Hours this week",
  monthHours: "Hours this month",
  monthAchievements: "Achievements this month",
  monthGames: "Games finished this month",
};

export const goalLabel = (k: GoalKind): string => LABELS[k];

/** First session date the goals need (the earlier of this week's Monday and the 1st of the month). */
export function goalsSessionsFrom(today: string): string {
  const monday = mondayOf(today);
  const first = `${today.slice(0, 7)}-01`;
  return monday < first ? monday : first;
}

const hours = (min: number) => Math.round((min / 60) * 10) / 10;

/** Progress for each goal that is switched on, in a fixed order. */
export function computeExtraGoals(data: TrackerData, sessions: SessionPoint[], goals: GoalsSettings | undefined, today: string): ExtraGoal[] {
  const monday = mondayOf(today);
  const first = `${today.slice(0, 7)}-01`;
  const minutesFrom = (from: string) => sessions.filter((s) => s.playedOn >= from && s.playedOn <= today).reduce((n, s) => n + s.minutes, 0);
  const inMonth = (iso: string | null | undefined) => !!iso && iso >= first && iso <= today;
  const done: Record<GoalKind, () => number> = {
    weekHours: () => hours(minutesFrom(monday)),
    monthHours: () => hours(minutesFrom(first)),
    monthAchievements: () => data.achievements.filter((a) => inMonth(a.unlockedOn)).length,
    monthGames: () => data.completions.filter((c) => inMonth(c.completedOn)).length,
  };
  const out: ExtraGoal[] = [];
  for (const kind of GOAL_KINDS) {
    const goal = goals?.[kind];
    if (goal == null || !(goal > 0)) continue;
    const d = done[kind]();
    out.push({ kind, label: LABELS[kind], done: d, goal, pct: d / goal, from: kind === "weekHours" ? monday : first });
  }
  return out;
}

