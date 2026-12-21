/**
 * "Wrapped": one year of gaming in numbers. Pure; built from completions, play sessions (every "+ time" you log),
 * achievements and the backlog. Sessions only exist from when you started logging time in this app, so the
 * time-based parts say how many days they cover rather than pretending to be complete.
 */
import { addDays, daysBetween, monthOf, yearOf } from "../dates.ts";
import type { Settings, TrackerData } from "../types.ts";


/** One logged play session (POST /api/playthroughs/{id}/sessions), with its game. */
export interface SessionRecord {
  gameId: number;
  playedOn: string;
  minutes: number;
}

export interface WrappedGame {
  gameId: number;
  title: string;
  minutes: number;
}

export interface WrappedCompletion {
  gameId: number;
  title: string;
  completedOn: string;
  score: number | null;
  playedMin: number | null;
  hundredPercent: boolean;
  platform: string | null;
}

export interface Wrapped {
  year: number;
  /** Nothing completed, logged or unlocked that year. */
  empty: boolean;
  completions: WrappedCompletion[];
  completedCount: number;
  /** Distinct games among the year's completions (a game finished twice counts once). */
  uniqueGames: number;
  goal: { goal: number; done: number; reached: boolean };
  hundredPercentCount: number;
  /** Mean score of rated completions, 1 dp; null when none rated. */
  avgScore: number | null;
  /** Highest score, then most hours. */
  favourite: WrappedCompletion | null;
  /** Hours from completions' "time played" (what the dashboard uses). */
  completedPlayedMin: number;
  /** From logged sessions. */
  sessions: {
    count: number;
    minutes: number;
    daysPlayed: number;
    /** First and last logged day this year (the period session numbers cover). */
    firstDay: string | null;
    lastDay: string | null;
    longestStreak: { days: number; from: string; to: string } | null;
    biggestDay: { date: string; minutes: number } | null;
    topGames: WrappedGame[];
    /** Minutes per weekday, Monday first. */
    byWeekday: number[];
  };
  /** Index 0 = January. */
  byMonth: { completions: number; minutes: number }[];
  busiestMonth: number | null;
  platforms: { name: string; count: number }[];
  genres: { name: string; count: number }[];
  /** Replays (a game finished again after an earlier finish), the longest run that ended this year, and runs set aside. */
  runs: {
    replays: number;
    longest: { gameId: number; title: string; days: number } | null;
    dropped: number;
    shelved: number;
  };
  /** Busiest Monday-to-Sunday week of logged sessions. */
  busiestWeek: { from: string; minutes: number } | null;
  achievements: { unlocked: number; rarest: { name: string; gameId: number; title: string; rarityPct: number } | null };
  backlog: { added: number; finishedFromBacklog: number };
}

const counts = (names: (string | null)[]) => {
  const m = new Map<string, number>();
  for (const n of names) if (n) m.set(n, (m.get(n) ?? 0) + 1);
  return [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
};

/** Monday = 0 … Sunday = 6, for an ISO date (UTC calendar maths, no time zone involved). */
const weekday = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;

export function computeWrapped(data: TrackerData, sessions: readonly SessionRecord[], settings: Settings, year: number): Wrapped {
  const games = new Map(data.games.map((g) => [g.id, g]));
  const inYear = (d: string | null | undefined) => !!d && yearOf(d) === year;

  const completions: WrappedCompletion[] = data.completions
    .filter((c) => inYear(c.completedOn) && games.has(c.gameId))
    .map((c) => {
      const g = games.get(c.gameId)!;
      return { gameId: g.id, title: g.title, completedOn: c.completedOn, score: c.score, playedMin: c.playedMin, hundredPercent: !!c.hundredPercent, platform: g.platform };
    })
    .sort((a, b) => a.completedOn.localeCompare(b.completedOn) || a.title.localeCompare(b.title));

  const rated = completions.filter((c) => c.score !== null);
  const avgScore = rated.length ? Math.round((rated.reduce((s, c) => s + c.score!, 0) / rated.length) * 10) / 10 : null;
  const favourite =
    [...rated].sort((a, b) => b.score! - a.score! || (b.playedMin ?? 0) - (a.playedMin ?? 0) || a.completedOn.localeCompare(b.completedOn))[0] ?? null;

  // Sessions
  const yearSessions = sessions.filter((s) => inYear(s.playedOn) && s.minutes > 0);
  const byDay = new Map<string, number>();
  const byGame = new Map<number, number>();
  const byWeekday = [0, 0, 0, 0, 0, 0, 0];
  for (const s of yearSessions) {
    byDay.set(s.playedOn, (byDay.get(s.playedOn) ?? 0) + s.minutes);
    byGame.set(s.gameId, (byGame.get(s.gameId) ?? 0) + s.minutes);
    byWeekday[weekday(s.playedOn)]! += s.minutes;
  }
  const days = [...byDay.keys()].sort();
  let longestStreak: Wrapped["sessions"]["longestStreak"] = null;
  for (let i = 0; i < days.length; ) {
    let j = i;
    while (j + 1 < days.length && daysBetween(days[j]!, days[j + 1]!) === 1) j++;
    const len = j - i + 1;
    if (!longestStreak || len > longestStreak.days) longestStreak = { days: len, from: days[i]!, to: days[j]! };
    i = j + 1;
  }
  let biggestDay: Wrapped["sessions"]["biggestDay"] = null;
  for (const [date, minutes] of byDay) {
    if (!biggestDay || minutes > biggestDay.minutes || (minutes === biggestDay.minutes && date < biggestDay.date)) biggestDay = { date, minutes };
  }
  const topGames = [...byGame.entries()]
    .filter(([id]) => games.has(id))
    .map(([gameId, minutes]) => ({ gameId, title: games.get(gameId)!.title, minutes }))
    .sort((a, b) => b.minutes - a.minutes || a.title.localeCompare(b.title))
    .slice(0, 5);

  // Months
  const byMonth = Array.from({ length: 12 }, () => ({ completions: 0, minutes: 0 }));
  for (const c of completions) byMonth[monthOf(c.completedOn) - 1]!.completions++;
  for (const s of yearSessions) byMonth[monthOf(s.playedOn) - 1]!.minutes += s.minutes;
  let busiestMonth: number | null = null;
  byMonth.forEach((m, i) => {
    if (m.completions === 0 && m.minutes === 0) return;
    const best = busiestMonth === null ? null : byMonth[busiestMonth]!;
    if (!best || m.completions > best.completions || (m.completions === best.completions && m.minutes > best.minutes)) busiestMonth = i;
  });

  // Achievements
  const unlocked = data.achievements.filter((a) => a.status === "Unlocked" && inYear(a.unlockedOn) && games.has(a.gameId));
  const rarestA = unlocked.filter((a) => a.rarityPct !== null).sort((a, b) => a.rarityPct! - b.rarityPct! || a.name.localeCompare(b.name))[0];
  const rarest = rarestA ? { name: rarestA.name, gameId: rarestA.gameId, title: games.get(rarestA.gameId)!.title, rarityPct: rarestA.rarityPct! } : null;

  const addedToBacklog = data.games.filter((g) => inYear(g.addedOn) && g.origin === "backlog").length;
  const finishedFromBacklog = completions.filter((c) => games.get(c.gameId)!.origin === "backlog").length;
  const completedPlayedMin = completions.reduce((s, c) => s + (c.playedMin ?? 0), 0);
  const sessionMinutes = yearSessions.reduce((s, x) => s + x.minutes, 0);

  // Runs: closed playthroughs that ended this year (finished, dropped or shelved), and replays.
  const endOf = (p: TrackerData["playthroughs"][number]) =>
    p.endedOn ?? data.completions.find((c) => c.playthroughId === p.id)?.completedOn ?? null;
  let longest: Wrapped["runs"]["longest"] = null;
  let dropped = 0;
  let shelved = 0;
  for (const p of data.playthroughs) {
    const end = endOf(p);
    if (!end || !inYear(end) || !games.has(p.gameId)) continue;
    if (p.result === "dropped") dropped++;
    else if (p.result === "shelved") shelved++;
    if (p.startedOn) {
      const d = daysBetween(p.startedOn, end) + 1;
      if (d > 0 && (!longest || d > longest.days)) longest = { gameId: p.gameId, title: games.get(p.gameId)!.title, days: d };
    }
  }
  const replays = data.completions.filter(
    (c) => games.has(c.gameId) && inYear(c.completedOn) && data.completions.some((o) => o.id !== c.id && o.gameId === c.gameId && (o.completedOn < c.completedOn || (o.completedOn === c.completedOn && o.id < c.id))),
  ).length;

  // Busiest week (Monday start)
  const weekMin = new Map<string, number>();
  for (const [date, minutes] of byDay) {
    const from = addDays(date, -weekday(date));
    weekMin.set(from, (weekMin.get(from) ?? 0) + minutes);
  }
  let busiestWeek: Wrapped["busiestWeek"] = null;
  for (const [from, minutes] of weekMin) {
    if (!busiestWeek || minutes > busiestWeek.minutes || (minutes === busiestWeek.minutes && from < busiestWeek.from)) busiestWeek = { from, minutes };
  }

  return {
    year,
    empty: completions.length === 0 && yearSessions.length === 0 && unlocked.length === 0,
    completions,
    completedCount: completions.length,
    uniqueGames: new Set(completions.map((c) => c.gameId)).size,
    goal: { goal: settings.yearlyGoal, done: completions.length, reached: completions.length >= settings.yearlyGoal },
    hundredPercentCount: completions.filter((c) => c.hundredPercent).length,
    avgScore,
    favourite,
    completedPlayedMin,
    sessions: {
      count: yearSessions.length,
      minutes: sessionMinutes,
      daysPlayed: days.length,
      firstDay: days[0] ?? null,
      lastDay: days.at(-1) ?? null,
      longestStreak,
      biggestDay,
      topGames,
      byWeekday,
    },
    byMonth,
    busiestMonth,
    platforms: counts(completions.map((c) => c.platform)),
    genres: counts(completions.map((c) => games.get(c.gameId)!.genre)),
    runs: { replays, longest, dropped, shelved },
    busiestWeek,
    achievements: { unlocked: unlocked.length, rarest },
    backlog: { added: addedToBacklog, finishedFromBacklog },
  };
}

/** Years with anything to show, newest first (for the year switcher). */
export function wrappedYears(data: TrackerData, sessions: readonly SessionRecord[]): number[] {
  const ys = new Set<number>();
  for (const c of data.completions) ys.add(yearOf(c.completedOn));
  for (const s of sessions) ys.add(yearOf(s.playedOn));
  for (const a of data.achievements) if (a.unlockedOn && a.status === "Unlocked") ys.add(yearOf(a.unlockedOn));
  return [...ys].sort((a, b) => b - a);
}

