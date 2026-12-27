/**
 * Automatic game details: release year and date, genre, type (DLC), IGDB and Steam ids, lengths and platform
 * (for a Steam game with none: your default platform, else the one most of your Steam games are on).
 *
 * Rules:
 *  - only empty fields are filled; a value you (or the sheet) set is never overwritten. One exception: the date of a game
 *    that is not out yet follows the sources when they move it;
 *  - server-kept copies of what a store says (the Steam extras, every genre it lists, developers, series and the
 *    critics' score) are written quietly and refreshed: they are not edits, so no activity and no undo;
 *  - sources in order: IGDB (only with IGDB keys; by id, by Steam app, else a careful title match), then the Steam store
 *    appdetails API (keyless, only for games with a Steam app). HowLongToBeat is never contacted;
 *  - a game that changed gets one undoable activity ("details.fill"); the lookup time itself is not an activity. A game
 *    seen to leave early access gets a line too ("details.earlyAccess"), as the flag it clears is a store fact;
 *  - transient trouble (429, 5xx, timeouts) stops the run and leaves that game's lookup time untouched.
 * It is kicked after changes and by the art lookup, and in turn kicks the Linux compatibility lookup (see pace.ts).
 */
import { and, desc, eq, isNull, notInArray, sql } from "drizzle-orm";
import { todayIn, WEAK_GENRES, type CriticSource, type Game } from "@gt/core";
import { record, restoreOp, type ActivitySource, type UndoOp } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import { toGame } from "../db/mappers.ts";
import { games } from "../db/schema.ts";
import { day } from "../services/edit-words.ts";
import { NotFoundError } from "../services/errors.ts";
import { getSettings } from "../services/settings.ts";
import { AuthError, TransientError } from "../wishlist/http.ts";
import { isDlcType, type IgdbClient, type IgdbGame, type IgdbRichGame } from "../wishlist/igdb.ts";
import { expandAbbreviations, pickBest, plainQuery } from "./match.ts";
import { Pace } from "./pace.ts";
import { HttpClient, RateLimitedError, type FetchLike } from "./sources.ts";

const DAY_MS = 86_400_000;
export const DETAILS_INTERVAL_MS = 6 * 3600_000;
const FIRST_RUN_DELAY_MS = 60_000;
const KICK_DELAY_MS = 15_000;
const CONTINUE_DELAY_MS = 5 * 60_000;
export const MAX_PER_RUN = 40;
const RECHECK_MISSING_MS = 7 * DAY_MS;
const RECHECK_UNRELEASED_MS = DAY_MS;
const RECHECK_EARLY_ACCESS_MS = 7 * DAY_MS;

/** What the sources found for one game. Nothing here is applied until it meets an empty field. */
export interface Found {
  releaseYear?: number;
  releaseDate?: string;
  /** IGDB's date stands for a month, quarter or year, not a day. */
  vagueDate?: boolean;
  /** IGDB knows the game from before but could not be asked this time. */
  igdbUnanswered?: boolean;
  genre?: string;
  /** Every genre listed: Steam's, else IGDB's (empty: IGDB answered and lists none). */
  genres?: string[];
  isDlc?: boolean;
  igdbId?: number;
  steamAppId?: number;
  hltbMainMin?: number;
  hltbExtraMin?: number;
  hltb100Min?: number;
  /** Steam store extras, present when appdetails answered. Applied every time (not only into empty fields). */
  steam?: SteamExtras;
  /** Steam answered but has no data for the app: counts as checked. */
  steamGone?: boolean;
  /** Each source's developers, present when it answered about the game (empty: it lists none). */
  steamDevelopers?: string[];
  igdbDevelopers?: string[];
  /** IGDB's series and franchises, present when it answered about the game. */
  series?: string[];
  /** IGDB lists no such game. */
  noIgdbMatch?: boolean;
  /** Each source's critic score, present when it answered about the game (null: it has none). */
  metacritic?: number | null;
  igdbScore?: number | null;
}

interface SteamData {
  type?: string;
  release_date?: { coming_soon?: boolean; date?: string };
  genres?: { id?: string | number; description?: string }[];
  categories?: { id?: number | string; description?: string }[];
  developers?: string[];
  metacritic?: { score?: number };
}

/** What Steam's appdetails says about early access, a vague release date and online play. */
export interface SteamExtras {
  earlyAccess: boolean;
  /** Steam's release text when it is not an exact day; null otherwise. */
  releaseNote: string | null;
  /** Why the game may be "ongoing" (never finishes); null = no suggestion. */
  ongoingHint: string | null;
  /** The exact day Steam gave, if any. */
  exactDate: string | null;
}

export interface DetailsResult {
  result: Game;
  /** Null when nothing changed. */
  activityId: number | null;
  /** camelCase names of the fields that were filled. */
  filled: string[];
}

export interface RunSummary {
  at: string;
  checked: number;
  filled: number;
  stoppedBecause: string | null;
}

export interface DetailsOptions {
  /** False (ENRICH=off): nothing is looked up. */
  enabled?: boolean;
  igdb?: IgdbClient | null;
  fetch?: FetchLike;
  gaps?: Record<string, number>;
  now?: () => Date;
  timeZone?: string;
  log?: (msg: string) => void;
  /** Called when there may be a Steam game for the compatibility lookup: after every run, and after a single fill. */
  onSteamGame?: () => void;
  /** Test hooks: timer lengths in ms. */
  kickDelayMs?: number;
  restMs?: number;
}

/** Thrown by fillOne when lookups are off. */
export class DetailsOffError extends Error {}
/** The source is busy or unreachable right now; nothing was written. */
export class DetailsBusyError extends Error {}

// ---------------------------------------------------------------------------------------------------------------
// Parsing helpers (pure)

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const YEAR = "((?:19|20)\\d{2})";

function validDate(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
}

/**
 * Steam's release date text: "12 Mar, 2021" and "Mar 12, 2021" give a full date; "Mar 2021" and "2021" give the year only;
 * anything else ("Coming soon", "Q3 2026") gives nothing.
 */
export function parseSteamDate(text: string | null | undefined): { year: number; date: string | null } | null {
  const s = (text ?? "").trim();
  if (!s) return null;
  let m = new RegExp(`^(\\d{1,2})\\s+([A-Za-z]{3,9})\\.?,?\\s+${YEAR}$`).exec(s);
  if (m) {
    const mon = MONTHS[m[2]!.slice(0, 3).toLowerCase()];
    const date = mon ? validDate(Number(m[3]), mon, Number(m[1])) : null;
    return date ? { year: Number(m[3]), date } : null;
  }
  m = new RegExp(`^([A-Za-z]{3,9})\\.?\\s+(\\d{1,2}),?\\s+${YEAR}$`).exec(s);
  if (m) {
    const mon = MONTHS[m[1]!.slice(0, 3).toLowerCase()];
    const date = mon ? validDate(Number(m[3]), mon, Number(m[2])) : null;
    return date ? { year: Number(m[3]), date } : null;
  }
  m = new RegExp(`^([A-Za-z]{3,9})\\.?,?\\s+${YEAR}$`).exec(s);
  if (m && MONTHS[m[1]!.slice(0, 3).toLowerCase()]) return { year: Number(m[2]), date: null };
  m = new RegExp(`^${YEAR}$`).exec(s);
  if (m) return { year: Number(m[1]), date: null };
  return null;
}

const MULTIPLAYER_CATEGORIES = new Set([1, 9, 20, 24, 27, 36, 37, 38, 39, 49]);

/**
 * Pure: derive the Steam extras from an appdetails `data` object.
 * Ongoing hint (never sets `ongoing` itself): genre "Massively Multiplayer", or (Online PvP / PvP / Online Co-op / MMO
 * category and no Single-player category), or (Free to Play genre and any multiplayer category).
 */
export function steamExtras(d: { release_date?: { coming_soon?: boolean; date?: string }; genres?: { id?: string | number; description?: string }[]; categories?: { id?: number | string; description?: string }[] }): SteamExtras {
  const genreIds = new Set((d.genres ?? []).map((g) => Number(g.id)));
  const genreNames = new Set((d.genres ?? []).map((g) => (g.description ?? "").trim().toLowerCase()));
  const cats = new Set((d.categories ?? []).map((c) => Number(c.id)));
  const earlyAccess = genreIds.has(70) || genreNames.has("early access");
  const freeToPlay = genreIds.has(37) || genreNames.has("free to play");
  const mmoGenre = genreIds.has(29) || genreNames.has("massively multiplayer");
  const single = cats.has(2);
  const onlineKind = cats.has(36) || cats.has(49) || cats.has(38) || cats.has(20);
  const anyMulti = [...cats].some((c) => MULTIPLAYER_CATEGORIES.has(c));
  let ongoingHint: string | null = null;
  if (mmoGenre || (onlineKind && !single) || (freeToPlay && anyMulti)) {
    const reasons: string[] = [];
    if (freeToPlay) reasons.push("Free to play");
    if (mmoGenre || cats.has(20)) reasons.push("Massively multiplayer");
    if (cats.has(36)) reasons.push("Online PvP");
    else if (cats.has(49)) reasons.push("PvP");
    if (cats.has(38)) reasons.push("Online co-op");
    if (reasons.length === 0) reasons.push("Multiplayer");
    ongoingHint = reasons.join(", ");
  }
  const text = (d.release_date?.date ?? "").trim();
  const parsed = parseSteamDate(text);
  const releaseNote = text && !parsed?.date ? text.slice(0, 100) : null;
  return { earlyAccess, releaseNote, ongoingHint, exactDate: parsed?.date ?? null };
}

/** Short genre names for IGDB's long ones. */
const GENRE_SHORT: Record<string, string> = {
  "role-playing (rpg)": "RPG",
  "real time strategy (rts)": "Strategy",
  "turn-based strategy (tbs)": "Strategy",
  "hack and slash/beat 'em up": "Action",
  "quiz/trivia": "Trivia",
  "point-and-click": "Adventure",
  "visual novel": "Visual novel",
};
const shortGenre = (name: string) => GENRE_SHORT[name.toLowerCase()] ?? name.replace(/\s*\([^)]*\)\s*$/, "").split("/")[0]!.trim();

/** A source's whole list with short names: blanks and repeats (ignoring case) dropped, at most 20 names of 64 characters. */
export function genreList(names: string[]): string[] {
  const out = new Map<string, string>();
  for (const n of names) {
    const short = shortGenre(n.trim()).slice(0, 64).trim();
    if (short && !out.has(short.toLowerCase())) out.set(short.toLowerCase(), short);
  }
  return [...out.values()].slice(0, 20);
}

/** A source's list of names: trimmed, blanks and repeats (ignoring case) dropped, at most 10 names of 100 characters. */
export function nameList(names: unknown): string[] {
  const out = new Map<string, string>();
  for (const n of Array.isArray(names) ? names : []) {
    const name = typeof n === "string" ? n.trim().slice(0, 100).trim() : "";
    if (name && !out.has(name.toLowerCase())) out.set(name.toLowerCase(), name);
  }
  return [...out.values()].slice(0, 10);
}

const metacriticScore = (n: unknown): number | null => (typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 100 ? n : null);

/**
 * The developers, series and critic score to keep, given what each source answered (pure; `row` is the current state).
 * Steam wins over IGDB; a source that was not asked, or did not answer, changes nothing of what it may have said.
 */
export function planFacts(row: typeof games.$inferSelect, f: Found): Partial<typeof games.$inferInsert> {
  const c: Partial<typeof games.$inferInsert> = {};
  const { steamDevelopers: steam, igdbDevelopers: igdb } = f;
  // IGDB's never replaces what a Steam game already holds unless Steam has just answered that it lists none.
  if (steam?.length) c.developers = steam;
  else if (igdb?.length && (steam || row.steamAppId == null || !row.developers?.length)) c.developers = igdb;
  else if (igdb && (steam || row.steamAppId == null)) c.developers = [];
  else if (row.developers == null && (steam || f.steamGone)) c.developers = [];

  if (f.series) c.series = f.series;
  else if (f.noIgdbMatch && row.series == null) c.series = [];

  const score = (criticScore: number | null, source: CriticSource | null) => Object.assign(c, { criticScore, criticSource: source });
  // Without a fresh Steam answer a Metacritic score stays: IGDB's does not replace it.
  const keepsMetacritic = f.metacritic === undefined && row.criticSource === "metacritic";
  if (f.metacritic != null) score(f.metacritic, "metacritic");
  else if (!keepsMetacritic && f.igdbScore != null) score(f.igdbScore, "igdb");
  else if (!keepsMetacritic && (f.igdbScore === null || (f.metacritic === null && row.criticSource === "metacritic"))) score(null, null);
  return c;
}

/** One short genre name from a source's list: the first real genre, else the first one. */
export function primaryGenre(names: string[]): string | null {
  const clean = names.map((n) => n.trim()).filter(Boolean);
  const pick = clean.find((n) => !WEAK_GENRES.has(n.toLowerCase())) ?? clean[0];
  if (!pick) return null;
  return shortGenre(pick).slice(0, 40) || null;
}

const blank = (s: string | null | undefined) => !s || !s.trim();

/** Transient: worth stopping the run for and trying again later. */
export function isTransient(e: unknown): boolean {
  if (e instanceof TransientError || e instanceof RateLimitedError) return true;
  const err = e as { name?: string; message?: string };
  if (err.name === "TimeoutError" || err.name === "AbortError") return true;
  if (err.name === "TypeError" && /fetch failed|network/i.test(err.message ?? "")) return true;
  return /\banswered (429|5\d\d)\b/.test(err.message ?? "");
}

/** Which of the game's fields the found values would fill (pure; `row` is the current state). */
export function planFill(row: typeof games.$inferSelect, f: Found, platform: string | null, manual = false): Partial<typeof games.$inferInsert> {
  const c: Partial<typeof games.$inferInsert> = {};
  // Steam has answered for this game before: a "Game" that it calls DLC was set back by hand, so leave it.
  const skip = manual ? [] : row.steamExtrasCheckedAt ? [...row.detailsSkip, "type"] : row.detailsSkip;
  const done = planFillAll(row, f, platform);
  for (const [k, v] of Object.entries(done)) if (!skip.includes(k)) (c as Record<string, unknown>)[k] = v;
  return c;
}

/**
 * A release date that moved: while a game is not out (its stored date is still to come), a different exact day from the
 * lookup replaces it, and the year with it. Never from a vague date, and never once the date is marked to be left alone.
 */
export function planMove(row: typeof games.$inferSelect, f: Found, today: string): { releaseDate?: string; releaseYear?: number } {
  if (row.releaseDate == null || row.releaseDate <= today || row.detailsSkip.includes("releaseDate")) return {};
  // IGDB's date comes first; if it could not answer, Steam's alone does not take over from it.
  const date = f.igdbUnanswered ? undefined : f.vagueDate ? f.steam?.exactDate : f.releaseDate;
  if (!date || date === row.releaseDate) return {};
  const year = Number(date.slice(0, 4));
  // The year goes with the date, unless it already said something else (typed by you, or from your sheet).
  const inStep = row.releaseYear == null || row.releaseYear === Number(row.releaseDate.slice(0, 4));
  return { releaseDate: date, ...(inStep && year !== row.releaseYear && !row.detailsSkip.includes("releaseYear") ? { releaseYear: year } : {}) };
}

function planFillAll(row: typeof games.$inferSelect, f: Found, platform: string | null): Partial<typeof games.$inferInsert> {
  const c: Partial<typeof games.$inferInsert> = {};
  if (row.releaseYear == null && f.releaseYear != null) c.releaseYear = f.releaseYear;
  if (row.releaseDate == null && f.releaseDate) c.releaseDate = f.releaseDate;
  if (blank(row.genre) && f.genre) c.genre = f.genre;
  if (row.type === "Game" && f.isDlc) c.type = "DLC";
  if (row.igdbId == null && f.igdbId != null) c.igdbId = f.igdbId;
  if (row.steamAppId == null && f.steamAppId != null && !row.notOnSteam) c.steamAppId = f.steamAppId;
  if (row.hltbMainMin == null && f.hltbMainMin != null) c.hltbMainMin = f.hltbMainMin;
  if (row.hltbExtraMin == null && f.hltbExtraMin != null) c.hltbExtraMin = f.hltbExtraMin;
  if (row.hltb100Min == null && f.hltb100Min != null) c.hltb100Min = f.hltb100Min;
  if (blank(row.platform) && platform && (row.steamAppId != null || c.steamAppId != null)) c.platform = platform;
  return c;
}

const LABELS: Record<string, string> = {
  releaseYear: "year",
  releaseDate: "release date",
  genre: "genre",
  type: "type",
  igdbId: "IGDB id",
  steamAppId: "Steam app",
  hltbMainMin: "main length",
  hltbExtraMin: "main + extra length",
  hltb100Min: "100% length",
  platform: "platform",
};

// ---------------------------------------------------------------------------------------------------------------

export class DetailsFiller {
  private db: Db;
  private igdb: IgdbClient | null;
  private igdbBroken = false;
  /** Games IGDB failed on (not busy, not the keys): not due for their series again until a restart. */
  private igdbFailed = new Set<number>();
  private http: HttpClient;
  private opts: DetailsOptions;
  private pace: Pace;
  private lastRun: RunSummary | null = null;
  private timers: { first?: NodeJS.Timeout; every?: NodeJS.Timeout } = {};

  constructor(db: Db, opts: DetailsOptions = {}) {
    this.db = db;
    this.opts = opts;
    this.igdb = opts.igdb ?? null;
    this.http = new HttpClient(opts.fetch, opts.gaps);
    this.pace = new Pace({ run: () => this.run(), kickMs: opts.kickDelayMs ?? KICK_DELAY_MS, restMs: opts.restMs ?? CONTINUE_DELAY_MS, cap: MAX_PER_RUN });
  }

  get enabled(): boolean {
    return this.opts.enabled !== false;
  }
  get last(): RunSummary | null {
    return this.lastRun;
  }

  setIgdb(client: IgdbClient | null) {
    this.igdb = client;
    this.igdbBroken = false;
    this.igdbFailed.clear();
  }

  private now(): Date {
    return (this.opts.now ?? (() => new Date()))();
  }

  // --- lookup ------------------------------------------------------------------------------------------------

  /** Confident IGDB match for a title: exact or edition match (year-aware); a different year (more than one apart) is no match. */
  private async matchByTitle(igdb: IgdbClient, game: typeof games.$inferSelect): Promise<number | null> {
    const wanted = expandAbbreviations(game.title);
    const search = async (q: string) => {
      const rows = await igdb.search(q, 10);
      return rows.map((g: IgdbGame) => ({ item: g, title: g.title, year: g.year }));
    };
    let candidates = await search(wanted);
    let best = pickBest(wanted, game.releaseYear, candidates);
    if (!best) {
      const plain = plainQuery(wanted);
      if (plain) {
        candidates = await search(plain);
        best = pickBest(wanted, game.releaseYear, candidates);
      }
    }
    if (!best) return null;
    if (game.releaseYear != null && best.year != null && Math.abs(best.year - game.releaseYear) > 1) return null;
    return best.item.igdbId;
  }

  private today(): string {
    return todayIn(this.opts.timeZone ?? "UTC", this.now());
  }

  private needsIgdb(g: typeof games.$inferSelect): boolean {
    // A date still to come can move.
    if (g.releaseDate != null && g.releaseDate > this.today() && !g.detailsSkip.includes("releaseDate")) return true;
    return g.series == null || g.releaseYear == null || g.releaseDate == null || blank(g.genre) || g.igdbId == null || (g.steamAppId == null && !g.notOnSteam) || g.hltbMainMin == null || g.hltbExtraMin == null || g.hltb100Min == null;
  }

  /** `protected`: the public demo answers from its bundled list here instead (apps/demo/src/lookup.ts). */
  protected async fromIgdb(game: typeof games.$inferSelect, f: Found): Promise<void> {
    const igdb = this.igdb;
    if (!igdb || !this.needsIgdb(game)) return;
    if (this.igdbBroken) {
      f.igdbUnanswered = game.igdbId != null;
      return;
    }
    try {
      let id = game.igdbId;
      if (id == null && game.steamAppId != null) id = await igdb.idForSteamApp(game.steamAppId);
      if (id == null) id = await this.matchByTitle(igdb, game);
      const g: IgdbRichGame | null = id == null ? null : await igdb.richById(id);
      if (id == null || !g) {
        f.noIgdbMatch = true;
        return;
      }
      f.igdbId = g.igdbId;
      if (g.year != null) f.releaseYear = g.year;
      if (g.releaseDate) {
        f.releaseDate = g.releaseDate;
        f.vagueDate = g.vagueDate;
      }
      const genre = primaryGenre(g.genres);
      if (genre) f.genre = genre;
      f.genres = genreList(g.genres);
      f.igdbDevelopers = nameList(g.developers);
      f.series = nameList(g.series);
      f.igdbScore = g.criticScore;
      if (isDlcType(g.gameType)) f.isDlc = true;
      if (g.steamAppId != null) f.steamAppId = g.steamAppId;
      if (game.hltbMainMin == null || game.hltbExtraMin == null || game.hltb100Min == null) {
        const t = (await igdb.timeToBeat([id])).get(id);
        if (t?.mainMin != null) f.hltbMainMin = t.mainMin;
        if (t?.extraMin != null) f.hltbExtraMin = t.extraMin;
        if (t?.fullMin != null) f.hltb100Min = t.fullMin;
      }
    } catch (e) {
      f.igdbUnanswered = game.igdbId != null;
      if (e instanceof AuthError) {
        this.igdbBroken = true;
        this.opts.log?.(`Game details: ${e.message} IGDB is skipped until the server restarts.`);
        return;
      }
      if (isTransient(e)) throw e;
      this.igdbFailed.add(game.id);
      this.opts.log?.(`Game details: IGDB lookup failed for ${game.title}: ${(e as Error).message}`);
    }
  }

  /** Not out yet as far as we know (same test as the daily re-check in due()). */
  private unreleased(g: typeof games.$inferSelect, f: Found): boolean {
    const releaseDate = f.releaseDate ?? g.releaseDate;
    const releaseYear = f.releaseYear ?? g.releaseYear;
    const today = this.today();
    const year = Number(today.slice(0, 4));
    return (releaseYear == null && releaseDate == null) || (releaseDate != null && releaseDate > today) || (releaseYear != null && releaseYear > year);
  }

  protected async fromSteam(game: typeof games.$inferSelect, f: Found): Promise<void> {
    const appId = game.steamAppId ?? (game.notOnSteam ? null : (f.steamAppId ?? null));
    if (appId == null) return;
    const stillYear = game.releaseYear == null && f.releaseYear == null;
    const stillDate = game.releaseDate == null && f.releaseDate == null;
    const stillGenre = blank(game.genre) && f.genre == null;
    // Early access, release note and the ongoing hint: read once for every Steam game, then kept fresh while unreleased,
    // and weekly while in early access, so it is seen to leave.
    const earlyDue = game.earlyAccess === true && this.now().getTime() - (game.steamExtrasCheckedAt?.getTime() ?? 0) >= RECHECK_EARLY_ACCESS_MS;
    const extrasDue = game.steamExtrasCheckedAt == null || this.unreleased(game, f) || earlyDue;
    // Genres and developers: read once (the critics' score comes with the same answer).
    const listsDue = game.genres == null || game.developers == null;
    if (!stillYear && !stillDate && !stillGenre && !extrasDue && !listsDue) return;
    try {
      const res = await this.http.get(`https://store.steampowered.com/api/appdetails?appids=${appId}&cc=GB&l=english`, "application/json");
      if (res.status === 403 || res.status >= 500) throw new TransientError(`store.steampowered.com answered ${res.status}.`);
      if (!res.ok) {
        if (res.status !== 429) f.steamGone = true; // a plain refusal (400/404): do not ask again for these extras
        return;
      }
      const body = (await res.json()) as Record<string, { success?: boolean; data?: SteamData } | undefined>;
      const entry = body[String(appId)];
      if (!entry?.success || !entry.data) {
        f.steamGone = true; // removed or region-locked: checked, nothing to read
        return;
      }
      const d = entry.data;
      f.steam = steamExtras(d);
      const parsed = parseSteamDate(d.release_date?.date);
      if (parsed && !(d.release_date?.coming_soon && !parsed.date)) {
        f.releaseYear ??= parsed.year;
        if (parsed.date) f.releaseDate ??= parsed.date;
      }
      const names = (d.genres ?? []).map((x) => x.description ?? "");
      const genre = primaryGenre(names);
      if (genre) f.genre ??= genre;
      const all = genreList(names);
      if (all.length) f.genres = all; // over IGDB's
      f.steamDevelopers = nameList(d.developers);
      f.metacritic = metacriticScore(d.metacritic?.score);
      if (d.type === "dlc") f.isDlc = true;
    } catch (e) {
      if (isTransient(e)) throw e;
      this.opts.log?.(`Game details: Steam lookup failed for ${game.title}: ${(e as Error).message}`);
    }
  }

  /** The most common platform among your Steam games (fallback: among all games), or null. */
  private async commonPlatform(tx: Tx | Db): Promise<string | null> {
    for (const steamOnly of [true, false]) {
      const rows = await tx
        .select({ p: games.platform, n: sql<number>`count(*)::int` })
        .from(games)
        .where(and(isNull(games.deletedAt), sql`${games.platform} is not null and btrim(${games.platform}) <> ''`, steamOnly ? sql`${games.steamAppId} is not null` : undefined))
        .groupBy(games.platform)
        .orderBy(sql`count(*) desc`, games.platform)
        .limit(1);
      if (rows[0]?.p) return rows[0].p;
    }
    return null;
  }

  // --- one game ----------------------------------------------------------------------------------------------

  /**
   * Look the game up and fill what is empty. Sets the lookup time on every attempt that finished; throws
   * {@link DetailsBusyError} (nothing written) when a source is busy.
   */
  async fillOne(gameId: number, source: ActivitySource = "system", opts: { manual?: boolean } = {}): Promise<DetailsResult> {
    if (!this.enabled) throw new DetailsOffError("Lookups are off.");
    const [game] = await this.db.select().from(games).where(and(eq(games.id, gameId), isNull(games.deletedAt)));
    if (!game) throw new NotFoundError("That game doesn't exist.");
    const f: Found = {};
    try {
      await this.fromIgdb(game, f);
      await this.fromSteam(game, f);
    } catch (e) {
      if (isTransient(e)) throw new DetailsBusyError(`A source is busy right now (${(e as Error).message}). Try again later.`);
      throw e;
    }
    const checkedAt = this.now();
    const done = await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(games).where(eq(games.id, gameId)).for("update");
      if (!row || row.deletedAt) throw new NotFoundError("That game doesn't exist.");
      const wantsPlatform = blank(row.platform) && (row.steamAppId != null || f.steamAppId != null);
      const platform = wantsPlatform ? ((await getSettings(tx)).defaultPlatform ?? (await this.commonPlatform(tx))) : null;
      const move = planMove(row, f, this.today());
      const changes = { ...planFill(row, f, platform, opts.manual), ...move };
      const filled = Object.keys(changes);
      // Steam store extras are server-kept facts: refreshed every time, not undoable, never an activity.
      const quiet: Partial<typeof games.$inferInsert> = {};
      const exactDate = changes.releaseDate ?? row.releaseDate ?? f.steam?.exactDate ?? null;
      if (f.steam) {
        quiet.earlyAccess = f.steam.earlyAccess;
        quiet.releaseNote = exactDate ? null : f.steam.releaseNote;
        if (!row.ongoingReviewed) quiet.ongoingHint = f.steam.ongoingHint;
        quiet.steamExtrasCheckedAt = checkedAt;
      } else if (f.steamGone) quiet.steamExtrasCheckedAt = checkedAt;
      else if (exactDate && row.releaseNote) quiet.releaseNote = null;
      // The store's genre list. Without a fresh Steam answer, IGDB's never replaces what a Steam game already holds;
      // and a Steam game only counts as "none listed" once Steam itself has answered.
      if (f.genres?.length && (f.steam || row.steamAppId == null || !row.genres?.length)) quiet.genres = f.genres;
      else if (row.genres == null && (f.steam || f.steamGone || (f.genres && row.steamAppId == null))) quiet.genres = [];
      Object.assign(quiet, planFacts(row, f));
      const undo: UndoOp[] = [];
      let activityId: number | null = null;
      if (filled.length > 0) {
        // A game with a newly found Steam app and no art yet is looked up again, as when linking by hand.
        const extra = changes.steamAppId != null && row.artStatus !== "found" ? { artStatus: null } : {};
        // An explicit request clears the "leave alone" mark of what it filled.
        const unskip = opts.manual && filled.some((k) => row.detailsSkip.includes(k)) ? { detailsSkip: row.detailsSkip.filter((k) => !filled.includes(k)) } : {};
        // A new release date means the launch-day notification can fire again.
        const reDate = changes.releaseDate !== undefined && row.releaseNotifiedAt ? { releaseNotifiedAt: null } : {};
        const all = { ...changes, ...extra, ...unskip, ...reDate };
        undo.push(restoreOp("games", row, all));
        await tx.update(games).set({ ...all, ...quiet, detailsCheckedAt: checkedAt }).where(eq(games.id, gameId));
        const what = filled.filter((k) => !(k in move)).map((k) => LABELS[k] ?? k).join(", ");
        const moved = move.releaseDate ? `Release date of ${row.title} moved from ${day(row.releaseDate)} to ${day(move.releaseDate)}` : "";
        const summary = !moved ? `Filled in details for ${row.title}: ${what}` : what ? `${moved}; filled in ${what}` : moved;
        activityId = await record(tx, { action: "details.fill", summary, undo, source, parents: [] });
      } else {
        await tx.update(games).set({ ...quiet, detailsCheckedAt: checkedAt }).where(eq(games.id, gameId));
      }
      if (row.earlyAccess && quiet.earlyAccess === false) {
        await record(tx, { action: "details.earlyAccess", summary: `${row.title} left early access`, undo: null, source, parents: [] });
      }
      const [after] = await tx.select().from(games).where(eq(games.id, gameId));
      return { result: toGame(after!), activityId, filled };
    });
    if (done.result.steamAppId != null && done.result.compatCheckedAt == null) this.opts.onSteamGame?.();
    return done;
  }

  // --- a run over the games that are due ---------------------------------------------------------------------

  /** Games due for a lookup, oldest first (never looked up first). */
  async due(limit = MAX_PER_RUN): Promise<number[]> {
    const now = this.now();
    const weekAgo = new Date(now.getTime() - RECHECK_MISSING_MS);
    const dayAgo = new Date(now.getTime() - RECHECK_UNRELEASED_MS);
    const earlyAgo = new Date(now.getTime() - RECHECK_EARLY_ACCESS_MS);
    const today = todayIn(this.opts.timeZone ?? "UTC", now);
    const year = Number(today.slice(0, 4));
    const missing = sql`(${games.releaseYear} is null or ${games.genre} is null or btrim(${games.genre}) = '' or ${games.hltbMainMin} is null)`;
    const unreleased = sql`((${games.releaseYear} is null and ${games.releaseDate} is null) or ${games.releaseDate} > ${today}::date or ${games.releaseYear} > ${year})`;
    // Series come from IGDB only, so they are waited for only while it is set up and its keys work.
    const noSeries = this.igdb && !this.igdbBroken ? sql` or ${and(isNull(games.series), notInArray(games.id, [...this.igdbFailed]))}` : sql``;
    const rows = await this.db
      .select({ id: games.id })
      .from(games)
      .where(
        and(
          isNull(games.deletedAt),
          sql`(${games.detailsCheckedAt} is null
            or (${missing} and ${games.detailsCheckedAt} < ${weekAgo})
            or (${missing} and ${games.enrichedAt} is not null and ${games.detailsCheckedAt} < ${games.enrichedAt})
            or (${unreleased} and ${games.detailsCheckedAt} < ${dayAgo})
            or (${games.steamAppId} is not null and ${games.earlyAccess} and ${games.steamExtrasCheckedAt} < ${earlyAgo})
            or (${games.steamAppId} is not null and (${games.steamExtrasCheckedAt} is null or ${games.genres} is null or ${games.developers} is null))${noSeries})`,
        ),
      )
      .orderBy(sql`${games.detailsCheckedAt} asc nulls first`, desc(games.id)) // the newest game first, so one you just added does not wait behind an import
      .limit(limit);
    return rows.map((r) => r.id);
  }

  async run(): Promise<RunSummary> {
    const out: RunSummary = { at: this.now().toISOString(), checked: 0, filled: 0, stoppedBecause: null };
    if (!this.enabled) return { ...out, stoppedBecause: "Lookups are off (ENRICH=off)." };
    const cap = this.pace.begin();
    if (!cap) {
      this.opts.onSteamGame?.(); // compatibility has its own sources; it need not wait for ours
      return { ...out, stoppedBecause: "A lookup is already running, or the next one is waiting its turn." };
    }
    let tried = 0;
    let more = false;
    let busy = false;
    try {
      if (!(await getSettings(this.db)).details.autoFill) return { ...out, stoppedBecause: "Automatic details are off in Settings." };
      const ids = await this.due(cap + 1);
      more = ids.length > cap;
      for (const id of ids.slice(0, cap)) {
        tried++;
        try {
          const r = await this.fillOne(id, "system");
          out.checked++;
          if (r.filled.length) out.filled++;
        } catch (e) {
          if (e instanceof DetailsBusyError) {
            out.stoppedBecause = "A source is busy; the rest will be looked up on the next run.";
            busy = true;
            break;
          }
          if (e instanceof NotFoundError) continue; // deleted while we were running
          this.opts.log?.(`Game details failed for game ${id}: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      out.stoppedBecause = `Details lookup failed: ${(e as Error).message}`;
      more = false;
    } finally {
      this.pace.end({ tried, more, busy });
      this.lastRun = out;
      this.opts.onSteamGame?.();
    }
    if (out.filled || out.stoppedBecause) {
      this.opts.log?.(`Game details: looked up ${out.checked}, filled ${out.filled}${out.stoppedBecause ? `. Stopped: ${out.stoppedBecause}` : ""}`);
    }
    return out;
  }

  /** A change may have added games, or the art lookup finished one: look soon (debounced). */
  kick(): void {
    if (this.enabled) this.pace.kick();
  }

  /** First run a minute after start, then every 6 hours. */
  start() {
    if (!this.enabled) return;
    const tick = () => void this.run().catch((e) => this.opts.log?.(`Game details failed: ${(e as Error).message}`));
    this.timers.first = setTimeout(() => {
      tick();
      this.timers.every = setInterval(tick, DETAILS_INTERVAL_MS);
      this.timers.every.unref();
    }, FIRST_RUN_DELAY_MS);
    this.timers.first.unref();
  }

  stop() {
    clearTimeout(this.timers.first);
    clearInterval(this.timers.every);
    this.pace.stop();
  }
}

// One filler per database, shared by main.ts (which starts it), the middleware that kicks it and the routes.
const registry = new WeakMap<Db, DetailsFiller>();
export const registerDetails = (db: Db, filler: DetailsFiller) => void registry.set(db, filler);
export const detailsFor = (db: Db) => registry.get(db);
