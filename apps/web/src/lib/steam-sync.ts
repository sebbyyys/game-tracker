/**
 * "Sync Steam": one game now (play time, achievements, details), or everything. One request at a time each, shared by
 * every button, menu and window that asks, so two places never sync the same thing twice.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { formatDuration, pluralize } from "@gt/core";
import { api } from "./api.ts";
import { invalidateData } from "./optimistic.ts";
import { queryOptions } from "./queries.ts";
import { playCue, rememberSync } from "./sound/cue.ts";
import { runSteamSync, type SteamSyncStatus } from "./suggestions.ts";
import { toast } from "./undo.ts";

export interface GameSteamSync {
  gameId: number;
  title: string;
  playtime: {
    state: "added" | "started" | "suggested" | "finished" | "unchanged" | "off" | "other-source" | "not-in-library" | "failed";
    addedMin: number;
    /** Steam's total for the game. */
    steamMin: number | null;
    message: string | null;
  };
  achievements: { added: number; unlocked: number; unlockedRare?: number; total: number; unlockedTotal: number } | null;
  achievementsMessage: string | null;
  details: { state: "filled" | "unchanged" | "working" | "off" | "failed"; filled: string[]; message: string | null };
  playedMin: number | null;
  clockStartMin: number | null;
  runMin: number | null;
  startedOn: string | null;
  activityIds: number[];
}

export interface AllAchievements {
  at: string;
  games: number;
  added: number;
  unlocked: number;
  unlockedRare?: number;
  stoppedBecause: string | null;
  /** Games never read before, which the server now reads in the background. */
  queued?: number;
}

export const readingText = (queued: number, where = "here") => `Reading ${pluralize(queued, "more game")}. ${queued === 1 ? "Its full list shows" : "Their full lists show"} up ${where} in a few minutes.`;

/** The line "Sync all" on the Achievements page ends with. */
export function describeAchievementRun(r: AllAchievements): SyncMessage {
  const parts = [r.added && `${r.added} added`, r.unlocked && `${r.unlocked} unlocked`].filter(Boolean).join(", ");
  const synced = r.games ? `Synced ${pluralize(r.games, "game")}${parts ? `: ${parts}` : ""}.` : null;
  const reading = r.queued ? readingText(r.queued) : null;
  const message = [synced, reading, r.stoppedBecause].filter(Boolean).join(" ") || "Everything is up to date.";
  return r.stoppedBecause && !synced && !reading ? { message, tone: "error" } : { message };
}

/** Whether the server can sync from Steam: keys set and lookups on. The demo has neither, so it offers nothing. */
export function useSteamReady(): { ready: boolean; loading: boolean } {
  const q = useQuery(queryOptions.syncStatus());
  return { ready: !!q.data?.configured && !!q.data.enabled, loading: q.isLoading };
}

const running = new Map<number, Promise<GameSteamSync>>();
let runningAll: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Ask the server to sync one game, or join the ask that is already on its way. */
export function requestGameSync(gameId: number): Promise<GameSteamSync> {
  let job = running.get(gameId);
  if (!job) {
    job = api<GameSteamSync>(`/api/games/${gameId}/steam-sync`, { method: "POST" }).finally(() => {
      running.delete(gameId);
      emit();
    });
    running.set(gameId, job);
    emit();
  }
  return job;
}

export const useGameSyncing = (gameId: number) => useSyncExternalStore(subscribe, () => running.has(gameId));
export const useSyncingAll = () => useSyncExternalStore(subscribe, () => runningAll !== null);

const count = (n: number, what: string) => `${n} ${n === 1 ? what : `${what}s`}`;

/** "Couldn't get play time and achievements for Hades. Steam answered 500." Parts that met the same wall share a sentence. */
function failures(parts: [what: string, why: string | null | undefined][], of: string): string[] {
  const byWhy = new Map<string, string[]>();
  for (const [what, why] of parts) if (why) byWhy.set(why, [...(byWhy.get(why) ?? []), what]);
  return [...byWhy].map(([why, what]) => `Couldn't get ${what.join(" and ")}${of}.${why.startsWith("Couldn't") ? "" : ` ${why}`}`);
}

export interface SyncMessage {
  message: string;
  tone?: "error";
}

/** The one line a game's sync ends with. */
export function describeGameSync(r: GameSteamSync): SyncMessage {
  const p = r.playtime;
  const a = r.achievements;
  const done: string[] = [];
  if (p.addedMin > 0) done.push(`${p.state === "started" ? "started playing, " : ""}${formatDuration(p.addedMin)} added`);
  else if (p.state === "suggested") done.push("new play time to look at on the Dashboard");
  if (a?.added) done.push(`${count(a.added, "achievement")} added`);
  if (a?.unlocked) done.push(a.added ? `${a.unlocked} unlocked` : `${count(a.unlocked, "achievement")} unlocked`);
  if (r.details.filled.length) done.push("details filled in");

  const parts: [string, string | null][] = [
    ["play time", p.state === "failed" ? p.message : null],
    ["achievements", r.achievementsMessage],
    ["details", r.details.state === "failed" ? r.details.message : null],
  ];
  // Why new play time wasn't added, when that is a choice of yours rather than a fault.
  const note = p.state === "off" ? "Play time from Steam is off in Settings." : p.state === "other-source" ? "Its play time comes from another launcher." : p.state === "not-in-library" && !done.length ? "It isn't in your Steam library, so there's no play time to read." : null;

  if (done.length) return { message: [`Synced ${r.title}: ${done.join(", ")}.`, ...failures(parts, ""), note].filter(Boolean).join(" ") };
  const failed = failures(parts, ` for ${r.title}`);
  if (failed.length) return { message: failed.join(" "), tone: "error" };
  return { message: [`${r.title} is already up to date.`, note].filter(Boolean).join(" ") };
}

/** The one line "sync everything" ends with. A request that failed outright is passed as its message. */
export function describeAllSync(play: SteamSyncStatus | string, ach: AllAchievements | string): SyncMessage {
  const done: string[] = [];
  if (typeof play !== "string") {
    if (play.playtime.addedMin) done.push(`${formatDuration(play.playtime.addedMin)} of play time added`);
  }
  if (typeof ach !== "string") {
    if (ach.added) done.push(`${count(ach.added, "achievement")} added`);
    if (ach.unlocked) done.push(ach.added ? `${ach.unlocked} unlocked` : `${count(ach.unlocked, "achievement")} unlocked`);
  }
  if (typeof play !== "string" && play.wishlist.added) done.push(`${count(play.wishlist.added, "game")} added to your wishlist`);
  const failed = failures(
    [
      ["play time", typeof play === "string" ? play : play.playtime.lastError],
      ["your wishlist", typeof play === "string" ? null : play.wishlist.lastError],
      ["achievements", typeof ach === "string" ? ach : ach.stoppedBecause],
    ],
    "",
  );
  const reading = typeof ach !== "string" && ach.queued ? readingText(ach.queued, "on Achievements") : null;
  if (done.length) return { message: [`Synced with Steam: ${done.join(", ")}.`, ...failed, reading].filter(Boolean).join(" ") };
  if (failed.length) return { message: [...failed, reading].filter(Boolean).join(" "), tone: "error" };
  return { message: reading ?? "Everything is up to date with Steam." };
}

/** The finish window's line once the sync has answered. `hours`: the run's time the window would fill, when there is a run. */
export function describeFinishSync(r: GameSteamSync, hours: number | null): { message: string; bad: boolean } {
  const playFailed = r.playtime.state === "failed";
  const played = hours ?? r.playtime.steamMin;
  const a = r.achievements;
  const facts = [!playFailed && played ? `${formatDuration(played)} played` : null, a && a.total > 0 ? `${a.unlockedTotal} of ${pluralize(a.total, "achievement")}` : null].filter(Boolean).join(", ");
  const note = r.playtime.state === "off" ? "Play time from Steam is off in Settings." : r.playtime.state === "other-source" ? "Its play time comes from another launcher." : null;
  const failed = failures(
    [
      ["your play time", playFailed ? r.playtime.message : null],
      ["your achievements", r.achievementsMessage],
    ],
    " from Steam",
  );
  if (failed.length) return { message: [...failed, facts ? `Up to date: ${facts}.` : null].filter(Boolean).join(" "), bad: true };
  return { message: [facts ? `Up to date with Steam: ${facts}.` : "Up to date with Steam.", note].filter(Boolean).join(" "), bad: false };
}

/**
 * The finish window's hours from a fresh sync, by the rule the window prefills with: the run's time as the app shows it
 * when the window was given one (`given`), else what was logged less the clock at the start. Null when there is no run.
 */
export function finishMinutes(r: Pick<GameSteamSync, "playedMin" | "clockStartMin" | "runMin">, given: boolean): number | null {
  if (r.playedMin === null) return null;
  return given ? r.runMin : Math.max(0, r.playedMin - (r.clockStartMin ?? 0));
}

/**
 * What the sync means for the "Hours played" field: `fill` goes straight in (the field is as the window left it), `offer`
 * is put beside it for you to take (you typed your own, or there is no run to fill from and Steam has a total).
 */
export function finishHours(o: { touched: boolean; current: number | null | undefined; fresh: number | null; steamMin: number | null }): { fill: number | null; offer: number | null } {
  if (o.fresh === null) return { fill: null, offer: o.steamMin && o.steamMin !== o.current ? o.steamMin : null };
  if (o.fresh === o.current) return { fill: null, offer: null };
  return o.touched ? { fill: null, offer: o.fresh } : { fill: o.fresh, offer: null };
}

const announced = new Set<number>();

/** Sync one game, refresh what is on screen and say what happened, with one Undo for all of it. */
export function useSteamSyncGame() {
  const qc = useQueryClient();
  return useCallback(
    async (gameId: number) => {
      // A second press while it runs: the first one's message covers both.
      if (announced.has(gameId)) return;
      announced.add(gameId);
      try {
        const r = await requestGameSync(gameId);
        await invalidateData(qc);
        const { message, tone } = describeGameSync(r);
        const [activityId, ...thenUndo] = r.activityIds;
        toast(message, { activityId, thenUndo, tone });
        if (r.achievements) playCue({ synced: r.achievements });
      } catch (e) {
        toast((e as Error).message, { tone: "error" });
      } finally {
        announced.delete(gameId);
      }
    },
    [qc],
  );
}

/** Play time, wishlist and every tracked game's achievements, together, with one message at the end. */
export function useSteamSyncAll() {
  const qc = useQueryClient();
  return useCallback(async () => {
    if (runningAll) return;
    runningAll = (async () => {
      const why = (e: unknown) => (e as Error).message;
      const [play, ach] = await Promise.all([runSteamSync().catch(why), api<AllAchievements>("/api/achievements/sync", { method: "POST" }).catch(why)]);
      // This run is the user's own: the automatic watcher mustn't make its sound a second time.
      if (typeof ach !== "string" && (ach.games || !ach.stoppedBecause)) rememberSync(ach.at);
      await invalidateData(qc);
      const { message, tone } = describeAllSync(play, ach);
      toast(message, { tone });
      if (typeof ach !== "string") playCue({ synced: ach });
    })().finally(() => {
      runningAll = null;
      emit();
    });
    emit();
    await runningAll;
  }, [qc]);
}
