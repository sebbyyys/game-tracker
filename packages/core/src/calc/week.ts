import { addDays } from "../dates.ts";
import { formatDuration } from "../durations.ts";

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

/** The dashboard's one-line summary of the week: plain text with the games it names as parts of their own. */
export type WeekPart = string | { id: number; title: string };

/**
 * "You've played 5h 20m over 3 days this week, mostly X, and finished Y." Null when there is nothing to say about this
 * week or the last one. It never compares the weeks (the This week strip does) and never mentions goals or game length.
 */
export function weekSentence(
  sessions: readonly { gameId: number; title: string; playedOn: string; minutes: number }[],
  finishes: readonly { gameId: number; title: string; completedOn: string }[],
  today: string,
): WeekPart[] | null {
  const w = weekSummary(sessions, [], today);

  /** "mostly X" (the game with the most time) or, with only one game, "all of it X". */
  const mostly = (from: string, to: string): WeekPart[] => {
    const by = new Map<number, { id: number; title: string; min: number; last: string }>();
    for (const s of sessions) {
      if (!(s.minutes > 0) || s.playedOn < from || s.playedOn > to) continue;
      const g = by.get(s.gameId) ?? { id: s.gameId, title: s.title, min: 0, last: s.playedOn };
      g.min += s.minutes;
      if (s.playedOn > g.last) g.last = s.playedOn;
      by.set(s.gameId, g);
    }
    const [top] = [...by.values()].sort((a, b) => b.min - a.min || b.last.localeCompare(a.last) || a.id - b.id);
    return [by.size > 1 ? "mostly " : "all of it ", { id: top!.id, title: top!.title }];
  };

  const done = new Map<number, { id: number; title: string }>();
  for (const f of [...finishes].sort((a, b) => a.completedOn.localeCompare(b.completedOn) || a.gameId - b.gameId))
    if (f.completedOn >= w.weekStart && f.completedOn <= today) done.set(f.gameId, { id: f.gameId, title: f.title });
  const games = [...done.values()];
  const finished: WeekPart[] = games.length > 2 ? [`${games.length} games`] : games.length === 2 ? [games[0]!, " and ", games[1]!] : games;

  if (w.thisMin > 0) {
    const days = w.days > 1 ? ` over ${w.days} days` : "";
    const top = mostly(w.weekStart, today);
    // The one game finished is the one just named: "it", not its name again.
    const same = games.length === 1 && top.some((x) => typeof x === "object" && x.id === games[0]!.id);
    return [
      `You've played ${formatDuration(w.thisMin)}${days} this week, `,
      ...top,
      ...(finished.length ? [", and finished ", ...(same ? ["it"] : finished)] : []),
      ".",
    ];
  }
  if (finished.length) return ["You finished ", ...finished, " this week."];
  if (w.lastMin > 0)
    return [`Nothing logged yet this week. Last week you played ${formatDuration(w.lastMin)}, `, ...mostly(w.prevStart, addDays(w.weekStart, -1)), "."];
  return null;
}
