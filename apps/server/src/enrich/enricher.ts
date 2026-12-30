/**
 * Background art + link lookup. One game at a time, driven by the database, most recently touched first
 * (a game you just added, re-fetched or renamed doesn't wait behind a big import):
 * a game whose art_status is NULL (never looked up) or 'pending' (interrupted) is next in line.
 * New, imported, promoted and restored games start NULL, so they are picked up without any wiring;
 * the app calls kick() after each change so it happens within seconds rather than at the next poll.
 * Each finished game is passed on (onDone) to the details lookup, which may now have a Steam app to work from.
 *
 * Art is a cache of Steam images under DATA_DIR/art/steam/<appId>/, keyed by Steam app (not game id),
 * so restores and re-imports that reuse ids can never show another game's picture.
 *
 * A picture that fails to download is not a picture that doesn't exist. Only 404 and 410 mean "none". Otherwise the
 * game is finished with what did come (and what is already on disk), marked MISSED, and tried again a few times a little
 * later without holding up the queue; after that the weekly retry takes it. Nothing is deleted before its replacement
 * has arrived. When a few games in a row get nothing at all, the queue rests as it does when offline.
 */
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, asc, eq, inArray, isNotNull, isNull, like, lt, ne, or, sql } from "drizzle-orm";
import { ART_KINDS, type ArtKind, type ArtShape } from "@gt/core";
import type { Db } from "../db/client.ts";
import { games } from "../db/schema.ts";
import { AuthError, TransientError } from "../wishlist/http.ts";
import type { IgdbClient } from "../wishlist/igdb.ts";
import { downloadIgdbArt, findIgdbGame, igdbArtFile, igdbRoot, setIgdbLink, writeIgdbArt } from "./igdb-art.ts";
import { findBaseGame } from "./match.ts";
import { downloadWikiCover, findWikiCover, setWikiLink, type WikiInfo, wikiArtFile, writeWikiArt } from "./wikipedia.ts";
import { type ArtReport, httpFailure, writeArtReport } from "./art-report.ts";
import { fetchedArtFile, fetchedKinds, fetchedShapes, kindsWithOwn, ownArt, previousApps, setPreviousApp, sortOne } from "./art-slots.ts";
import { downloadSgdbArt, findSgdbGame, sgdbArtFile, sgdbRoot, SgdbAuthError, setSgdbLink, writeSgdbArt } from "./steamgriddb.ts";
import {
  downloadSteamArt,
  findBackloggdUrl,
  findSteamApp,
  HttpClient,
  PictureFailedError,
  RateLimitedError,
  type ArtImage,
  type FetchLike,
} from "./sources.ts";

export interface EnricherOptions {
  db: Db;
  /** DATA_DIR; art goes in <dataDir>/art. */
  dataDir: string;
  fetch?: FetchLike;
  /** Per-host request gaps (tests pass zeros). */
  gaps?: Record<string, number>;
  log?: (msg: string) => void;
  /** Idle poll interval (ms) in case a kick is missed. */
  pollMs?: number;
  /** Pause after a rate limit or network failure (ms). */
  backoffMs?: number;
  /** SteamGridDB API key; empty or missing turns that source off (main.ts passes env.STEAMGRIDDB_API_KEY). */
  steamGridDbKey?: string;
  /** IGDB client (the wishlist's, shared); missing turns that source off. main.ts sets it with setIgdb. */
  igdb?: IgdbClient | null;
  /** Called after each game's lookup (found or not). */
  onDone?: () => void;
}

export interface EnrichCounts {
  /** Not looked up yet (or queued). */
  queued: number;
  found: number;
  notFound: number;
  skipped: number;
  error: number;
  /** Games without a Backloggd / HLTB link. */
  missingBackloggd: number;
  missingHltb: number;
}

const EXT_TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

/** enrich_error of a game that was finished without some pictures: the weekly retry takes it again. */
const MISSED = "Some pictures couldn't be downloaded.";
/** How often a game is tried before the queue stops waiting for it. */
const TRIES = 3;
const DAY_MS = 86_400_000;

/** Games worth another look when sources change or a week passes: no art found, marked not on Steam, failed, or "found" with nothing on disk or with pictures missed. */
const NEEDS_ART = or(
  inArray(games.artStatus, ["not_found", "skipped", "error"]),
  and(eq(games.artStatus, "found"), or(sql`cardinality(${games.artKinds}) = 0`, like(games.enrichError, `${MISSED}%`))),
);

/** What one lookup couldn't fetch. */
interface Misses {
  /** A picture didn't come. */
  any: boolean;
  /** The queue has stopped for this game often enough: finish without whatever doesn't come. */
  giveUp: boolean;
}
type Outcome = "ok" | "partial" | "nothing";

/** A failure worth retrying later rather than recording against the game (offline, timeout, 5xx, 429). */
function isTransient(e: unknown): boolean {
  if (e instanceof RateLimitedError) return true;
  if (e instanceof TransientError) return true; // IGDB / Twitch: unreachable, 429, 5xx
  if (e instanceof TypeError) return true; // fetch: DNS, refused, reset, offline
  const name = (e as { name?: string })?.name;
  if (name === "TimeoutError" || name === "AbortError") return true;
  return /answered 5\d\d/.test((e as Error)?.message ?? "");
}

export class Enricher {
  private db: Db;
  private http: HttpClient;
  private artRoot: string;
  private log: (msg: string) => void;
  private pollMs: number;
  private backoffMs: number;
  private dataDir: string;
  private sgdbKey: string;
  /** Set after SteamGridDB refused the key; stays off until restart. */
  private sgdbDisabled = false;
  private igdb: IgdbClient | null;
  /** Set after IGDB/Twitch refused the keys; stays off until restart. */
  private igdbDisabled = false;
  /** True once a source set was given up front (tests); main.ts sets IGDB later through setIgdb. */
  private sourcesKnown: boolean;
  private lastStaleRun = 0;
  private wake: (() => void) | null = null;
  private stopped = true;
  private onDone: (() => void) | undefined;
  private loopDone: Promise<void> | null = null;
  private pausedUntil = 0;
  /** Games whose pictures didn't all come: how often so far and when to try again. Forgotten on a restart. */
  private again = new Map<number, { tries: number; at: number }>();
  /** The game that last stopped the whole queue, and how often in a row. */
  private stuck = { id: 0, n: 0 };
  /** Games in a row that got no picture at all from a failing host. */
  private dry = 0;
  /** Games "Refresh art" was pressed for: their cached Steam files are downloaded anew. */
  private fresh = new Set<number>();
  /** When each game with a missing file was last queued again. */
  private healed = new Map<number, number>();
  /** The game being looked up right now (for the UI's "looking up…" state). */
  current: number | null = null;
  lastError: string | null = null;

  constructor(o: EnricherOptions) {
    this.db = o.db;
    this.http = new HttpClient(o.fetch, o.gaps);
    this.dataDir = o.dataDir;
    this.sgdbKey = o.steamGridDbKey?.trim() ?? "";
    this.igdb = o.igdb ?? null;
    this.sourcesKnown = !!o.igdb;
    this.artRoot = path.join(o.dataDir, "art", "steam");
    this.log = o.log ?? (() => {});
    this.pollMs = o.pollMs ?? 60_000;
    this.backoffMs = o.backoffMs ?? 5 * 60_000;
    this.onDone = o.onDone;
  }

  /** Turn the IGDB art source on (or off with null). Used by main.ts once the wishlist's client exists. */
  setIgdb(client: IgdbClient | null): void {
    this.igdb = client;
    this.igdbDisabled = false;
    this.sourcesKnown = true;
    if (!this.stopped) void this.checkSources().catch((e) => this.log(`art sources: ${(e as Error).message}`));
  }

  /** The art sources in use now (Wikipedia is keyless, so always). */
  private sourceSet(): string[] {
    return ["steam", ...(this.sgdbKey ? ["steamgriddb"] : []), ...(this.igdb ? ["igdb"] : []), "wikipedia"];
  }

  /**
   * When the set of art sources differs from the last run (a key was added, or a new source shipped), queue every
   * game without art (not found, not on Steam, failed, found with no files) once: it may have art now. The last-seen set lives in DATA_DIR/art/sources.json. Returns how many.
   */
  async checkSources(): Promise<number> {
    const file = path.join(this.dataDir, "art", "sources.json");
    const now = this.sourceSet();
    let before: string[] | null = null;
    try {
      const raw = JSON.parse(await readFile(file, "utf8")) as { sources?: unknown };
      if (Array.isArray(raw.sources)) before = raw.sources.filter((x): x is string => typeof x === "string");
    } catch {
      /* first run */
    }
    if (before && before.length === now.length && now.every((x) => before.includes(x))) return 0;
    const rows = await this.db
      .update(games)
      .set({ artStatus: null, enrichError: null })
      .where(and(isNull(games.deletedAt), NEEDS_ART))
      .returning({ id: games.id });
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify({ sources: now }));
    await rename(tmp, file);
    if (rows.length > 0) {
      this.log(`art sources changed; looking again for ${rows.length} game(s) without art.`);
      this.kick();
    }
    return rows.length;
  }

  /** Queue a gentle batch of games without art whose last attempt is over 7 days old. Returns how many. */
  async requeueStale(limit = 20): Promise<number> {
    const cutoff = new Date(Date.now() - 7 * 86_400_000);
    const ids = await this.db
      .select({ id: games.id })
      .from(games)
      .where(and(isNull(games.deletedAt), NEEDS_ART, lt(games.enrichedAt, cutoff)))
      .orderBy(asc(games.enrichedAt))
      .limit(limit);
    if (ids.length === 0) return 0;
    await this.db
      .update(games)
      .set({ artStatus: null, enrichError: null })
      .where(and(inArray(games.id, ids.map((r) => r.id)), NEEDS_ART));
    this.kick();
    return ids.length;
  }

  // --- lifecycle -------------------------------------------------------------------------------------------

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    if (this.sourcesKnown) void this.checkSources().catch((e) => this.log(`art sources: ${(e as Error).message}`));
    this.loopDone = this.loop();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.wake?.();
    await this.loopDone;
  }

  /** Something changed: look for work now instead of at the next poll. */
  kick(): void {
    if (Date.now() >= this.pausedUntil) this.wake?.();
  }

  private async loop(): Promise<void> {
    while (!this.stopped) {
      let worked = false;
      if (Date.now() >= this.pausedUntil) {
        try {
          worked = await this.step();
        } catch (e) {
          this.log(`art lookup: ${(e as Error).message}`);
        }
      }
      // Once a day, give a small batch of week-old "not found" games another chance.
      if (!worked && !this.stopped && Date.now() - this.lastStaleRun > 86_400_000) {
        this.lastStaleRun = Date.now();
        try {
          worked = (await this.requeueStale()) > 0;
        } catch (e) {
          this.log(`art requeue: ${(e as Error).message}`);
        }
      }
      if (!worked && !this.stopped) {
        const wait = Math.max(0, this.pausedUntil - Date.now()) || this.pollMs;
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, wait);
          this.wake = () => {
            clearTimeout(t);
            resolve();
          };
        });
        this.wake = null;
      }
    }
  }

  /** Process the queue until it's empty (tests, CLI). Returns how many games were looked up. */
  async drain(): Promise<number> {
    let n = 0;
    while (await this.step()) n++;
    return n;
  }

  // --- one game --------------------------------------------------------------------------------------------

  /** Look up the next queued game. False when the queue is empty or lookups are paused. */
  async step(): Promise<boolean> {
    await this.requeueDue();
    const [row] = await this.db
      .update(games)
      .set({ artStatus: "pending" })
      .where(
        eq(
          games.id,
          sql`(select id from ${games} where ${games.deletedAt} is null and (${games.artStatus} is null or ${games.artStatus} = 'pending') order by ${games.updatedAt} desc, id limit 1)`,
        ),
      )
      .returning();
    if (!row) return false;
    this.current = row.id;
    const stops = this.stuck.id === row.id ? this.stuck.n : 0;
    const giveUp = stops >= TRIES - 1;
    try {
      const outcome = await this.enrichOne(row, giveUp);
      this.lastError = null;
      this.stuck = { id: 0, n: 0 };
      if (outcome) this.followUp(row.id, outcome);
    } catch (e) {
      const msg = (e as Error).message || String(e);
      // A source that answers 5xx for this one game every time mustn't hold up the rest for ever.
      if (isTransient(e) && !(giveUp && /answered 5\d\d/.test(msg))) {
        this.stuck = { id: row.id, n: stops + 1 };
        // Leave it pending and pause the whole queue: retrying the next game would fail the same way.
        this.pausedUntil = Date.now() + Math.max(this.backoffMs, e instanceof RateLimitedError ? (e.retryAfterMs ?? 0) : 0);
        this.lastError = `Couldn't reach ${msg.includes("backloggd") ? "Backloggd" : /wiki/.test(msg) ? "Wikipedia" : msg.includes("steamgriddb") ? "SteamGridDB" : /igdb|twitch/.test(msg) ? "IGDB" : "Steam"}; trying again in ${Math.round(this.backoffMs / 60_000)} min.`;
        this.log(`art lookup paused: ${msg}`);
        await this.db.update(games).set({ enrichError: this.lastError }).where(eq(games.id, row.id));
        return false;
      }
      this.log(`art lookup failed for game ${row.id}: ${msg}`);
      // A game that already has art keeps it, and is taken again like one with pictures missed.
      const had = row.artKinds.length > 0;
      await this.db
        .update(games)
        .set({ artStatus: had ? "found" : "error", enrichError: (had ? `${MISSED} ${msg}` : msg).slice(0, 300), enrichedAt: new Date() })
        .where(and(eq(games.id, row.id), eq(games.artStatus, "pending")));
    } finally {
      this.current = null;
    }
    this.onDone?.();
    return true;
  }

  /** Pictures that didn't come are asked for again a little later, a few times; then the weekly retry has the game. */
  private followUp(id: number, outcome: Outcome): void {
    if (outcome === "ok") {
      this.again.delete(id);
      this.dry = 0;
      return;
    }
    const tries = (this.again.get(id)?.tries ?? 0) + 1;
    this.again.set(id, { tries, at: tries < TRIES ? Date.now() + this.backoffMs * tries : Infinity });
    if (outcome === "partial") this.dry = 0;
    else if (++this.dry >= TRIES) {
      this.dry = 0;
      this.pausedUntil = Date.now() + this.backoffMs;
      this.lastError = `Pictures aren't coming through; trying again in ${Math.round(this.backoffMs / 60_000)} min.`;
    }
  }

  private async requeueDue(): Promise<void> {
    const due = [...this.again].filter(([, a]) => a.at <= Date.now());
    if (due.length === 0) return;
    for (const [, a] of due) a.at = Infinity;
    await this.db
      .update(games)
      .set({ artStatus: null, enrichError: null })
      .where(and(inArray(games.id, due.map(([id]) => id)), isNull(games.deletedAt), NEEDS_ART));
  }

  /** null: the game was changed while it was looked up, so the result was dropped. */
  private async enrichOne(row: typeof games.$inferSelect, giveUp: boolean): Promise<Outcome | null> {
    const misses: Misses = { any: false, giveUp };
    /** A source didn't answer at all: it takes away nothing it found before. */
    let unsure = false;
    /** A second look at a game that has art, not one "Refresh art" asked for. */
    const relook = row.artKinds.length > 0 && !this.fresh.has(row.id);
    const isDlc = row.type === "DLC";
    const report: ArtReport = { steam: "not checked", steamgriddb: "not checked", igdb: "not checked", wikipedia: "not checked", checkedAt: new Date().toISOString() };
    // Your own pictures win over every source. With one of each shape, or art already on file for the other, the art
    // lookups are skipped (the Backloggd link below still runs); with one picture and nothing fetched they still look.
    const current = (await sortOne(this.db, this.dataDir, row)) ? (await this.db.select().from(games).where(eq(games.id, row.id)))[0]! : row;
    const own = await ownArt(this.dataDir, current);
    const custom = !!own.legacy || !!(own.cover && own.banner) || (own.any && (await fetchedKinds(this.dataDir, row)).length > 0);
    let appId = row.notOnSteam ? null : row.steamAppId;
    let kinds: ArtKind[] = [];
    let sgdbId: number | null = null;
    let igdbId: number | null = null;
    let wikiId: number | null = null;
    if (custom) {
      for (const k of ["steam", "steamgriddb", "igdb", "wikipedia"] as const) report[k] = "not needed (custom cover)";
    } else {
      // Steam art
      if (!row.notOnSteam && appId == null) appId = (await findSteamApp(this.http, row.title, row.releaseYear, { baseEdition: !isDlc }))?.appId ?? null;
      // Add-ons use their base game's art; for DLC that comes before SteamGridDB.
      if (appId == null && !row.notOnSteam && isDlc) appId = await this.baseGameAppId(row);
      if (appId != null) kinds = await this.ensureArt(appId, misses, this.fresh.has(row.id));
      report.steam = row.notOnSteam ? "not on Steam" : appId == null ? "no match" : kinds.length > 0 ? "found" : misses.any ? "couldn't be downloaded" : "no art";

      // SteamGridDB, when Steam gave no art (or the game is marked not on Steam) and a key is set
      if (kinds.length > 0) report.steamgriddb = "not needed";
      else if (!this.sgdbKey) report.steamgriddb = "no key";
      else if (this.sgdbDisabled) report.steamgriddb = "error (key refused)";
      else {
        try {
          const id = (await findSgdbGame(this.http, this.sgdbKey, row.title, row.releaseYear, { baseEdition: !isDlc }))?.id ?? null;
          const got = id != null ? await this.ensureSgdbArt(id, misses) : [];
          if (got.length > 0) (sgdbId = id, (kinds = got));
          report.steamgriddb = sgdbId != null ? "found" : id != null ? "no art" : "no match";
        } catch (e) {
          if (isTransient(e)) throw e;
          if (e instanceof SgdbAuthError) {
            this.sgdbDisabled = true;
            report.steamgriddb = "error (key refused)";
            this.log("SteamGridDB refused the API key; skipping it until the server restarts.");
          } else {
            unsure = true;
            report.steamgriddb = httpFailure(e);
            this.log(`SteamGridDB lookup for game ${row.id}: ${(e as Error).message}`);
          }
        }
      }
      // IGDB, when nothing above has art and keys are set. Uses games.igdb_id when known, else a careful title search.
      if (kinds.length > 0) report.igdb = "not needed";
      else if (!this.igdb) report.igdb = "no key";
      else if (this.igdbDisabled) report.igdb = "error (keys refused)";
      else {
        try {
          let cover: string | null | undefined;
          let id = row.igdbId;
          if (id == null) {
            const m = await findIgdbGame(this.igdb, row.title, row.releaseYear, { isDlc });
            id = m?.igdbId ?? null;
            cover = m?.coverImageId;
          }
          const got = id != null ? await this.ensureIgdbArt(id, misses, cover) : [];
          if (got.length > 0) (igdbId = id, (kinds = got));
          report.igdb = igdbId != null ? "found" : id != null ? "no art" : "no match";
        } catch (e) {
          if (isTransient(e)) throw e;
          if (e instanceof AuthError) {
            this.igdbDisabled = true;
            report.igdb = "error (keys refused)";
            this.log("IGDB refused the client id or secret; skipping it for art until the server restarts.");
          } else {
            unsure = true;
            report.igdb = httpFailure(e);
            this.log(`IGDB lookup for game ${row.id}: ${(e as Error).message}`);
          }
        }
      }
      // Wikipedia (keyless; never needs Steam): the article's cover picture for games the sources above know nothing about.
      if (kinds.length > 0) report.wikipedia = "not needed";
      else if (isDlc) report.wikipedia = "not used for add-ons";
      else {
        try {
          const seen: WikiInfo = {};
          const m = await findWikiCover(this.http, row.title, row.releaseYear, seen);
          const img = m ? await this.attempt(() => downloadWikiCover(this.http, m), misses) : null;
          if (m && img) {
            await writeWikiArt(this.dataDir, m.pageId, "header", img);
            wikiId = m.pageId;
            kinds = ["header"];
          }
          report.wikipedia = wikiId != null ? "found" : img === undefined ? "couldn't be downloaded" : m || seen.noPicture ? "no picture" : "no article";
        } catch (e) {
          if (isTransient(e)) throw e;
          unsure = true;
          report.wikipedia = httpFailure(e);
          this.log(`Wikipedia lookup for game ${row.id}: ${(e as Error).message}`);
        }
      }
      // A subtitled title of a library game ("X: Y") borrows X's art as a last resort: not because a download failed, and
      // not in place of an app the game already had art from.
      if (kinds.length === 0 && !row.notOnSteam && !misses.any && !(relook && row.steamAppId != null)) {
        const base = await this.baseGameAppId(row);
        if (base != null) {
          const got = await this.ensureArt(base, misses, false);
          if (got.length > 0) (appId = base, (kinds = got), (report.steam = "found (base game)"));
        }
      }
    }

    // Backloggd link, only when the game has none (never overwrite one you entered)
    let backloggd: string | null = null;
    let note: string | null = null;
    if (!row.backloggdUrl) {
      try {
        backloggd = await findBackloggdUrl(this.http, row.title, row.releaseYear);
      } catch (e) {
        if (e instanceof RateLimitedError) throw e;
        note = `Backloggd lookup failed: ${(e as Error).message}`;
      }
    }

    // After a failure, and on a second look, what the game had stays: each source's link and the files on disk. Skipped
    // lookups keep theirs too; they serve the slot you have no picture for.
    const failed = misses.any || unsure;
    const keep = failed || relook;
    if (!custom) {
      if (!keep || sgdbId != null) await setSgdbLink(this.dataDir, row.id, sgdbId);
      if (!keep || igdbId != null) await setIgdbLink(this.dataDir, row.id, igdbId);
      if (!keep || wikiId != null) await setWikiLink(this.dataDir, row.id, wikiId);
    }
    if (!custom && keep) {
      const art = { id: row.id, steamAppId: row.notOnSteam ? null : appId ?? row.steamAppId };
      const kept: ArtKind[] = [];
      for (const k of ART_KINDS) if (kinds.includes(k) || (row.artKinds.includes(k) && (await fetchedArtFile(this.dataDir, art, k)))) kept.push(k);
      kinds = kept;
    }
    let fetched: ArtShape[] | null = null;
    if (own.any) {
      const art = { id: row.id, steamAppId: appId ?? row.steamAppId };
      kinds = kindsWithOwn(custom ? await fetchedKinds(this.dataDir, art) : kinds);
      fetched = await fetchedShapes(this.dataDir, art);
    }
    // Art from any source makes the game "found" (a not-on-Steam game keeps notOnSteam; Steam is never re-linked).
    const status = kinds.length > 0 ? "found" : misses.any ? "error" : row.notOnSteam ? "skipped" : "not_found";
    await writeArtReport(this.dataDir, row.id, report).catch((e: unknown) => this.log(`art report for game ${row.id}: ${(e as Error).message}`));
    // Guarded on 'pending': if you pressed "Fetch again" or "Not on Steam" meanwhile, that wins and this result is dropped.
    const done = await this.db
      .update(games)
      .set({
        artStatus: status,
        steamAppId: row.notOnSteam ? row.steamAppId : appId ?? row.steamAppId,
        artKinds: kinds,
        artFetched: fetched,
        artVersion: sql`${games.artVersion} + 1`,
        enrichedAt: new Date(),
        enrichError: [misses.any ? MISSED : null, note].filter(Boolean).join(" ") || null,
        backloggdUrl: backloggd ? sql`coalesce(${games.backloggdUrl}, ${backloggd})` : undefined,
      })
      .where(and(eq(games.id, row.id), eq(games.artStatus, "pending")))
      .returning({ id: games.id });
    if (done.length === 0) return null;
    if (!failed) this.fresh.delete(row.id);
    // Everything the new app has is here, so the one chosen before is no longer needed.
    if (!failed && !custom) await setPreviousApp(this.dataDir, row.id, null);
    return !misses.any ? "ok" : kinds.length > 0 ? "partial" : "nothing";
  }

  /** Steam app of the library game this one is an add-on of, or null. */
  private async baseGameAppId(row: typeof games.$inferSelect): Promise<number | null> {
    const bases = await this.db
      .select({ title: games.title, steamAppId: games.steamAppId })
      .from(games)
      .where(and(isNull(games.deletedAt), isNotNull(games.steamAppId), ne(games.id, row.id), ne(games.type, "DLC")));
    return findBaseGame(row.title, bases)?.steamAppId ?? null;
  }

  /** One picture: null when the source has none, undefined when it didn't come (noted in `misses`). */
  private async attempt(load: () => Promise<ArtImage | null>, misses: Misses): Promise<ArtImage | null | undefined> {
    try {
      return await load();
    } catch (e) {
      // Offline (a TypeError from fetch) is never given up on: everything waits, as it always has.
      if (!(e instanceof PictureFailedError) && !(misses.giveUp && !(e instanceof TypeError))) throw e;
      misses.any = true;
      this.log(`art download: ${(e as Error).message}`);
      return undefined;
    }
  }

  /** The cached SteamGridDB art for a game, downloading whatever isn't on disk yet. */
  private async ensureSgdbArt(sgdbId: number, misses: Misses): Promise<ArtKind[]> {
    const have = await cachedArt(sgdbRoot(this.dataDir), sgdbId);
    const kinds: ArtKind[] = [];
    for (const kind of ART_KINDS) {
      if (have.has(kind)) {
        kinds.push(kind);
        continue;
      }
      const img = await this.attempt(() => downloadSgdbArt(this.http, this.sgdbKey, sgdbId, kind), misses);
      if (!img) continue;
      await writeSgdbArt(this.dataDir, sgdbId, kind, img);
      kinds.push(kind);
    }
    return kinds;
  }

  /** The cached IGDB art for a game, downloading whatever isn't on disk yet (cover id: undefined looks it up when needed). */
  private async ensureIgdbArt(igdbId: number, misses: Misses, cover?: string | null): Promise<ArtKind[]> {
    const have = await cachedArt(igdbRoot(this.dataDir), igdbId);
    const kinds: ArtKind[] = [];
    for (const kind of ART_KINDS) {
      if (have.has(kind)) {
        kinds.push(kind);
        continue;
      }
      const img = await this.attempt(() => downloadIgdbArt(this.http, this.igdb!, igdbId, kind, cover), misses);
      if (!img) continue;
      await writeIgdbArt(this.dataDir, igdbId, kind, img);
      kinds.push(kind);
    }
    return kinds;
  }

  /**
   * The cached art for an app, downloading whatever isn't on disk yet, or everything anew (`fresh`). An old file is
   * replaced only once the new one is here, and removed only when the app no longer has that picture.
   */
  private async ensureArt(appId: number, misses: Misses, fresh: boolean): Promise<ArtKind[]> {
    const dir = path.join(this.artRoot, String(appId));
    const have = await this.cachedKinds(appId);
    const kinds: ArtKind[] = [];
    for (const kind of ART_KINDS) {
      const old = have.get(kind);
      if (old && !fresh) {
        kinds.push(kind);
        continue;
      }
      const img = await this.attempt(() => downloadSteamArt(this.http, appId, kind), misses);
      if (img) await writeAtomic(dir, kind, img);
      else if (old && img === null) await rm(path.join(dir, old), { force: true });
      if (img || (old && img === undefined)) kinds.push(kind);
    }
    return kinds;
  }

  private cachedKinds(appId: number): Promise<Map<ArtKind, string>> {
    return cachedArt(this.artRoot, appId);
  }

  // --- requests from the UI / API ----------------------------------------------------------------------------

  /**
   * A picture the database says a game has is not on disk: look the game up again, at most once a day. Nothing is
   * deleted or re-matched here; the lookup fetches what is missing.
   */
  async heal(gameId: number): Promise<void> {
    if (Date.now() - (this.healed.get(gameId) ?? -Infinity) < DAY_MS) return;
    this.healed.set(gameId, Date.now());
    await this.db
      .update(games)
      .set({ artStatus: null, enrichError: null })
      .where(and(eq(games.id, gameId), isNull(games.deletedAt), isNotNull(games.artStatus), ne(games.artStatus, "pending")));
    this.kick();
  }

  /**
   * Queue one game again. steamAppId: undefined keeps the current match, a number pins that Steam app,
   * null searches by title again. Its Steam files are downloaded anew; the old pictures stay until those arrive.
   */
  async refetch(gameId: number, opts: { steamAppId?: number | null; notOnSteam?: boolean } = {}): Promise<void> {
    const [row] = await this.db.select().from(games).where(and(eq(games.id, gameId), isNull(games.deletedAt)));
    if (!row) return;
    // "Fetch again" with no Steam instruction keeps a not-on-Steam mark (art then comes from SteamGridDB, IGDB or Wikipedia);
    // pinning or searching Steam (steamAppId given) clears it.
    const notOnSteam = opts.notOnSteam ?? (opts.steamAppId === undefined ? row.notOnSteam : false);
    const steamAppId = notOnSteam ? null : opts.steamAppId === undefined ? row.steamAppId : opts.steamAppId;
    // Another app (or a new search): the old one's pictures are served until the new ones are here.
    if (notOnSteam) await setPreviousApp(this.dataDir, gameId, null);
    else if (row.steamAppId != null && steamAppId !== row.steamAppId && (await this.cachedKinds(row.steamAppId)).size > 0) {
      await setPreviousApp(this.dataDir, gameId, row.steamAppId);
    }
    this.fresh.add(gameId);
    this.again.delete(gameId);
    await this.db
      .update(games)
      .set({
        artStatus: null,
        enrichError: null,
        notOnSteam,
        steamAppId,
        // What the old app's store page said does not hold for another one: the details lookup reads it again.
        ...(steamAppId === row.steamAppId ? {} : { genres: null, developers: null, series: null, steamExtrasCheckedAt: null, ...(row.criticSource === "metacritic" ? { criticScore: null, criticSource: null } : {}) }),
        artKinds: opts.notOnSteam ? [] : row.artKinds,
      })
      .where(eq(games.id, gameId));
    this.pausedUntil = 0;
    this.kick();
  }

  /** Queue every game without art (not found, not on Steam, failed) again. Returns how many. */
  async queueMissing(): Promise<number> {
    const rows = await this.db
      .update(games)
      .set({ artStatus: null, enrichError: null })
      .where(and(isNull(games.deletedAt), NEEDS_ART))
      .returning({ id: games.id });
    this.pausedUntil = 0;
    this.kick();
    return rows.length;
  }

  counts(): Promise<EnrichCounts> {
    return enrichCounts(this.db);
  }

  get paused(): boolean {
    return Date.now() < this.pausedUntil;
  }

  /**
   * Delete cached art no game (deleted ones included, for undo) points at. Skipped while games are queued:
   * after an import or restore they will likely match the same apps again, so the files are worth keeping.
   */
  async pruneCache(): Promise<number> {
    if ((await enrichCounts(this.db)).queued > 0) return 0;
    let dirs: string[];
    try {
      dirs = await readdir(this.artRoot);
    } catch {
      return 0;
    }
    const used = new Set(
      (await this.db.select({ id: games.steamAppId }).from(games).where(isNotNull(games.steamAppId))).map((r) => String(r.id)),
    );
    for (const id of Object.values(await previousApps(this.dataDir))) used.add(String(id));
    let n = 0;
    for (const d of dirs) {
      if (!used.has(d)) {
        await rm(path.join(this.artRoot, d), { recursive: true, force: true });
        n++;
      }
    }
    return n;
  }
}

export async function enrichCounts(db: Db): Promise<EnrichCounts> {
  const [r] = await db
    .select({
      queued: sql<number>`count(*) filter (where ${games.artStatus} is null or ${games.artStatus} = 'pending')`,
      found: sql<number>`count(*) filter (where ${games.artStatus} = 'found')`,
      notFound: sql<number>`count(*) filter (where ${games.artStatus} = 'not_found')`,
      skipped: sql<number>`count(*) filter (where ${games.artStatus} = 'skipped')`,
      error: sql<number>`count(*) filter (where ${games.artStatus} = 'error')`,
      missingBackloggd: sql<number>`count(*) filter (where ${games.backloggdUrl} is null)`,
      missingHltb: sql<number>`count(*) filter (where ${games.hltbUrl} is null)`,
    })
    .from(games)
    .where(isNull(games.deletedAt));
  return Object.fromEntries(Object.entries(r!).map(([k, v]) => [k, Number(v)])) as unknown as EnrichCounts;
}

/** Cached art files for a Steam app, by kind. */
async function cachedArt(artRoot: string, appId: number): Promise<Map<ArtKind, string>> {
  const out = new Map<ArtKind, string>();
  let files: string[] = [];
  try {
    files = await readdir(path.join(artRoot, String(appId)));
  } catch {
    return out;
  }
  for (const f of files) {
    const m = /^(hero|header|logo)\.(jpg|png|webp)$/.exec(f);
    if (m) out.set(m[1] as ArtKind, f);
  }
  return out;
}

/** Path and content type of a cached image, or null. Works with ENRICH=off too (serves what's cached). */
export async function artFile(dataDir: string, appId: number, kind: ArtKind): Promise<{ file: string; type: string } | null> {
  const root = path.join(dataDir, "art", "steam");
  const f = (await cachedArt(root, appId)).get(kind);
  if (!f) return null;
  return { file: path.join(root, String(appId), f), type: EXT_TYPES[f.split(".").pop()!]! };
}

async function writeAtomic(dir: string, kind: ArtKind, img: ArtImage): Promise<void> {
  await mkdir(dir, { recursive: true });
  // Drop a cached copy with another extension so there's only ever one file per kind.
  for (const ext of Object.keys(EXT_TYPES)) if (ext !== img.ext) await rm(path.join(dir, `${kind}.${ext}`), { force: true });
  const final = path.join(dir, `${kind}.${img.ext}`);
  const tmp = `${final}.${process.pid}.tmp`;
  await writeFile(tmp, img.bytes);
  await rename(tmp, final);
}
