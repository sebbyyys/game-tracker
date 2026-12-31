/**
 * Steam library + achievements import.
 *
 * Preview first (a background job, polled by the UI), then apply what you tick, as one undoable change:
 *  - owned games you don't track yet → backlog (owned, Steam app linked so art follows);
 *  - tracked games matched by title → their Steam app id is filled in;
 *  - for games you choose: achievements unlocked on Steam are added, or tracked ones are marked unlocked
 *    with Steam's date. The automatic achievement sync then reads each of these games' full list, locked ones included.
 *
 * Needs STEAM_API_KEY (https://steamcommunity.com/dev/apikey) and STEAM_ID in the server's .env, and the Steam
 * profile's "Game details" set to public. The key never leaves the server.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { PLAYED_BEFORE_MIN, todayIn, type Game } from "@gt/core";
import { record, restoreOp, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { toGame } from "../db/mappers.ts";
import { achievements, games } from "../db/schema.ts";
import { rankTitle } from "../enrich/match.ts";
import { HttpClient, RateLimitedError, type FetchLike } from "../enrich/sources.ts";
import { insertGame } from "../services/games.ts";
import { ConflictError, NotFoundError, ValidationError } from "../services/errors.ts";
import { getSettings } from "../services/settings.ts";
import { noteSteamTakeover, steamSyncOn } from "../time/counting.ts";

const API = "https://api.steampowered.com";

export interface SteamConfig {
  apiKey: string;
  /** SteamID64, a vanity name, or a profile link. */
  steamId: string;
  timeZone: string;
  /** False when the server won't sync play time on its own (ENRICH=off), so Steam doesn't take a game's time over. */
  autoSync?: boolean;
  fetch?: FetchLike;
  gaps?: Record<string, number>;
}

export interface OwnedGame {
  appId: number;
  name: string;
  playtimeMin: number;
  lastPlayedOn: string | null;
  /** The exact time (rtime_last_played). */
  lastPlayedAt?: Date | null;
}

export interface SteamAchievement {
  apiName: string;
  name: string;
  description: string | null;
  /** Null when Steam has no time for the unlock. */
  unlockedOn: string | null;
  rarityPct: number | null;
}

export interface SteamPreview {
  steamId: string;
  owned: number;
  /** Owned on Steam, not in the tracker. */
  add: (OwnedGame & { playedBefore: boolean })[];
  /** Owned on Steam and already in the tracker (for browsing; not importable). */
  tracked: (OwnedGame & { gameId: number })[];
  /** In the tracker without a Steam app; matched by title. */
  link: { gameId: number; title: string; appId: number; steamName: string }[];
  /** Tracked games (playing, completed, or with Steam play time) whose Steam achievements differ from the tracker's. */
  achievements: {
    gameId: number;
    title: string;
    appId: number;
    /** Tracked achievements Steam has unlocked (status or date changes). */
    updates: { achievementId: number; name: string; unlockedOn: string | null; rarityPct: number | null }[];
    /** Unlocked on Steam, not tracked. */
    unlocked: SteamAchievement[];
    /** Tracked achievement count for this game (helps decide whether to add the rest). */
    tracked: number;
  }[];
  /** Games whose achievements couldn't be read (no stats, or hidden). */
  skipped: { title: string; reason: string }[];
}

export interface SteamApply {
  previewId: string;
  /** App ids from preview.add to add to the backlog. */
  add: number[];
  /** Platform for added games (default: none). */
  platform?: string | null;
  /** Game ids from preview.link to link. */
  link: number[];
  /** Per game from preview.achievements: apply updates and/or add the unlocked ones. */
  achievements: { gameId: number; updates: boolean; addUnlocked: boolean }[];
}

// ---------------------------------------------------------------------------------------------------------------
// Steam Web API

/** One achievement of a game's full Steam list, with this player's state. */
export interface FullAchievement {
  apiName: string;
  name: string;
  description: string | null;
  unlocked: boolean;
  /** Null when locked, and when Steam has no time for the unlock. */
  unlockedOn: string | null;
  rarityPct: number | null;
  /** Steam CDN icon URLs (unlocked, locked), when the schema has them and they're on a Steam host. */
  iconUrl: string | null;
  iconGrayUrl: string | null;
  /** Steam keeps the description secret until the achievement is unlocked (the schema's `hidden` flag). */
  hidden: boolean;
}

/** Hosts Steam serves achievement icons from. Anything else is ignored (and never fetched). */
export function isSteamCdnUrl(u: string | null | undefined): u is string {
  if (!u) return false;
  try {
    const url = new URL(u);
    if (url.protocol !== "https:") return false;
    const h = url.hostname.toLowerCase();
    return h === "steamcdn-a.akamaihd.net" || h === "steamstatic.com" || h.endsWith(".steamstatic.com");
  } catch {
    return false;
  }
}

/** Finds a game's row for a Steam achievement: by Steam's api name, else by name among the rows without one (each once). */
export function rowMatcher<R extends { name: string; steamApiName: string | null }>(rows: R[]) {
  const norm = (s: string) => s.trim().toLowerCase();
  const byApi = new Map(rows.filter((r) => r.steamApiName).map((r) => [r.steamApiName!, r]));
  const byName = new Map<string, R>();
  for (const r of rows) if (!r.steamApiName && !byName.has(norm(r.name))) byName.set(norm(r.name), r);
  return (s: { apiName: string; name: string }): R | undefined => {
    const known = byApi.get(s.apiName);
    if (known) return known;
    const named = byName.get(norm(s.name));
    byName.delete(norm(s.name));
    return named;
  };
}

export class SteamApi {
  private http: HttpClient;
  private key: string;
  constructor(cfg: SteamConfig) {
    this.http = new HttpClient(cfg.fetch, cfg.gaps ?? { "api.steampowered.com": 250 });
    this.key = cfg.apiKey;
  }

  private async get<T>(path: string, params: Record<string, string>): Promise<T> {
    const q = new URLSearchParams({ ...params, key: this.key, format: "json" });
    let res: Response;
    try {
      res = await this.http.get(`${API}${path}?${q}`, "application/json");
    } catch (e) {
      if (e instanceof RateLimitedError) throw new SteamUnavailableError("Steam is busy right now. Try again later.");
      throw e;
    }
    if (res.status === 429 || res.status >= 500) throw new SteamUnavailableError(`Steam answered ${res.status}. Try again later.`);
    if (res.status === 401 || res.status === 403) {
      // About one game, this may only mean Steam won't share that game. It is the key when check() is refused too.
      if (!params.appid) throw new SteamError("Steam rejected the API key. Check STEAM_API_KEY in the server's .env.");
      await this.check();
      throw new SteamRequestError(`Steam wouldn't share this game's achievements (it answered ${res.status}). It may not be released or owned, or its stats are private.`);
    }
    if (res.status === 400 && path.includes("GetPlayerAchievements")) return (await res.json().catch(() => ({}))) as T; // "no stats" comes back as 400
    if (!res.ok) throw new SteamRequestError(`Steam answered ${res.status}. Try again later.`);
    return (await res.json()) as T;
  }

  /** A call about no game in particular: it fails only when Steam or the key is the trouble. */
  async check(): Promise<void> {
    await this.get("/ISteamUser/ResolveVanityURL/v1/", { vanityurl: "steam" });
  }

  async resolveSteamId(input: string): Promise<string> {
    const s = input.trim();
    const url = /steamcommunity\.com\/(profiles|id)\/([^/?#]+)/i.exec(s);
    if (url?.[1]?.toLowerCase() === "profiles" && /^\d{17}$/.test(url[2]!)) return url[2]!;
    if (/^\d{17}$/.test(s)) return s;
    const vanity = url ? url[2]! : s;
    const r = await this.get<{ response?: { success?: number; steamid?: string } }>("/ISteamUser/ResolveVanityURL/v1/", { vanityurl: vanity });
    if (r.response?.success !== 1 || !r.response.steamid) throw new SteamError(`No Steam profile called "${vanity}". Set STEAM_ID to your 17-digit SteamID64 or profile link.`);
    return r.response.steamid;
  }

  async ownedGames(steamId: string, tz: string): Promise<OwnedGame[]> {
    const r = await this.get<{ response?: { game_count?: number; games?: { appid: number; name?: string; playtime_forever?: number; rtime_last_played?: number }[] } }>(
      "/IPlayerService/GetOwnedGames/v1/",
      { steamid: steamId, include_appinfo: "1", include_played_free_games: "1" },
    );
    if (!r.response?.games) {
      throw new SteamError("Steam returned no games. Set your Steam profile's Game details to Public (Edit profile → Privacy settings), then try again.");
    }
    return r.response.games
      .filter((g) => typeof g.appid === "number" && g.name)
      .map((g) => ({
        appId: g.appid,
        name: g.name!,
        playtimeMin: g.playtime_forever ?? 0,
        lastPlayedOn: g.rtime_last_played ? todayIn(tz, new Date(g.rtime_last_played * 1000)) : null,
        lastPlayedAt: g.rtime_last_played ? new Date(g.rtime_last_played * 1000) : null,
      }));
  }

  /**
   * The game's full achievement list (locked ones too) with this player's unlock dates and global rarity.
   * Null when the game has no achievements or the player's stats are hidden.
   */
  async fullList(steamId: string, appId: number, tz: string): Promise<FullAchievement[] | null> {
    const schema = await this.get<{ game?: { availableGameStats?: { achievements?: { name: string; displayName?: string; description?: string; icon?: string; icongray?: string; hidden?: number | boolean }[] } } }>(
      "/ISteamUserStats/GetSchemaForGame/v2/",
      { appid: String(appId), l: "english" },
    );
    const defs = schema.game?.availableGameStats?.achievements;
    if (!defs || defs.length === 0) return null;
    const mine = await this.get<{ playerstats?: { success?: boolean; error?: string; achievements?: { apiname: string; achieved: number; unlocktime: number; name?: string; description?: string }[] } }>(
      "/ISteamUserStats/GetPlayerAchievements/v1/",
      { steamid: steamId, appid: String(appId), l: "english" },
    );
    // A game never launched has no stats yet ("Requested app has no stats"): everything is locked, and the full list still counts.
    // Only a private profile hides the player's state, and then there is nothing trustworthy to store.
    const err = mine.playerstats?.error ?? "";
    if (/not public|private/i.test(err) || (!mine.playerstats?.success && !/no stats/i.test(err))) return null;
    const state = new Map((mine.playerstats?.achievements ?? []).map((a) => [a.apiname, a]));
    const pct = await this.get<{ achievementpercentages?: { achievements?: { name: string; percent: number | string }[] } }>(
      "/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/",
      { gameid: String(appId) },
    ).catch((e) => {
      if (e instanceof SteamUnavailableError) throw e;
      return {} as { achievementpercentages?: undefined };
    });
    const rarity = new Map((pct.achievementpercentages?.achievements ?? []).map((p) => [p.name, Math.round(Number(p.percent) * 10) / 10]));
    return defs.map((d) => {
      const st = state.get(d.name);
      const r = rarity.get(d.name);
      return {
        apiName: d.name,
        name: (d.displayName ?? d.name).trim(),
        // The schema leaves the description out for hidden achievements; the player's own list (also English) often has it.
        description: d.description?.trim() || st?.description?.trim() || null,
        hidden: d.hidden === 1 || d.hidden === true,
        unlocked: st?.achieved === 1,
        unlockedOn: st?.achieved === 1 && st.unlocktime > 0 ? todayIn(tz, new Date(st.unlocktime * 1000)) : null,
        rarityPct: r !== undefined && Number.isFinite(r) ? Math.min(100, Math.max(0, r)) : null,
        iconUrl: isSteamCdnUrl(d.icon) ? d.icon : null,
        iconGrayUrl: isSteamCdnUrl(d.icongray) ? d.icongray : null,
      };
    });
  }

  /** Unlocked achievements with names and global rarity; null when the game has no stats or they're hidden. */
  async unlocked(steamId: string, appId: number, tz: string): Promise<SteamAchievement[] | null> {
    const r = await this.get<{ playerstats?: { success?: boolean; achievements?: { apiname: string; achieved: number; unlocktime: number; name?: string; description?: string }[] } }>(
      "/ISteamUserStats/GetPlayerAchievements/v1/",
      { steamid: steamId, appid: String(appId), l: "english" },
    );
    if (!r.playerstats?.success || !r.playerstats.achievements) return null;
    const got = r.playerstats.achievements.filter((a) => a.achieved === 1);
    if (got.length === 0) return [];
    const pct = await this.get<{ achievementpercentages?: { achievements?: { name: string; percent: number | string }[] } }>(
      "/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/",
      { gameid: String(appId) },
    ).catch(() => ({}) as { achievementpercentages?: undefined });
    const rarity = new Map((pct.achievementpercentages?.achievements ?? []).map((p) => [p.name, Math.round(Number(p.percent) * 10) / 10]));
    return got.map((a) => ({
      apiName: a.apiname,
      name: (a.name ?? a.apiname).trim(),
      description: a.description?.trim() || null,
      unlockedOn: a.unlocktime > 0 ? todayIn(tz, new Date(a.unlocktime * 1000)) : null,
      rarityPct: Number.isFinite(rarity.get(a.apiname)) ? rarity.get(a.apiname)! : null,
    }));
  }
}

export class SteamError extends Error {}
/** Steam is rate limiting or failing (429, 5xx): stop what you're doing and try again later. */
export class SteamUnavailableError extends SteamError {}
/** Steam refused this one request (not busy, not the key): the next game may well be fine. */
export class SteamRequestError extends SteamError {}

// ---------------------------------------------------------------------------------------------------------------
// Preview jobs (in memory: single user, short-lived)

interface Job {
  id: string;
  state: "running" | "done" | "failed";
  progress: { done: number; total: number; step: string };
  result: SteamPreview | null;
  error: string | null;
  startedAt: number;
}

const JOB_TTL_MS = 30 * 60_000;

export class SteamImporter {
  private jobs = new Map<string, Job>();
  private cfg: SteamConfig;
  private db: Db;

  constructor(db: Db, cfg: SteamConfig) {
    this.db = db;
    this.cfg = cfg;
  }

  /** Start a preview; returns its id at once. One preview runs at a time. */
  startPreview(): Job {
    this.expire();
    const running = [...this.jobs.values()].find((j) => j.state === "running");
    if (running) return running;
    const job: Job = { id: crypto.randomUUID(), state: "running", progress: { done: 0, total: 0, step: "Reading your Steam library" }, result: null, error: null, startedAt: Date.now() };
    this.jobs.set(job.id, job);
    void this.runPreview(job);
    return job;
  }

  getJob(id: string): Job {
    this.expire();
    const j = this.jobs.get(id);
    if (!j) throw new NotFoundError("That preview has expired. Start a new one.");
    return j;
  }

  private expire() {
    for (const [id, j] of this.jobs) if (Date.now() - j.startedAt > JOB_TTL_MS) this.jobs.delete(id);
  }

  /** Runs to completion and returns the job (tests). */
  async previewNow(): Promise<Job> {
    const job = this.startPreview();
    while (job.state === "running") await new Promise((r) => setTimeout(r, 5));
    return job;
  }

  private async runPreview(job: Job): Promise<void> {
    try {
      const api = new SteamApi(this.cfg);
      const tz = this.cfg.timeZone;
      const steamId = await api.resolveSteamId(this.cfg.steamId);
      const owned = await api.ownedGames(steamId, tz);
      const rows = await this.db.select().from(games).where(isNull(games.deletedAt));
      const tracked = rows.map(toGame);

      const byApp = new Map(tracked.filter((g) => g.steamAppId != null).map((g) => [g.steamAppId!, g]));
      const matchOf = (o: OwnedGame): Game | undefined =>
        byApp.get(o.appId) ?? tracked.find((g) => g.steamAppId == null && rankTitle(g.title, o.name) === "exact") ?? tracked.find((g) => g.steamAppId == null && rankTitle(g.title, o.name) === "edition");

      const preview: SteamPreview = { steamId, owned: owned.length, add: [], tracked: [], link: [], achievements: [], skipped: [] };
      const forAchievements: { game: Game; appId: number }[] = [];
      const linked = new Set<number>();
      for (const o of owned.sort((a, b) => a.name.localeCompare(b.name))) {
        const g = matchOf(o);
        if (!g) {
          preview.add.push({ ...o, playedBefore: o.playtimeMin >= PLAYED_BEFORE_MIN });
          continue;
        }
        preview.tracked.push({ ...o, gameId: g.id });
        if (g.steamAppId == null && !linked.has(g.id)) {
          preview.link.push({ gameId: g.id, title: g.title, appId: o.appId, steamName: o.name });
          linked.add(g.id);
        }
        if (g.status !== "backlog" || o.playtimeMin > 0) forAchievements.push({ game: g, appId: o.appId });
      }

      job.progress = { done: 0, total: forAchievements.length, step: "Reading achievements" };
      const trackedAch = await this.db.select().from(achievements);
      for (const { game, appId } of forAchievements) {
        const got = await api.unlocked(steamId, appId, tz).catch((e) => {
          // One game Steam won't answer about doesn't fail the preview.
          if (e instanceof SteamRequestError) return e;
          throw e;
        });
        job.progress.done++;
        if (got instanceof SteamRequestError) {
          preview.skipped.push({ title: game.title, reason: "Steam wouldn't share them for this game" });
          continue;
        }
        if (got === null) {
          preview.skipped.push({ title: game.title, reason: "No achievements on Steam, or they're hidden" });
          continue;
        }
        const mine = trackedAch.filter((a) => a.gameId === game.id);
        const byName = new Map(mine.map((a) => [a.name.trim().toLowerCase(), a]));
        const updates: SteamPreview["achievements"][number]["updates"] = [];
        const unlocked: SteamAchievement[] = [];
        for (const s of got) {
          const t = byName.get(s.name.toLowerCase());
          if (!t) unlocked.push(s);
          else if (t.status !== "Unlocked" || (s.unlockedOn && t.unlockedOn !== s.unlockedOn) || (t.rarityPct == null && s.rarityPct != null)) {
            updates.push({ achievementId: t.id, name: t.name, unlockedOn: s.unlockedOn, rarityPct: t.rarityPct ?? s.rarityPct });
          }
        }
        if (updates.length || unlocked.length) preview.achievements.push({ gameId: game.id, title: game.title, appId, updates, unlocked, tracked: mine.length });
      }
      job.result = preview;
      job.state = "done";
    } catch (e) {
      job.error = e instanceof SteamError ? e.message : `Steam import failed: ${(e as Error).message}`;
      job.state = "failed";
    }
  }

  // --- apply -------------------------------------------------------------------------------------------------

  async apply(sel: SteamApply, today: string, source: ActivitySource): Promise<Mutation<{ added: number; linked: number; achievementsAdded: number; achievementsUpdated: number }>> {
    const job = this.getJob(sel.previewId);
    if (job.state !== "done" || !job.result) throw new ConflictError("That preview hasn't finished.");
    const p = job.result;
    const addSet = new Set(sel.add);
    const toAdd = p.add.filter((g) => addSet.has(g.appId));
    if (toAdd.length !== addSet.size) throw new ValidationError("Some games to add aren't in the preview.");
    const linkSet = new Set(sel.link);
    const toLink = p.link.filter((l) => linkSet.has(l.gameId));
    const achSel = new Map(sel.achievements.map((a) => [a.gameId, a]));
    const toAch = p.achievements.filter((a) => {
      const sel = achSel.get(a.gameId);
      return !!sel && ((sel.updates && a.updates.length > 0) || (sel.addUnlocked && a.unlocked.length > 0));
    });
    if (toAdd.length + toLink.length + toAch.length === 0) throw new ValidationError("Tick at least one thing to import.");

    const result = await this.db.transaction(async (tx) => {
      const undo: UndoOp[] = [];
      // Steam's play time and last-played date are stored on every game this import adds, links or finds already tracked.
      const readAt = new Date();
      const playOf = (o: { playtimeMin: number; lastPlayedOn: string | null }) => ({ steamPlaytimeMin: o.playtimeMin, steamLastPlayedOn: o.lastPlayedOn, steamPlaytimeSyncedAt: readAt });
      const trackedBy = new Map(p.tracked.map((t) => [t.gameId, t]));
      const handled = new Set<number>();
      let added = 0;
      let achievementsAdded = 0;
      let achievementsUpdated = 0;
      for (const o of toAdd) {
        const created = await insertGame(tx, {
          title: o.name,
          owned: true,
          playedBefore: o.playedBefore,
          platform: sel.platform, // left out: your default platform, if any
          addedOn: today,
          status: "backlog",
          origin: "backlog",
        });
        await tx.update(games).set({ steamAppId: o.appId, ...playOf(o) }).where(eq(games.id, created.row.id));
        undo.push(...created.undo);
        added++;
      }
      // Games with no Steam time until now: under "Automatic" their time now comes from Steam, which the log says.
      const played = p.tracked.filter((t) => t.playtimeMin > 0).map((t) => t.gameId);
      const had = played.length ? await tx.select({ id: games.id, min: games.steamPlaytimeMin }).from(games).where(and(inArray(games.id, played), isNull(games.deletedAt))) : [];
      const firstTime = had.filter((g) => (g.min ?? 0) <= 0).map((g) => g.id);
      if (toLink.length) {
        const rows = await tx.select().from(games).where(and(inArray(games.id, toLink.map((l) => l.gameId)), isNull(games.deletedAt))).for("update");
        for (const l of toLink) {
          const row = rows.find((r) => r.id === l.gameId);
          if (!row || row.steamAppId != null) continue;
          // A game with no art yet gets looked up again with the linked app.
          const t = trackedBy.get(l.gameId);
          const changes = { steamAppId: l.appId, ...(row.artStatus === "found" ? {} : { artStatus: null }), ...(t ? playOf(t) : {}) };
          undo.push(restoreOp("games", row, changes));
          await tx.update(games).set(changes).where(eq(games.id, row.id));
          handled.add(row.id);
        }
      }
      // Already-tracked games: refresh the play time (a cache of what Steam says, so no undo step of its own).
      for (const t of p.tracked) {
        if (handled.has(t.gameId)) continue;
        await tx.update(games).set(playOf(t)).where(and(eq(games.id, t.gameId), isNull(games.deletedAt)));
      }
      await noteSteamTakeover(tx, firstTime, { steamOn: steamSyncOn(await getSettings(tx), this.cfg.autoSync), actor: source });
      for (const a of toAch) {
        const s = achSel.get(a.gameId)!;
        if (s.updates) {
          for (const u of a.updates) {
            const [row] = await tx.select().from(achievements).where(eq(achievements.id, u.achievementId));
            if (!row) continue;
            const changes = { status: "Unlocked", unlockedOn: u.unlockedOn ?? row.unlockedOn, rarityPct: u.rarityPct };
            undo.push(restoreOp("achievements", row, changes));
            await tx.update(achievements).set(changes).where(eq(achievements.id, row.id));
            achievementsUpdated++;
          }
        }
        // Steam's unlocked list alone is partial: have the full list (locked ones too) read next, adopting these rows by name.
        await tx.update(games).set({ achievementsSyncedAt: null }).where(eq(games.id, a.gameId));
        if (s.addUnlocked) {
          // The automatic read may have added some of these since the preview: those are unlocked where they are.
          const rowFor = rowMatcher(await tx.select().from(achievements).where(eq(achievements.gameId, a.gameId)));
          for (const n of a.unlocked) {
            const had = rowFor(n);
            if (had) {
              if (had.status !== "Unlocked") {
                const changes = { status: "Unlocked", unlockedOn: n.unlockedOn ?? had.unlockedOn };
                undo.push(restoreOp("achievements", had, changes));
                await tx.update(achievements).set(changes).where(eq(achievements.id, had.id));
                achievementsUpdated++;
              }
              continue;
            }
            const [row] = await tx
              .insert(achievements)
              .values({ gameId: a.gameId, name: n.name, description: n.description, type: "Base", status: "Unlocked", unlockedOn: n.unlockedOn, rarityPct: n.rarityPct })
              .returning({ id: achievements.id });
            undo.push({ op: "delete", table: "achievements", id: row!.id });
            achievementsAdded++;
          }
        }
      }
      const parts = [
        added && `added ${added} ${added === 1 ? "game" : "games"}`,
        toLink.length && `linked ${toLink.length}`,
        achievementsAdded + achievementsUpdated && `${achievementsAdded + achievementsUpdated} achievements`,
      ].filter(Boolean);
      const activityId = await record(tx, { action: "steam.import", summary: `Steam import: ${parts.join(", ") || "nothing new"}`, undo, source });
      return { result: { added, linked: toLink.length, achievementsAdded, achievementsUpdated }, activityId };
    });
    this.jobs.delete(sel.previewId); // a preview is applied once
    return result;
  }
}
