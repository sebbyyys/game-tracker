import type { Achievement } from "../types.ts";

/** Unlock progress for one game. */
export interface AchievementSummary {
  gameId: number;
  total: number;
  unlocked: number;
  /** unlocked / total, 0–1 (0 when total is 0). */
  pct: number;
  /** unlocked === total && total > 0 */
  complete: boolean;
}

/** Unlock totals over any set of achievements. */
export interface AchievementTotals {
  unlocked: number;
  total: number;
  /** null when there are no achievements. */
  pct: number | null;
}

/** One summary per gameId (ordered by gameId) with total, unlocked, pct and complete flag. */
export function achievementSummary(achievements: readonly Achievement[]): AchievementSummary[] {
  const byGame = new Map<number, { total: number; unlocked: number }>();
  for (const a of achievements) {
    const s = byGame.get(a.gameId) ?? { total: 0, unlocked: 0 };
    s.total++;
    if (a.status === "Unlocked") s.unlocked++;
    byGame.set(a.gameId, s);
  }
  return [...byGame.entries()]
    .sort(([a], [b]) => a - b)
    .map(([gameId, { total, unlocked }]) => ({
      gameId,
      total,
      unlocked,
      pct: total > 0 ? unlocked / total : 0,
      complete: total > 0 && unlocked === total,
    }));
}

/** Unlocked / total across all given achievements; pct null when there are none. */
export function achievementTotals(achievements: readonly Achievement[]): AchievementTotals {
  const total = achievements.length;
  const unlocked = achievements.filter((a) => a.status === "Unlocked").length;
  return { unlocked, total, pct: total > 0 ? unlocked / total : null };
}

/** Rare = known rarity under 5 %. */
export function isRare(a: Achievement): boolean {
  return a.rarityPct !== null && a.rarityPct < 5;
}

/** "unlocked / total" (e.g. "2 / 4"), or "-" when the game has no achievements. */
export function achievementsLabel(summary: Pick<AchievementSummary, "unlocked" | "total"> | null | undefined): string {
  return summary && summary.total > 0 ? `${summary.unlocked} / ${summary.total}` : "-";
}
