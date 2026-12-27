/**
 * What goes on a share card: the switches, their defaults, and the words for one game or one year. Pure. Only what is
 * named here ever reaches a card: never the backlog, the wishlist, prices, account names or the server's address.
 */
import { buildRuns, formatNumber, pluralize, type Wrapped, type WrappedCompletion } from "@gt/core";
import type { GameDetail } from "../../lib/types.ts";
import { WALL_MAX, type SizeKey } from "./layout.ts";
import { cutOnWord } from "./text.ts";

export type GameCardKind = "finished" | "ticket" | "poster";
export type YearCardKind = "wall" | "summary";
export type CardKind = GameCardKind | YearCardKind;
export const CARD_LABEL: Record<CardKind, string> = { finished: "Finished", ticket: "Ticket", poster: "Poster", wall: "Wall", summary: "Summary" };

export type Switch = "score" | "hours" | "date" | "platform" | "ach" | "exact" | "review" | "goal" | "app";
export type Show = Record<Switch, boolean>;

export const DEFAULT_SHOW: Show = { score: true, hours: true, date: true, platform: false, ach: false, exact: false, review: false, goal: false, app: false };
/** These start off every time, whatever you chose before. */
const PRIVATE: readonly Switch[] = ["review", "exact"];

export const SWITCHES: Record<CardKind, readonly Switch[]> = {
  finished: ["score", "hours", "date", "platform", "ach", "exact", "review", "app"],
  ticket: ["score", "hours", "date", "platform", "exact", "app"],
  poster: ["score", "hours", "date", "platform", "app"],
  wall: ["score", "hours", "app"],
  summary: ["score", "hours", "goal", "ach", "app"],
};

export const SWITCH_LABEL: Record<Switch, string> = {
  score: "Score",
  hours: "Hours played",
  date: "Month finished",
  platform: "Platform",
  ach: "Achievements",
  exact: "Exact dates",
  review: "A line from my review",
  goal: "Yearly goal",
  app: "Made with Game Tracker",
};

export const CREDIT = "Made with Game Tracker";

export interface SharePrefs {
  size: SizeKey;
  game: GameCardKind | null;
  year: YearCardKind | null;
  show: Show;
}

const KEY = "gt-share";
type Store = Pick<Storage, "getItem" | "setItem">;

export function loadPrefs(store?: Store): SharePrefs {
  const prefs: SharePrefs = { size: "post", game: null, year: null, show: { ...DEFAULT_SHOW } };
  try {
    const raw = JSON.parse((store ?? localStorage).getItem(KEY) ?? "null") as Partial<SharePrefs> | null;
    if (raw?.size === "post" || raw?.size === "story" || raw?.size === "square") prefs.size = raw.size;
    if (raw?.game === "finished" || raw?.game === "ticket" || raw?.game === "poster") prefs.game = raw.game;
    if (raw?.year === "wall" || raw?.year === "summary") prefs.year = raw.year;
    for (const k of Object.keys(DEFAULT_SHOW) as Switch[]) if (!PRIVATE.includes(k) && typeof raw?.show?.[k] === "boolean") prefs.show[k] = raw.show[k];
  } catch {
    /* private window or a broken value: the defaults */
  }
  return prefs;
}

export function savePrefs(prefs: SharePrefs, store?: Store) {
  const show: Partial<Show> = { ...prefs.show };
  for (const k of PRIVATE) delete show[k];
  try {
    (store ?? localStorage).setItem(KEY, JSON.stringify({ ...prefs, show }));
  } catch {
    /* storage blocked: the choice lasts until the page closes */
  }
}

const utc = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });
export const monthYear = (iso: string) => utc(iso, { month: "long", year: "numeric" });
export const fullDate = (iso: string) => utc(iso, { day: "numeric", month: "long", year: "numeric" });
/** "2 January" when it is the same year as `other`, else with the year. */
const startDate = (iso: string, other: string) => (iso.slice(0, 4) === other.slice(0, 4) ? utc(iso, { day: "numeric", month: "long" }) : fullDate(iso));

/** Whole hours, or minutes under one hour. Null for nothing logged. */
export const hoursText = (min: number | null | undefined) => (!min ? null : min < 60 ? `${min}m` : `${formatNumber(Math.round(min / 60))}h`);

/** One finished run of one game. */
export interface GameInfo {
  title: string;
  score: number | null;
  completedOn: string;
  startedOn: string | null;
  playedMin: number | null;
  platform: string | null;
  achievements: { unlocked: number; total: number } | null;
  review: string | null;
}

/** One finished run out of the game's details; null when it is no longer there (undone or deleted). */
export function gameInfo({ game, playthroughs, completions, achievements }: GameDetail, completionId: number): GameInfo | null {
  const done = completions.find((c) => c.id === completionId);
  if (!done) return null;
  const pt = playthroughs.find((p) => p.id === done.playthroughId);
  const run = buildRuns(game, playthroughs, completions).find((r) => r.completionId === completionId);
  return {
    title: game.title,
    score: done.score,
    completedOn: done.completedOn,
    startedOn: done.startedOn ?? pt?.startedOn ?? null,
    playedMin: done.playedMin ?? run?.runMin ?? null,
    platform: game.platform,
    achievements: achievements.length ? { unlocked: achievements.filter((a) => a.status === "Unlocked").length, total: achievements.length } : null,
    review: done.notes ?? pt?.review ?? null,
  };
}

/** Whether the game has anything to show for a switch; a switch without is greyed out. */
export function hasFact(info: GameInfo, s: Switch): boolean {
  if (s === "score") return info.score !== null;
  if (s === "hours") return !!info.playedMin;
  if (s === "platform") return !!info.platform;
  if (s === "ach") return !!info.achievements?.total;
  if (s === "review") return !!info.review?.trim();
  return true;
}

/** The words of a game card, after the switches. Null means left out. */
export interface GameContent {
  title: string;
  score: string | null;
  /** "41h" */
  hours: string | null;
  /** "Finished March 2026", or the exact date. */
  finished: string | null;
  started: string | null;
  /** The ticket's one date line: "March 2026" or "2 January to 14 March 2026". */
  dates: string | null;
  platform: string | null;
  achievements: string | null;
  review: string | null;
  credit: boolean;
}

export function gameContent(info: GameInfo, show: Show, card: GameCardKind): GameContent {
  const on = (s: Switch) => show[s] && SWITCHES[card].includes(s) && hasFact(info, s);
  const exact = on("exact");
  const started = exact && info.startedOn && info.startedOn <= info.completedOn ? info.startedOn : null;
  const when = exact ? fullDate(info.completedOn) : on("date") ? monthYear(info.completedOn) : null;
  return {
    title: info.title,
    score: on("score") ? String(info.score) : null,
    hours: on("hours") ? hoursText(info.playedMin) : null,
    finished: when && `Finished ${when}`,
    started: started && `Started ${startDate(started, info.completedOn)}`,
    dates: started && started !== info.completedOn ? `${startDate(started, info.completedOn)} to ${when}` : when,
    platform: on("platform") ? info.platform : null,
    achievements: on("ach") ? `${info.achievements!.unlocked} of ${pluralize(info.achievements!.total, "achievement")}` : null,
    review: on("review") ? cutOnWord(info.review!) : null,
    credit: on("app"),
  };
}

/** The facts of the one small line under a poster's title. */
export const posterFacts = (c: GameContent) => [c.finished, c.hours && `${c.hours} played`, c.platform, c.score && `${c.score} out of 10`].filter((f): f is string => !!f);

export function gameAlt(card: GameCardKind, c: GameContent): string {
  const facts = [c.started, card === "ticket" ? c.dates : c.finished, c.hours && `${c.hours} played`, c.platform, c.score && `${c.score} out of 10`, c.achievements, c.review].filter(Boolean);
  return `${card === "finished" ? "Finished game" : CARD_LABEL[card]} card for ${c.title}${facts.length ? `: ${facts.join(", ")}` : ""}`;
}

/** A game on the year wall: once, however often it was finished that year. */
export interface YearGame {
  gameId: number;
  title: string;
  /** The score of the latest finish that has one. */
  score: number | null;
  playedMin: number;
}

export function yearGames(completions: readonly WrappedCompletion[]): YearGame[] {
  const games = new Map<number, YearGame>();
  for (const c of [...completions].sort((a, b) => a.completedOn.localeCompare(b.completedOn))) {
    const g = games.get(c.gameId) ?? { gameId: c.gameId, title: c.title, score: null, playedMin: 0 };
    games.set(c.gameId, { ...g, score: c.score ?? g.score, playedMin: g.playedMin + (c.playedMin ?? 0) });
  }
  return [...games.values()];
}

/** The tiles of the wall, in the order finished. Past 60 games: the 59 best scored, and how many more there are. */
export function wallPick(games: readonly YearGame[], leftOut: ReadonlySet<number>) {
  const chosen = games.filter((g) => !leftOut.has(g.gameId));
  let shown = chosen;
  if (chosen.length > WALL_MAX) {
    const best = new Set([...chosen].sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.playedMin - a.playedMin).slice(0, WALL_MAX - 1));
    shown = chosen.filter((g) => best.has(g));
  }
  return { shown, more: chosen.length - shown.length, count: chosen.length, playedMin: chosen.reduce((t, g) => t + g.playedMin, 0) };
}

/** The game the year summary leads with: the best scored; with no scores, the longest or else the last one finished. */
export function yearFavourite(w: Pick<Wrapped, "favourite" | "completions">): { label: string; game: WrappedCompletion } | null {
  if (w.favourite) return { label: "Favourite", game: w.favourite };
  const byHours = [...w.completions].filter((c) => c.playedMin).sort((a, b) => b.playedMin! - a.playedMin!)[0];
  if (byHours) return { label: "Most played", game: byHours };
  const last = [...w.completions].sort((a, b) => b.completedOn.localeCompare(a.completedOn))[0];
  return last ? { label: "Last finished", game: last } : null;
}

export interface SummaryContent {
  year: number;
  favourite: { label: string; title: string; score: string | null } | null;
  stats: { value: string; label: string }[];
  goal: string | null;
  credit: boolean;
}

export function summaryContent(w: Wrapped, show: Show): SummaryContent {
  const fav = yearFavourite(w);
  const stats = [{ value: formatNumber(w.completedCount), label: w.completedCount === 1 ? "game finished" : "games finished" }];
  const hours = Math.round(w.completedPlayedMin / 60);
  if (show.hours && hours > 0) stats.push({ value: formatNumber(hours), label: hours === 1 ? "hour played" : "hours played" });
  if (show.score && w.avgScore !== null) stats.push({ value: w.avgScore.toFixed(1), label: "average score" });
  if (show.ach && w.achievements.unlocked > 0) stats.push({ value: formatNumber(w.achievements.unlocked), label: w.achievements.unlocked === 1 ? "achievement" : "achievements" });
  const g = w.goal;
  return {
    year: w.year,
    favourite: fav && { label: fav.label, title: fav.game.title, score: show.score && fav.game.score !== null ? `${fav.game.score} out of 10` : null },
    stats,
    goal: show.goal && g.goal > 0 ? (g.reached ? `Goal of ${g.goal} reached` : `${g.done} of ${g.goal} towards my goal`) : null,
    credit: show.app,
  };
}

export const summaryAlt = (c: SummaryContent) =>
  `Year summary card for ${c.year}: ${[c.favourite && `${c.favourite.label.toLowerCase()} ${c.favourite.title}${c.favourite.score ? `, ${c.favourite.score}` : ""}`, ...c.stats.map((s) => `${s.value} ${s.label}`), c.goal].filter(Boolean).join(", ")}`;

export interface WallContent {
  year: number;
  count: string;
  hours: string | null;
  credit: boolean;
}

export function wallContent(year: number, pick: { count: number; playedMin: number }, show: Show): WallContent {
  const hours = Math.round(pick.playedMin / 60);
  return {
    year,
    count: `${formatNumber(pick.count)} ${pick.count === 1 ? "game" : "games"} finished`,
    hours: show.hours && hours > 0 ? `${formatNumber(hours)} ${hours === 1 ? "hour" : "hours"} played` : null,
    credit: show.app,
  };
}

/** Score badges are only readable while the tiles are big. */
export const BADGE_MAX = 12;
