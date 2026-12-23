import { addDays } from "../dates.ts";
import type { Achievement } from "../types.ts";
import type { Run } from "./runs.ts";

/** What a run needs to say which unlocks are its own. */
export type AchievementRun = Pick<Run, "key" | "status" | "startedOn" | "endedOn">;
export type RunUnlock = Pick<Achievement, "id" | "status" | "unlockedOn" | "rarityPct">;

export type MilestoneKind = "first" | "half" | "every";
export const MILESTONE_LABEL: Record<MilestoneKind, string> = {
  first: "First achievement",
  half: "Half of all achievements",
  every: "Every achievement",
};

export interface RunMilestone<A> {
  kind: MilestoneKind;
  date: string;
  achievement: A;
}

export interface RunAchievements<A> {
  /** Oldest first. */
  list: A[];
  count: number;
  /** The one the fewest players have (ties: the earliest); null when no rarity is known. */
  rarest: A | null;
  /** Counted over the whole game's list, shown in the run it was reached in. */
  milestones: RunMilestone<A>[];
  /** False when the count can't be told: no achievements at all, only undated unlocks, or a run whose days are unknown. */
  known: boolean;
}

export interface AchievementsByRun<A> {
  /** By run key. */
  byRun: Map<string, RunAchievements<A>>;
  /** Unlocked on a date that is in no run. */
  outside: number;
  /** Unlocked with no date, so no run can be given it. */
  undated: number;
}

/**
 * The days that count as each run (both ends included), or null when they can't be told. `runs` are oldest first.
 * No start: the first run has everything up to its end; a later one begins the day after the run before it ended.
 * No end on a closed run: up to the day before the next run starts.
 */
function runDays(runs: readonly AchievementRun[], today: string): ({ from: string; to: string } | null)[] {
  return runs.map((r, i) => {
    const prev = runs[i - 1];
    const next = runs[i + 1]?.startedOn;
    const prevEnd = prev?.status === "playing" ? today : prev?.endedOn;
    // "" sorts before every date.
    const from = r.startedOn ?? (!prev ? "" : prevEnd ? addDays(prevEnd, 1) : null);
    const to = r.status === "playing" ? today : (r.endedOn ?? (next ? addDays(next, -1) : null));
    return from === null || to === null || from > to ? null : { from, to };
  });
}

/** Each dated unlock goes to at most one run: the earliest run whose days hold it. */
export function achievementsByRun<A extends RunUnlock>(runs: readonly AchievementRun[], achievements: readonly A[], today: string): AchievementsByRun<A> {
  const unlocked = achievements.filter((a) => a.status === "Unlocked");
  const dated = unlocked
    .filter((a): a is A & { unlockedOn: string } => a.unlockedOn !== null)
    .sort((a, b) => a.unlockedOn.localeCompare(b.unlockedOn) || a.id - b.id);
  const days = runDays(runs, today);
  const lists: (A & { unlockedOn: string })[][] = runs.map(() => []);
  let outside = 0;
  for (const a of dated) {
    const i = days.findIndex((d) => d !== null && a.unlockedOn >= d.from && a.unlockedOn <= d.to);
    if (i < 0) outside++;
    else lists[i]!.push(a);
  }

  // Which unlock was first or half way can't be told when one of them has no date, so then there are no milestones.
  const marks: { kind: MilestoneKind; a: A & { unlockedOn: string } }[] = [];
  if (dated.length && dated.length === unlocked.length) {
    marks.push({ kind: "first", a: dated[0]! });
    // With four or more, half way is never the same unlock as the first or the last.
    const half = achievements.length >= 4 ? dated[Math.ceil(achievements.length / 2) - 1] : undefined;
    if (half) marks.push({ kind: "half", a: half });
    if (unlocked.length === achievements.length) marks.push({ kind: "every", a: dated[dated.length - 1]! });
  }

  const countable = achievements.length > 0 && (unlocked.length === 0 || dated.length > 0);
  const byRun = new Map<string, RunAchievements<A>>(
    runs.map((r, i) => {
      const list = lists[i]!;
      return [
        r.key,
        {
          list,
          count: list.length,
          rarest: list.reduce<A | null>((best, a) => (a.rarityPct !== null && (best === null || a.rarityPct < best.rarityPct!) ? a : best), null),
          milestones: marks.filter((m) => list.includes(m.a)).map((m) => ({ kind: m.kind, date: m.a.unlockedOn, achievement: m.a })),
          known: countable && days[i] !== null,
        },
      ];
    }),
  );
  return { byRun, outside, undated: unlocked.length - dated.length };
}
