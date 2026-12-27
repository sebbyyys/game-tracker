import { dayOfYear, daysBetween, daysInYear, monthOf, yearOf } from "../dates.ts";
import type { Completion, Game, Playthrough, PriorityKey, Settings, TrackerData } from "../types.ts";
import { PRIORITIES, UNSET_PRIORITY } from "../types.ts";
import { achievementTotals, type AchievementTotals } from "./achievements.ts";
import { isBacklog, isPickEligible, isWishlist, lengthBucket, rankPicks } from "./backlog.ts";
import { paceVsHltb, stars } from "./completed.ts";
import type { WeeklyPace } from "./forecast.ts";
import type { ExtraGoal } from "./goals.ts";
import { playingRow, type PlayingRow } from "./playing.ts";
import { isFirstRun } from "./runs.ts";
import { nextOrder, nextReason } from "./what-next.ts";

// ---------------------------------------------------------------------------------------------
// Result types. Durations are minutes, ratios/shares are 0–1 numbers; the UI does all formatting.
// ---------------------------------------------------------------------------------------------

export interface DashboardTiles {
  backlog: { value: number; owned: number; wishlist: number };
  nowPlaying: { value: number; hoursLeftMin: number };
  /** value = games completed; completions = completion records (one per run); uniqueGames = distinct games among them. */
  completedAllTime: { value: number; hundredPercent: number; fromBacklog: number; completions: number; uniqueGames: number };
  /** pct = value / goal, uncapped. */
  doneInStatsYear: { value: number; goal: number; pct: number | null };
  avgScore: { value: number | null; rated: number; nineOrMore: number };
  /** value in minutes; avgPerFinishedMin skips completions without playedMin. */
  hoursLogged: { value: number; avgPerFinishedMin: number | null };
  backlogMainMin: { value: number; hltb100Min: number };
  timeToClearYears: { value: number | null; hoursPerWeek: number };
  avgBacklogMainMin: { value: number | null };
  /** The owned part of the backlog (what the Backlog page shows by default): count, main story minutes and time to clear. */
  ownedBacklog: { value: number; mainMin: number; hltb100Min: number; timeToClearYears: number | null };
  quickWins: { value: number; underHours: number };
  daysSinceLastFinish: { value: number | null; gameId: number | null; title: string | null };
  onPaceFor: { value: number; gamesPerMonth: number };
}

export interface GoalProgress {
  done: number;
  goal: number;
  /** done / goal, uncapped; null when goal is 0. */
  pct: number | null;
  /**
   * Games that should be finished by today to reach the goal at an even pace: round(goal × dayOfYear / daysInYear)
   * for the current year, the whole goal for a past stats year, null for a future one.
   */
  expectedByToday: number | null;
  /** expectedByToday − done when positive, else 0. */
  behind: number;
}

export interface UpNextItem {
  gameId: number;
  title: string;
  platform: string | null;
  hltbMainMin: number | null;
  bucket: string | null;
  /** Pick score and pick rank (the optional "Pick" columns); the list itself is in "Next" order. */
  score: number;
  rank: number;
  /** HLTB main hours / hoursPerWeek; null without main. */
  weeksToFinish: number | null;
  /** Place in the one "Next" order: 1, 2, 3, with no ties (calc/what-next.ts). */
  place: number;
  priority: PriorityKey;
  /** Why it is there, strongest first, as nextOrder gives them. */
  reasons: string[];
  /** The same as one line: "High priority, short". Empty when nothing stands out. */
  reason: string;
}

export interface RecentCompletion {
  completionId: number;
  gameId: number;
  title: string;
  platform: string | null;
  completedOn: string;
  score: number | null;
  stars: number | null;
  playedMin: number | null;
}

export interface GameMinutesFact {
  gameId: number;
  title: string;
  minutes: number;
}

export interface GameYearFact {
  gameId: number;
  title: string;
  releaseYear: number;
}

export interface PerfectFact {
  completionId: number;
  gameId: number;
  title: string;
  completedOn: string;
}

export interface QuickFacts {
  longestUnplayed: GameMinutesFact | null;
  shortestUnplayed: GameMinutesFact | null;
  oldestUnplayed: GameYearFact | null;
  newestUnplayed: GameYearFact | null;
  mostRecentPerfect: PerfectFact | null;
  replaysWaiting: number;
  wishlistCount: number;
  avgPaceVsHltb: number | null;
  achievements: AchievementTotals;
  completionsThisMonth: number;
}

export interface MonthRow {
  month: number;
  games: number;
  minutes: number;
  avgScore: number | null;
}

export interface CompletionsByMonth {
  year: number;
  months: MonthRow[];
  total: { games: number; minutes: number; avgScore: number | null };
}

export interface BreakdownRow {
  label: string;
  games: number;
  /** Sum of HLTB main minutes (games without main add 0). */
  minutes: number;
  /** games / backlog count, 0–1; null when the backlog is empty. */
  share: number | null;
}

export interface BacklogBreakdowns {
  byLength: BreakdownRow[];
  byPriority: (BreakdownRow & { priority: PriorityKey })[];
  byEra: BreakdownRow[];
}

export interface ScoreRow {
  score: number;
  count: number;
  /** count / rated completions; null when nothing is rated. */
  share: number | null;
}

export interface PlatformRow {
  platform: string;
  games: number;
  minutes: number;
  avgScore: number | null;
}

export interface CompletedByPlatform {
  rows: PlatformRow[];
  noPlatformCount: number;
}

export interface Dashboard {
  today: string;
  statsYear: number;
  tiles: DashboardTiles;
  goal: GoalProgress;
  /** Optional week/month goals that are switched on; filled in by the server (it needs the play sessions). */
  extraGoals?: ExtraGoal[];
  /** Your recent weekly play, for the backlog forecast; filled in by the server too. */
  pace?: WeeklyPace;
  nowPlaying: PlayingRow[];
  upNext: UpNextItem[];
  recentCompletions: RecentCompletion[];
  quickFacts: QuickFacts;
  completionsByMonth: CompletionsByMonth;
  backlogBreakdowns: BacklogBreakdowns;
  /** The same split over owned backlog games only; shares are of the owned count. */
  ownedBreakdowns: BacklogBreakdowns;
  scoreDistribution: ScoreRow[];
  completedByPlatform: CompletedByPlatform;
}

export const UP_NEXT_LIMIT = 8;
export const RECENT_COMPLETIONS_LIMIT = 10;
export const UNKNOWN_LENGTH_LABEL = "Unknown length";
export const EARLIER_ERA_LABEL = "Earlier";
export const UNKNOWN_ERA_LABEL = "Unknown";

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

/** a / b, or null when b is 0 or the result is not finite. */
function divide(a: number, b: number): number | null {
  if (b === 0) return null;
  const r = a / b;
  return Number.isFinite(r) ? r : null;
}

const nonNull = <T>(v: T | null): v is T => v !== null;
const sum = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0);
/** Mean of the values, or null when there are none (like a spreadsheet AVERAGE that skips blanks). */
const mean = (xs: readonly number[]): number | null => divide(sum(xs), xs.length);

/** Latest completion first; ties → higher id first. */
const byCompletedDesc = (a: Completion, b: Completion): number =>
  b.completedOn.localeCompare(a.completedOn) || b.id - a.id;

/** Descending ISO-date compare with nulls last. */
function dateDescNullsLast(a: string | null, b: string | null): number {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return b.localeCompare(a);
}

function breakdownRow(label: string, games: readonly Game[], backlogCount: number): BreakdownRow {
  return {
    label,
    games: games.length,
    minutes: sum(games.map((g) => g.hltbMainMin).filter(nonNull)),
    share: divide(games.length, backlogCount),
  };
}

// ---------------------------------------------------------------------------------------------
// computeDashboard
// ---------------------------------------------------------------------------------------------

/**
 * Every dashboard number in one pure pass.
 * Stats year = settings.statsYear ?? yearOf(today). Playthroughs, completions and achievements whose game
 * isn't in data.games are ignored. Active playthroughs = active && game status "playing".
 */
export function computeDashboard(data: TrackerData, settings: Settings, today: string): Dashboard {
  const currentYear = yearOf(today);
  const statsYear = settings.statsYear ?? currentYear;

  const gameById = new Map<number, Game>(data.games.map((g) => [g.id, g]));
  const completions = data.completions.filter((c) => gameById.has(c.gameId));
  const achievements = data.achievements.filter((a) => gameById.has(a.gameId));
  const active: { pt: Playthrough; game: Game }[] = [];
  for (const pt of data.playthroughs) {
    const game = gameById.get(pt.gameId);
    if (pt.active && game?.status === "playing") active.push({ pt, game });
  }
  const gameOf = (c: Completion): Game => gameById.get(c.gameId)!;

  const backlog = data.games.filter(isBacklog);
  const playing = data.games.filter((g) => g.status === "playing");
  const completedGames = data.games.filter((g) => g.status === "completed");
  const statsYearCompletions = completions.filter((c) => yearOf(c.completedOn) === statsYear);

  const nowPlaying = active
    .map(({ pt, game }) => playingRow(pt, game, settings, today, isFirstRun(pt, data.playthroughs, data.completions), data.sessions?.filter((s) => s.playthroughId === pt.id)))
    .sort(
      (a, b) =>
        dateDescNullsLast(a.lastPlayedOn, b.lastPlayedOn) ||
        dateDescNullsLast(a.startedOn, b.startedOn) ||
        a.playthroughId - b.playthroughId,
    );

  // --- tiles ------------------------------------------------------------------------------
  // Ongoing games never finish: they stay counted as backlog games but add no hours to the sums.
  const sized = backlog.filter((g) => !g.ongoing);
  const backlogMains = sized.map((g) => g.hltbMainMin).filter(nonNull);
  const backlogMainMin = sum(backlogMains);
  const ownedBacklog = backlog.filter(isPickEligible);
  const ownedMainMin = sum(ownedBacklog.map((g) => g.hltbMainMin).filter(nonNull));
  const scores = completions.map((c) => c.score).filter(nonNull);
  const completionMinutes = completions.map((c) => c.playedMin).filter(nonNull);
  const latest = [...completions].sort(byCompletedDesc)[0];
  const done = statsYearCompletions.length;
  const expectedByToday =
    statsYear === currentYear
      ? Math.round((settings.yearlyGoal * dayOfYear(today)) / daysInYear(currentYear))
      : statsYear < currentYear
        ? settings.yearlyGoal
        : null;
  const goal: GoalProgress = {
    done,
    goal: settings.yearlyGoal,
    pct: divide(done, settings.yearlyGoal),
    expectedByToday,
    behind: expectedByToday === null ? 0 : Math.max(0, expectedByToday - done),
  };

  let onPace: number;
  let perMonth: number;
  if (statsYear === currentYear) {
    const elapsed = dayOfYear(today);
    const yearDays = daysInYear(currentYear);
    onPace = divide(done * yearDays, elapsed) ?? 0;
    perMonth = divide(done, (elapsed / yearDays) * 12) ?? 0;
  } else if (statsYear < currentYear) {
    onPace = done;
    perMonth = done / 12;
  } else {
    onPace = 0;
    perMonth = 0;
  }

  const hundredPercentGames = new Set(completions.filter((c) => c.hundredPercent === true).map((c) => c.gameId));
  const quickWinLimit = settings.quickWinUnderHours * 60;

  const tiles: DashboardTiles = {
    backlog: {
      value: backlog.length,
      owned: backlog.filter((g) => g.owned).length,
      wishlist: backlog.filter(isWishlist).length,
    },
    nowPlaying: {
      value: playing.length,
      hoursLeftMin: sum(nowPlaying.filter((r) => !r.onHold).map((r) => r.hoursLeftMin).filter(nonNull)),
    },
    completedAllTime: {
      value: completedGames.length,
      hundredPercent: completedGames.filter((g) => hundredPercentGames.has(g.id)).length,
      fromBacklog: completedGames.filter((g) => g.origin === "backlog").length,
      completions: completions.length,
      uniqueGames: new Set(completions.map((c) => c.gameId)).size,
    },
    doneInStatsYear: { value: done, goal: goal.goal, pct: goal.pct },
    avgScore: { value: mean(scores), rated: scores.length, nineOrMore: scores.filter((s) => s >= 9).length },
    hoursLogged: {
      value: sum(completionMinutes) + sum(nowPlaying.map((r) => r.playedMin)),
      avgPerFinishedMin: mean(completionMinutes),
    },
    backlogMainMin: { value: backlogMainMin, hltb100Min: sum(sized.map((g) => g.hltb100Min).filter(nonNull)) },
    timeToClearYears: {
      value: divide(backlogMainMin / 60, settings.hoursPerWeek * 52),
      hoursPerWeek: settings.hoursPerWeek,
    },
    avgBacklogMainMin: { value: mean(backlogMains) },
    ownedBacklog: {
      value: ownedBacklog.length,
      mainMin: ownedMainMin,
      hltb100Min: sum(ownedBacklog.map((g) => g.hltb100Min).filter(nonNull)),
      timeToClearYears: divide(ownedMainMin / 60, settings.hoursPerWeek * 52),
    },
    quickWins: {
      value: data.games.filter((g) => isPickEligible(g) && g.hltbMainMin !== null && g.hltbMainMin < quickWinLimit)
        .length,
      underHours: settings.quickWinUnderHours,
    },
    daysSinceLastFinish: latest
      ? { value: daysBetween(latest.completedOn, today), gameId: latest.gameId, title: gameOf(latest).title }
      : { value: null, gameId: null, title: null },
    onPaceFor: { value: onPace, gamesPerMonth: perMonth },
  };

  // --- up next ----------------------------------------------------------------------------
  // The same "Next" order the Backlog uses, over the games that can be picked (owned, not ongoing).
  const picks = new Map(rankPicks(data.games, settings).map((p) => [p.gameId, p]));
  const upNext: UpNextItem[] = nextOrder(data.games.filter(isPickEligible), settings, today)
    .slice(0, UP_NEXT_LIMIT)
    .map((n) => {
      const g = gameById.get(n.gameId)!;
      const p = picks.get(g.id)!;
      return {
        gameId: g.id,
        title: g.title,
        platform: g.platform,
        hltbMainMin: g.hltbMainMin,
        bucket: lengthBucket(g.hltbMainMin, settings)?.label ?? null,
        score: p.score,
        rank: p.rank,
        weeksToFinish: g.hltbMainMin === null ? null : divide(g.hltbMainMin / 60, settings.hoursPerWeek),
        place: n.place,
        priority: g.priority ?? UNSET_PRIORITY,
        reasons: n.reasons,
        reason: nextReason(n),
      };
    });

  // --- recent completions -------------------------------------------------------------------
  const recentCompletions: RecentCompletion[] = [...completions]
    .sort(byCompletedDesc)
    .slice(0, RECENT_COMPLETIONS_LIMIT)
    .map((c) => ({
      completionId: c.id,
      gameId: c.gameId,
      title: gameOf(c).title,
      platform: gameOf(c).platform,
      completedOn: c.completedOn,
      score: c.score,
      stars: stars(c.score),
      playedMin: c.playedMin,
    }));

  // --- quick facts --------------------------------------------------------------------------
  const withMain = backlog.filter((g) => g.hltbMainMin !== null);
  const pickMinutes = (cmp: (a: number, b: number) => number): GameMinutesFact | null => {
    const g = [...withMain].sort((a, b) => cmp(a.hltbMainMin!, b.hltbMainMin!) || a.title.localeCompare(b.title))[0];
    return g ? { gameId: g.id, title: g.title, minutes: g.hltbMainMin! } : null;
  };
  const withYear = backlog.filter((g) => g.releaseYear !== null);
  const pickYear = (cmp: (a: number, b: number) => number): GameYearFact | null => {
    const g = [...withYear].sort((a, b) => cmp(a.releaseYear!, b.releaseYear!) || a.title.localeCompare(b.title))[0];
    return g ? { gameId: g.id, title: g.title, releaseYear: g.releaseYear! } : null;
  };
  const perfect = completions.filter((c) => c.score === 10).sort(byCompletedDesc)[0];
  const todayMonth = monthOf(today);

  const quickFacts: QuickFacts = {
    longestUnplayed: pickMinutes((a, b) => b - a),
    shortestUnplayed: pickMinutes((a, b) => a - b),
    oldestUnplayed: pickYear((a, b) => a - b),
    newestUnplayed: pickYear((a, b) => b - a),
    mostRecentPerfect: perfect
      ? { completionId: perfect.id, gameId: perfect.gameId, title: gameOf(perfect).title, completedOn: perfect.completedOn }
      : null,
    replaysWaiting: backlog.filter((g) => g.playedBefore).length,
    wishlistCount: tiles.backlog.wishlist,
    avgPaceVsHltb: mean(
      completions.map((c) => paceVsHltb(c.playedMin, c.hltbMainMin ?? gameOf(c).hltbMainMin)).filter(nonNull),
    ),
    achievements: achievementTotals(achievements),
    completionsThisMonth: completions.filter(
      (c) => yearOf(c.completedOn) === currentYear && monthOf(c.completedOn) === todayMonth,
    ).length,
  };

  // --- completions by month (stats year) ----------------------------------------------------
  /** Count, summed playedMin and mean score of a set of completions. */
  const aggregate = (rows: readonly Completion[]) => ({
    games: rows.length,
    minutes: sum(rows.map((c) => c.playedMin).filter(nonNull)),
    avgScore: mean(rows.map((c) => c.score).filter(nonNull)),
  });
  const completionsByMonth: CompletionsByMonth = {
    year: statsYear,
    months: Array.from({ length: 12 }, (_, i) => ({
      month: i + 1,
      ...aggregate(statsYearCompletions.filter((c) => monthOf(c.completedOn) === i + 1)),
    })),
    total: aggregate(statsYearCompletions),
  };

  // --- backlog breakdowns -------------------------------------------------------------------
  const eras = [...settings.releaseEras].sort((a, b) => a - b);
  const eraOf = (year: number): number | null => {
    let found: number | null = null;
    for (const e of eras) if (e <= year) found = e;
    return found;
  };
  const breakdownsOf = (list: readonly Game[]): BacklogBreakdowns => {
    const n = list.length;
    const byLength = settings.lengthBuckets.map((b) =>
      breakdownRow(
        b.label,
        list.filter((g) => lengthBucket(g.hltbMainMin, settings) === b),
        n,
      ),
    );
    const unknownLength = list.filter((g) => lengthBucket(g.hltbMainMin, settings) === null);
    if (unknownLength.length > 0) byLength.push(breakdownRow(UNKNOWN_LENGTH_LABEL, unknownLength, n));

    const priorityKeys: PriorityKey[] = [...PRIORITIES, UNSET_PRIORITY];
    const byPriority = priorityKeys.map((p) => ({
      priority: p,
      ...breakdownRow(p, list.filter((g) => (g.priority ?? UNSET_PRIORITY) === p), n),
    }));

    const byEra: BreakdownRow[] = [];
    const earlier = list.filter((g) => g.releaseYear !== null && eraOf(g.releaseYear) === null);
    if (earlier.length > 0) byEra.push(breakdownRow(EARLIER_ERA_LABEL, earlier, n));
    for (const e of eras) {
      byEra.push(breakdownRow(`${e}s`, list.filter((g) => g.releaseYear !== null && eraOf(g.releaseYear) === e), n));
    }
    const unknownEra = list.filter((g) => g.releaseYear === null);
    if (unknownEra.length > 0) byEra.push(breakdownRow(UNKNOWN_ERA_LABEL, unknownEra, n));
    return { byLength, byPriority, byEra };
  };

  // --- score distribution -------------------------------------------------------------------
  const scoreDistribution: ScoreRow[] = Array.from({ length: 10 }, (_, i) => {
    const score = 10 - i;
    const count = scores.filter((s) => s === score).length;
    return { score, count, share: divide(count, scores.length) };
  });

  // --- completed by platform ----------------------------------------------------------------
  const byPlatform = new Map<string, Completion[]>();
  let noPlatformCount = 0;
  for (const c of completions) {
    const platform = gameOf(c).platform;
    if (platform === null) noPlatformCount++;
    else {
      const rows = byPlatform.get(platform);
      if (rows) rows.push(c);
      else byPlatform.set(platform, [c]);
    }
  }
  const platformRows: PlatformRow[] = [...byPlatform.entries()]
    .map(([platform, rows]) => ({ platform, ...aggregate(rows) }))
    .sort((a, b) => b.games - a.games || a.platform.localeCompare(b.platform));

  return {
    today,
    statsYear,
    tiles,
    goal,
    nowPlaying,
    upNext,
    recentCompletions,
    quickFacts,
    completionsByMonth,
    backlogBreakdowns: breakdownsOf(sized),
    ownedBreakdowns: breakdownsOf(ownedBacklog),
    scoreDistribution,
    completedByPlatform: { rows: platformRows, noPlatformCount },
  };
}
