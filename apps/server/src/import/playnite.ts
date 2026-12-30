/**
 * Playnite library import (Epic, GOG, Xbox, EA, Ubisoft, Steam and the rest in one go).
 *
 * Preview reads an exported file (see playnite-parse.ts) and changes nothing: each game is matched to the tracker by
 * Steam app id (Steam rows only), then exact title, then edition-aware title, exactly like the Steam import.
 * Apply takes the rows you ticked and matches them again, so the result never depends on a stale preview:
 *  - games the tracker doesn't have are added as owned games (backlog by default, playing or completed when you pick), on the
 *    platform sent for them; a row that sends none gets your default platform (the web sends the default unless you choose the file's);
 *  - games it already has are left alone, except an empty platform or release year, which are filled in;
 *  - re-importing the same file adds nothing.
 * A game Playnite calls Beaten or Completed is never made a completion on its own: you opt in per game, and the
 * completion is dated by Playnite's last activity (or today) with the play time as the time played.
 * Steam's own play time columns are not touched; they belong to the Steam sync.
 */
import { PLAYED_BEFORE_MIN } from "@gt/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { normalizeTitle, rankTitle } from "../enrich/match.ts";
import { record, restoreOp, type ActivitySource, type UndoOp } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { completions, games } from "../db/schema.ts";
import { insertGame } from "../services/games.ts";
import { getSettings } from "../services/settings.ts";
import { ValidationError } from "../services/errors.ts";
import { isFinished, isPlayingNow, parsePlaynite, PlayniteParseError, type PlayniteFile, type PlayniteRow } from "./playnite-parse.ts";

export const MAX_PLAYNITE_BYTES = 5 * 1024 * 1024;
export const MAX_PLAYNITE_ROWS = 20_000;

export type PlayniteAction = "backlog" | "playing" | "completed";
export type MatchHow = "steam" | "exact" | "edition";

export interface PlaynitePreviewRow {
  /** Normalised title: unique within the preview. */
  key: string;
  title: string;
  /** Libraries the game is in (Steam, Epic, GOG, ...). */
  sources: string[];
  /** Steam app id, when the library is Steam and the game id is a number. */
  steamAppId: number | null;
  playtimeMin: number;
  /** Playnite's own completion status, as written. */
  status: string | null;
  /** Beaten or Completed in Playnite: the preview offers "mark as completed", off by default. */
  finishedInPlaynite: boolean;
  playingInPlaynite: boolean;
  hidden: boolean;
  favorite: boolean;
  releaseYear: number | null;
  /** LastActivity (a completion would be dated with it). */
  lastActivity: string | null;
  /** Suggested platform for an added game, from the Platforms column or the library. */
  platform: string | null;
  /** What the import does by default for this row. */
  action: PlayniteAction;
  playedBefore: boolean;
  match: { gameId: number; title: string; how: MatchHow; status: string } | null;
  /** Empty fields of the tracked game this import would fill in. */
  fill: ("platform" | "releaseYear")[];
}

export interface PlaynitePreview {
  format: "csv" | "json";
  /** The CSV delimiter that was detected, shown as a word. */
  delimiter: string | null;
  mapped: Record<string, string>;
  ignored: string[];
  notes: string[];
  total: number;
  rows: PlaynitePreviewRow[];
  libraries: { name: string; count: number }[];
  /** Platforms the suggestions drew on. */
  suggested: { pc: string | null; xbox: string | null };
}

export interface PlayniteApplyRow {
  title: string;
  steamAppId?: number | null;
  playtimeMin: number;
  action: PlayniteAction;
  platform?: string | null;
  releaseYear?: number | null;
  /** For action "completed": defaults to today. */
  completedOn?: string | null;
}

export interface PlayniteApplyResult {
  added: number;
  playing: number;
  completed: number;
  filled: number;
  /** Rows that were already tracked and needed nothing. */
  skipped: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Platform suggestions

const PC_LIBRARIES = /^(steam|epic|epic games( store)?|gog|gog galaxy|origin|ea app|ea play|ea desktop|ubisoft( connect)?|uplay|battle\.?net|blizzard|itch(\.io)?|amazon( games)?|humble( bundle)?|rockstar|microsoft store|bethesda|riot|twitch|indiegala|legacy games|pc|windows|manual)\b/i;
const PC_PLATFORM = /^(pc|windows|linux|mac|macos|steam ?deck|steamos)\b/i;
const XBOX_LIBRARY = /^xbox\b|\bxbox (live|app|game pass|series)/i;
const norm = (s: string) => s.toLowerCase().replace(/\b(sony|nintendo|microsoft|sega)\b/g, "").replace(/[^a-z0-9]+/g, "");

interface PlatformPicks {
  pc: string | null;
  xbox: string | null;
  all: string[];
}

/** The user's most used PC platform (from tracked games, then settings) and their Xbox Series platform. */
export function platformPicks(trackedPlatforms: (string | null)[], settingsPlatforms: string[]): PlatformPicks {
  const count = new Map<string, number>();
  for (const p of trackedPlatforms) if (p) count.set(p, (count.get(p) ?? 0) + 1);
  const all = [...new Set([...count.keys(), ...settingsPlatforms])];
  const pcBest = [...count.entries()].filter(([p]) => PC_PLATFORM.test(p)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  const pc = pcBest ?? settingsPlatforms.find((p) => PC_PLATFORM.test(p)) ?? null;
  const xbox = all.find((p) => /^xbox series/i.test(p)) ?? null;
  return { pc, xbox, all };
}

/** Map one Playnite platform or library name onto a platform the user has. */
function platformFor(name: string, picks: PlatformPicks): string | null {
  const n = name.trim();
  if (!n) return null;
  if (PC_PLATFORM.test(n) || /^pc\b/i.test(n) || PC_LIBRARIES.test(n)) return picks.pc;
  if (/xbox series/i.test(n) || XBOX_LIBRARY.test(n)) return picks.xbox;
  const key = norm(n);
  return picks.all.find((p) => norm(p) === key) ?? null;
}

export function suggestPlatform(row: Pick<PlayniteRow, "platforms" | "sources">, picks: PlatformPicks): string | null {
  for (const p of row.platforms) {
    const hit = platformFor(p, picks);
    if (hit) return hit;
  }
  for (const s of row.sources) {
    const hit = platformFor(s, picks);
    if (hit) return hit;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Matching against the tracker

interface Tracked {
  id: number;
  title: string;
  steamAppId: number | null;
  platform: string | null;
  releaseYear: number | null;
  status: string;
}

class TrackedIndex {
  private byApp = new Map<number, Tracked>();
  private byNorm = new Map<string, Tracked>();
  private byFirst = new Map<string, Tracked[]>();
  constructor(list: Tracked[]) {
    for (const g of list) this.add(g);
  }
  add(g: Tracked) {
    if (g.steamAppId != null && !this.byApp.has(g.steamAppId)) this.byApp.set(g.steamAppId, g);
    const n = normalizeTitle(g.title);
    if (!n) return;
    if (!this.byNorm.has(n)) this.byNorm.set(n, g);
    const f = n.split(" ")[0]!;
    const b = this.byFirst.get(f);
    if (b) b.push(g);
    else this.byFirst.set(f, [g]);
  }
  find(title: string, steamAppId: number | null): { game: Tracked; how: MatchHow } | null {
    if (steamAppId != null) {
      const g = this.byApp.get(steamAppId);
      if (g) return { game: g, how: "steam" };
    }
    const n = normalizeTitle(title);
    if (!n) return null;
    const exact = this.byNorm.get(n);
    if (exact) return { game: exact, how: "exact" };
    for (const g of this.byFirst.get(n.split(" ")[0]!) ?? []) if (rankTitle(g.title, title) === "edition") return { game: g, how: "edition" };
    return null;
  }
}

async function loadTracked(db: Db): Promise<Tracked[]> {
  const rows = await db
    .select({ id: games.id, title: games.title, steamAppId: games.steamAppId, platform: games.platform, releaseYear: games.releaseYear, status: games.status })
    .from(games)
    .where(isNull(games.deletedAt));
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------
// Preview

const DELIMITER_NAME: Record<string, string> = { ",": "comma", ";": "semicolon", "\t": "tab", "|": "pipe" };

function steamAppIdOf(row: PlayniteRow): number | null {
  if (!row.sources.some((s) => /^steam$/i.test(s))) return null;
  return row.gameId && /^\d{1,10}$/.test(row.gameId) && Number(row.gameId) > 0 && Number(row.gameId) <= 2_147_483_647 ? Number(row.gameId) : null;
}

/** The same game listed by several libraries becomes one row: libraries listed together, play time added up. */
function mergeRows(rows: PlayniteRow[]): PlayniteRow[] {
  const by = new Map<string, PlayniteRow>();
  for (const r of rows) {
    const k = normalizeTitle(r.title) || r.title.toLowerCase();
    const have = by.get(k);
    if (!have) {
      by.set(k, { ...r, sources: [...r.sources], platforms: [...r.platforms] });
      continue;
    }
    for (const s of r.sources) if (!have.sources.includes(s)) have.sources.push(s);
    for (const p of r.platforms) if (!have.platforms.includes(p)) have.platforms.push(p);
    have.playtimeMin += r.playtimeMin;
    have.gameId ??= r.gameId;
    have.status = isFinished(have.status) ? have.status : isFinished(r.status) ? r.status : (have.status ?? r.status);
    have.releaseYear ??= r.releaseYear;
    have.hidden = have.hidden && r.hidden;
    have.favorite ||= r.favorite;
    if ((r.lastActivity ?? "") > (have.lastActivity ?? "")) have.lastActivity = r.lastActivity;
  }
  return [...by.values()];
}

export function parsePlayniteText(text: string): PlayniteFile {
  if (text.length > MAX_PLAYNITE_BYTES) throw new ValidationError("That file is larger than 5 MB. Export fewer columns or split the library.");
  try {
    const f = parsePlaynite(text);
    if (f.rows.length > MAX_PLAYNITE_ROWS) throw new ValidationError(`That file has more than ${MAX_PLAYNITE_ROWS} games.`);
    if (f.rows.length === 0) throw new ValidationError("No games found in that file.");
    return f;
  } catch (e) {
    if (e instanceof PlayniteParseError) throw new ValidationError(e.message);
    throw e;
  }
}

export async function previewPlaynite(db: Db, text: string): Promise<PlaynitePreview> {
  const file = parsePlayniteText(text);
  const [tracked, settings] = await Promise.all([loadTracked(db), getSettings(db)]);
  const picks = platformPicks(tracked.map((g) => g.platform), settings.platforms);
  const index = new TrackedIndex(tracked);
  const merged = mergeRows(file.rows);
  const rows: PlaynitePreviewRow[] = merged.map((r) => {
    const steamAppId = steamAppIdOf(r);
    const m = index.find(r.title, steamAppId);
    const platform = suggestPlatform(r, picks);
    const finished = isFinished(r.status);
    const fill: PlaynitePreviewRow["fill"] = [];
    if (m) {
      if (m.game.platform == null && platform) fill.push("platform");
      if (m.game.releaseYear == null && r.releaseYear) fill.push("releaseYear");
    }
    return {
      key: normalizeTitle(r.title) || r.title.toLowerCase(),
      title: r.title,
      sources: r.sources,
      steamAppId,
      playtimeMin: r.playtimeMin,
      status: r.status,
      finishedInPlaynite: finished,
      playingInPlaynite: isPlayingNow(r.status),
      hidden: r.hidden,
      favorite: r.favorite,
      releaseYear: r.releaseYear,
      lastActivity: r.lastActivity,
      platform,
      action: "backlog",
      playedBefore: r.playtimeMin >= PLAYED_BEFORE_MIN,
      match: m ? { gameId: m.game.id, title: m.game.title, how: m.how, status: m.game.status } : null,
      fill,
    };
  });
  const libs = new Map<string, number>();
  for (const r of rows) for (const s of r.sources.length ? r.sources : ["No library"]) libs.set(s, (libs.get(s) ?? 0) + 1);
  return {
    format: file.format,
    delimiter: file.delimiter ? (DELIMITER_NAME[file.delimiter] ?? file.delimiter) : null,
    mapped: file.mapped as Record<string, string>,
    ignored: file.ignored,
    notes: file.notes,
    total: rows.length,
    rows,
    libraries: [...libs.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    suggested: { pc: picks.pc, xbox: picks.xbox },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Apply

export async function applyPlaynite(db: Db, rows: PlayniteApplyRow[], today: string, source: ActivitySource): Promise<{ result: PlayniteApplyResult; activityId: number | null }> {
  if (rows.length === 0) throw new ValidationError("Tick at least one game to import.");
  if (rows.length > MAX_PLAYNITE_ROWS) throw new ValidationError(`That's more than ${MAX_PLAYNITE_ROWS} games at once.`);
  return db.transaction(async (tx) => {
    // Lock out a second import running at the same moment: both would otherwise add the same games.
    await tx.execute(sql`select pg_advisory_xact_lock(7160423)`);
    const index = new TrackedIndex(await loadTracked(tx as unknown as Db));
    const undo: UndoOp[] = [];
    const seen = new Set<string>();
    const out: PlayniteApplyResult = { added: 0, playing: 0, completed: 0, filled: 0, skipped: 0 };
    for (const r of rows) {
      const title = r.title.replace(/\s+/g, " ").trim();
      if (!title) continue;
      const key = normalizeTitle(title) || title.toLowerCase();
      if (seen.has(key)) {
        out.skipped++;
        continue;
      }
      seen.add(key);
      const hit = index.find(title, r.steamAppId ?? null);
      if (hit) {
        const changes: { platform?: string; releaseYear?: number } = {};
        if (hit.game.platform == null && r.platform) changes.platform = r.platform;
        if (hit.game.releaseYear == null && r.releaseYear) changes.releaseYear = r.releaseYear;
        if (Object.keys(changes).length === 0) {
          out.skipped++;
          continue;
        }
        const [row] = await tx.select().from(games).where(and(eq(games.id, hit.game.id), isNull(games.deletedAt))).for("update");
        if (!row) continue;
        undo.push(restoreOp("games", row, changes));
        await tx.update(games).set(changes).where(eq(games.id, row.id));
        Object.assign(hit.game, changes);
        out.filled++;
        continue;
      }
      const status = r.action;
      const created = await insertGame(tx, {
        title,
        owned: true,
        playedBefore: r.playtimeMin >= PLAYED_BEFORE_MIN,
        platform: r.platform,
        releaseYear: r.releaseYear ?? null,
        addedOn: today,
        status,
        origin: "backlog",
      });
      undo.push(...created.undo);
      if (r.steamAppId != null) await tx.update(games).set({ steamAppId: r.steamAppId }).where(eq(games.id, created.row.id));
      if (status === "completed") {
        const done = r.completedOn && /^\d{4}-\d{2}-\d{2}$/.test(r.completedOn) && r.completedOn <= today ? r.completedOn : today;
        const [c] = await tx
          .insert(completions)
          .values({ gameId: created.row.id, completedOn: done, playedMin: r.playtimeMin > 0 ? r.playtimeMin : null })
          .returning({ id: completions.id });
        undo.push({ op: "delete", table: "completions", id: c!.id });
        out.completed++;
      } else if (status === "playing") out.playing++;
      index.add({ id: created.row.id, title, steamAppId: r.steamAppId ?? null, platform: created.row.platform, releaseYear: r.releaseYear ?? null, status });
      out.added++;
    }
    const parts = [
      out.added && `added ${out.added} ${out.added === 1 ? "game" : "games"}`,
      out.completed && `${out.completed} completed`,
      out.filled && `filled in ${out.filled}`,
    ].filter(Boolean);
    // Nothing changed (the file was imported before): no activity, so there is nothing to undo.
    const activityId = undo.length === 0 ? null : await record(tx, { action: "playnite.import", summary: `Library import: ${parts.join(", ")}`, undo, source });
    return { result: out, activityId };
  });
}
