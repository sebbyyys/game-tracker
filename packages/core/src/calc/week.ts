import { addDays } from "../dates.ts";

/** Monday of the week that holds `iso` (weeks run Monday to Sunday). */
export function weekStartOf(iso: string): string {
  const wd = (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(iso, -wd);
}

export interface WeekUnlock {
  id?: number;
  gameId: number;
  name: string;
  unlockedOn: string;
}

export interface WeekSummary {
  /** Monday of this week and of last week. */
  weekStart: string;
  prevStart: string;
  thisMin: number;
  lastMin: number;
  /** Last week from Monday up to the same weekday as today (the whole of it on a Sunday). */
  lastToDateMin: number;
  /** This week minus the same days of last week (lastToDateMin), in minutes. */
  deltaMin: number;
  /** Sessions logged this week (rows with time). */
  sessions: number;
  /** Days with play this week. */
  days: number;
  unlockCount: number;
  /** The newest three unlocks this week. */
  unlocks: WeekUnlock[];
}

/** The dashboard's "This week" numbers. `today` is the user's local day (already time-zone aware). */
export function weekSummary(
  sessions: readonly { playedOn: string; minutes: number }[],
  achievements: readonly { id?: number; gameId: number; name: string; unlockedOn: string | null }[],
  today: string,
): WeekSummary {
  const weekStart = weekStartOf(today);
  const prevStart = addDays(weekStart, -7);
  const prevSameDay = addDays(today, -7);
  let thisMin = 0;
  let lastMin = 0;
  let lastToDateMin = 0;
  let count = 0;
  const days = new Set<string>();
  for (const s of sessions) {
    if (!(s.minutes > 0) || s.playedOn > today) continue;
    if (s.playedOn >= weekStart) {
      thisMin += s.minutes;
      count++;
      days.add(s.playedOn);
    } else if (s.playedOn >= prevStart) {
      lastMin += s.minutes;
      if (s.playedOn <= prevSameDay) lastToDateMin += s.minutes;
    }
  }
  const unlocks = achievements
    .filter((a): a is typeof a & { unlockedOn: string } => !!a.unlockedOn && a.unlockedOn >= weekStart && a.unlockedOn <= today)
    .sort((a, b) => (a.unlockedOn < b.unlockedOn ? 1 : a.unlockedOn > b.unlockedOn ? -1 : (b.id ?? 0) - (a.id ?? 0)));
  return { weekStart, prevStart, thisMin, lastMin, lastToDateMin, deltaMin: thisMin - lastToDateMin, sessions: count, days: days.size, unlockCount: unlocks.length, unlocks: unlocks.slice(0, 3) };
}
