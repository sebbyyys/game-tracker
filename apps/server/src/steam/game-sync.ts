/**
 * "Sync Steam" for one game: play time, achievements and details, each on its own, so one failing never stops the others.
 * Nothing here has rules of its own: it asks the services that already sync these. Art and links are never looked up
 * again here (a game without art is picked up by the usual background lookup).
 */
import { and, eq, isNull } from "drizzle-orm";
import { isFirstRun, runTime } from "@gt/core";
import type { AchievementSync, GameSyncResult } from "../achievements/steam-sync.ts";
import type { ActivitySource } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { completions, games, playthroughs } from "../db/schema.ts";
import { compatFor } from "../enrich/compat.ts";
import { DetailsBusyError, detailsFor } from "../enrich/details.ts";
import { SteamError } from "../import/steam.ts";
import { ConflictError, NotFoundError } from "../services/errors.ts";
import type { GamePlaytime, SteamSync } from "./sync.ts";

/** How long the answer waits for the details lookup; after that it finishes on its own. */
const DETAILS_WAIT_MS = 2500;

export interface GameDetailsPart {
  state: "filled" | "unchanged" | "working" | "off" | "failed";
  filled: string[];
  message: string | null;
}

export interface SteamGameSync {
  gameId: number;
  title: string;
  playtime: { state: GamePlaytime["state"]; addedMin: number; steamMin: number | null; message: string | null };
  achievements: GameSyncResult | null;
  achievementsMessage: string | null;
  details: GameDetailsPart;
  /** The active run afterwards (null when the game has none). `runMin` is the run's time as the app shows it. */
  playedMin: number | null;
  clockStartMin: number | null;
  runMin: number | null;
  startedOn: string | null;
  /** What this sync changed, newest first, so one Undo can take all of it back. */
  activityIds: number[];
}

export interface GameSyncDeps {
  db: Db;
  playtime: SteamSync;
  achievements: AchievementSync;
  detailsWaitMs?: number;
}

/**
 * Start filling the game's empty details. It runs beside the other parts; what comes back waits for it a moment at most.
 */
function startDetails(db: Db, gameId: number, source: ActivitySource): (waitMs: number) => Promise<GameDetailsPart & { activityId: number | null }> {
  const none = { filled: [], message: null, activityId: null };
  const filler = detailsFor(db);
  if (!filler?.enabled) return async () => ({ state: "off", ...none });
  const job = filler.fillOne(gameId, source).then(
    (r) => ({ state: r.filled.length ? ("filled" as const) : ("unchanged" as const), filled: r.filled, message: null, activityId: r.activityId }),
    (e) => ({ ...none, state: "failed" as const, message: e instanceof DetailsBusyError ? e.message : "Couldn't look up the game's details." }),
  );
  return (waitMs) => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<GameDetailsPart & { activityId: null }>((done) => {
      timer = setTimeout(() => done({ state: "working", ...none }), waitMs);
    });
    return Promise.race([job, late]).finally(() => clearTimeout(timer));
  };
}

async function syncAll(deps: GameSyncDeps, game: { id: number; title: string }, source: ActivitySource): Promise<SteamGameSync> {
  const { db } = deps;
  // Started first, so it is normally done, and in the activity log, before the game can be marked complete.
  const detailsWithin = startDetails(db, game.id, source);
  // Play time first: the achievement sync may suggest completing the game, with the hours played.
  const play = await deps.playtime.syncGame(game.id, source);
  let achievements: GameSyncResult | null = null;
  let achievementsMessage: string | null = null;
  let achievementsActivity: number | null = null;
  try {
    const r = await deps.achievements.syncGame(game.id, source);
    achievements = r.result;
    achievementsActivity = r.activityId;
  } catch (e) {
    // Only messages written to be read: anything else could carry an address with the API key in it.
    const known = e instanceof SteamError || e instanceof ConflictError || e instanceof NotFoundError;
    achievementsMessage = known ? e.message : "Couldn't sync achievements from Steam.";
  }
  const { activityId: detailsActivity, ...details } = await detailsWithin(deps.detailsWaitMs ?? DETAILS_WAIT_MS);
  // Linux ratings are cached facts, not part of the answer.
  const compat = compatFor(db);
  if (compat?.enabled) void compat.checkOne(game.id).catch(() => {});

  const [row] = await db.select({ steamMin: games.steamPlaytimeMin }).from(games).where(eq(games.id, game.id));
  const runs = await db.select().from(playthroughs).where(eq(playthroughs.gameId, game.id));
  const done = await db.select({ gameId: completions.gameId, playthroughId: completions.playthroughId }).from(completions).where(eq(completions.gameId, game.id));
  const pt = runs.find((r) => r.active) ?? null;
  return {
    gameId: game.id,
    title: game.title,
    playtime: { state: play.state, addedMin: play.addedMin, steamMin: row?.steamMin ?? null, message: play.message },
    achievements,
    achievementsMessage,
    details,
    playedMin: pt?.playedMin ?? null,
    clockStartMin: pt?.clockStartMin ?? null,
    runMin: pt ? runTime(pt, row?.steamMin, isFirstRun(pt, runs, done)).runMin : null,
    startedOn: pt?.startedOn ?? null,
    activityIds: [play.activityId, play.repairActivityId ?? null, achievementsActivity, detailsActivity].filter((x): x is number => x !== null).sort((a, b) => b - a),
  };
}

const inFlight = new WeakMap<Db, Map<number, Promise<SteamGameSync>>>();

/** Sync one game. A second ask while it is being synced gets the same answer. 404 unknown game, 409 no Steam app. */
export async function syncSteamGame(deps: GameSyncDeps, gameId: number, source: ActivitySource): Promise<SteamGameSync> {
  const [game] = await deps.db.select().from(games).where(and(eq(games.id, gameId), isNull(games.deletedAt)));
  if (!game) throw new NotFoundError("That game doesn't exist.");
  if (game.steamAppId == null) throw new ConflictError("This game isn't linked to a Steam app yet, so there's nothing to sync.");
  const running = inFlight.get(deps.db) ?? new Map<number, Promise<SteamGameSync>>();
  inFlight.set(deps.db, running);
  let job = running.get(gameId);
  if (!job) {
    job = syncAll(deps, game, source).finally(() => running.delete(gameId));
    running.set(gameId, job);
  }
  return job;
}
