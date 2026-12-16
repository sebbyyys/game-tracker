import { addDays, formatDuration } from "@gt/core";

/** Minutes per day for the last 7 days, oldest first, today last. */
export function weekMinutes(sessions: readonly { playedOn: string; minutes: number }[], today: string): number[] {
  const first = addDays(today, -6);
  const out = [0, 0, 0, 0, 0, 0, 0];
  for (const s of sessions) {
    if (s.playedOn < first || s.playedOn > today) continue;
    const i = 6 - Math.round((Date.parse(today) - Date.parse(s.playedOn)) / 86_400_000);
    if (i >= 0 && i < 7) out[i] = (out[i] ?? 0) + s.minutes;
  }
  return out;
}

/** "2h 30m in the last 7 days", or "Nothing logged in the last 7 days". */
export function weekSummary(days: readonly number[]): string {
  const total = days.reduce((a, b) => a + b, 0);
  return total === 0 ? "Nothing logged in the last 7 days" : `${formatDuration(total)} in the last 7 days`;
}

/** The game's "keep going" pick: the most recently played one that isn't on hold, else the first active one. */
export function continuePick<T extends { row: { lastPlayedOn: string | null } }>(active: readonly T[]): T | undefined {
  return active.reduce<T | undefined>((best, i) => (!best || (i.row.lastPlayedOn ?? "") > (best.row.lastPlayedOn ?? "") ? i : best), undefined);
}
