import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { keys } from "./queries.ts";
import type { BacklogView, Dashboard, Game, GameDetail, PlayingRow, PlayingView } from "./types.ts";

/**
 * Narrow invalidation and optimistic updates for the common edits.
 *
 * Invalidation: everything under ["data"] is stale after a write unless the write says it can't have touched a part.
 * A part is the key path after "data" ("views/backlog", "stats", "game", "games", "counts", "gameIndex", ...).
 * Skipping is the opt-out, so a mutation that doesn't say anything still refreshes everything.
 */
export type Skip = readonly string[];

/** Parts no write to a single game's details or play data can touch. */
const NEVER = ["settings", "lookup", "enrich", "backups"] as const;
export const SKIP = {
  /** A session added to a playthrough: only the playing view, stats, sessions, the game's detail, activity, pick and wrapped move. */
  session: [...NEVER, "views/backlog", "views/completed", "games", "gameIndex", "counts", "tags", "achievements", "people", "currencies"],
  /** Edit of a playthrough (area, target, times). */
  playthrough: [...NEVER, "views/backlog", "views/completed", "games", "gameIndex", "counts", "tags", "achievements", "sessions", "currencies"],
  /** Edit of a completion (score, notes, played). */
  completion: [...NEVER, "views/backlog", "views/playing", "games", "gameIndex", "counts", "tags", "achievements", "sessions"],
  /** Edit of a game's own fields (priority, owned, platform, notes, tags). Status is unchanged, so counts stay. */
  game: [...NEVER, "counts"],
  /** Start, complete, back to backlog, create, delete, bulk edit: statuses and counts move, but not these. */
  lifecycle: [...NEVER, "tags"],
} as const satisfies Record<string, Skip>;

const part = (key: QueryKey, p: string) => {
  const n = p.split("/").length;
  return key.slice(1, 1 + n).join("/") === p;
};

/** Mark stale (and refetch the active ones) everything under ["data"] except the skipped parts. */
export function invalidateData(qc: QueryClient, skip: Skip = []): Promise<void> {
  return qc.invalidateQueries({ queryKey: ["data"], predicate: (q) => !skip.some((p) => part(q.queryKey, p)) });
}

/** Applies a cache patch and returns the function that puts the previous data back. */
export type Optimistic = (qc: QueryClient) => Promise<() => void>;

async function patching(qc: QueryClient, roots: readonly QueryKey[], apply: () => void): Promise<() => void> {
  // Cancel in-flight refetches first, or one landing after the patch would put old data back.
  await Promise.all(roots.map((queryKey) => qc.cancelQueries({ queryKey })));
  const snapshots = roots.flatMap((queryKey) => qc.getQueriesData({ queryKey }));
  apply();
  return () => snapshots.forEach(([k, data]) => qc.setQueryData(k, data));
}

function bump(row: PlayingRow, minutes: number, today: string): PlayingRow {
  const playedMin = row.playedMin + minutes;
  const target = row.targetMin;
  return {
    ...row,
    playedMin,
    progress: target == null || target <= 0 ? null : Math.min(1, playedMin / target),
    hoursLeftMin: target == null ? null : Math.max(0, target - playedMin),
    lastPlayedOn: today,
    daysSincePlayed: 0,
    stale: false,
  };
}

/** "+30m" on a now-playing game: the playing view, the dashboard's now-playing list and hours, and the open game. */
export const optimisticAddSession =
  (playthroughId: number, minutes: number): Optimistic =>
  (qc) =>
    patching(qc, [keys.playing, ["data", "stats"], ["data", "game"]], () => {
      qc.setQueryData<PlayingView>(keys.playing, (old) =>
        old && {
          ...old,
          rows: old.rows.map((r) =>
            r.playthrough.id !== playthroughId
              ? r
              : { ...r, playthrough: { ...r.playthrough, playedMin: r.playthrough.playedMin + minutes, lastPlayedOn: old.today }, row: bump(r.row, minutes, old.today) },
          ),
        },
      );
      qc.setQueriesData<Dashboard>({ queryKey: ["data", "stats"] }, (old) => {
        // Other cached "stats" responses (charts) have no nowPlaying list.
        if (!old || !Array.isArray(old.nowPlaying) || !old.nowPlaying.some((r) => r.playthroughId === playthroughId)) return old;
        const nowPlaying = old.nowPlaying.map((r) => (r.playthroughId === playthroughId ? bump(r, minutes, old.today) : r));
        const left = nowPlaying.reduce((a, r) => a + (r.onHold ? 0 : (r.hoursLeftMin ?? 0)), 0);
        return {
          ...old,
          nowPlaying,
          tiles: {
            ...old.tiles,
            hoursLogged: { ...old.tiles.hoursLogged, value: old.tiles.hoursLogged.value + minutes },
            nowPlaying: { ...old.tiles.nowPlaying, hoursLeftMin: left },
          },
        };
      });
      qc.setQueriesData<GameDetail>({ queryKey: ["data", "game"] }, (old) =>
        old && old.playthroughs.some((p) => p.id === playthroughId)
          ? { ...old, playthroughs: old.playthroughs.map((p) => (p.id === playthroughId ? { ...p, playedMin: p.playedMin + minutes } : p)) }
          : old,
      );
    });

/** Game fields that can be shown straight away. Anything else waits for the server. */
const OPTIMISTIC_GAME_FIELDS = ["priority", "owned"] as const;
export const canPatchOptimistically = (patch: Record<string, unknown>) => {
  const ks = Object.keys(patch);
  return ks.length > 0 && ks.every((k) => (OPTIMISTIC_GAME_FIELDS as readonly string[]).includes(k));
};

/** Priority or owned changed on a game: the backlog row, the games lists and the open game update at once. */
export const optimisticUpdateGame =
  (gameId: number, patch: Partial<Pick<Game, "priority" | "owned">>): Optimistic =>
  (qc) =>
    patching(qc, [keys.backlog, ["data", "games"], ["data", "game"]], () => {
      qc.setQueryData<BacklogView>(keys.backlog, (old) =>
        old && {
          ...old,
          rows: old.rows.map((r) => {
            if (r.game.id !== gameId) return r;
            const owned = patch.owned ?? r.game.owned;
            return { game: { ...r.game, ...patch }, row: { ...r.row, owned, wishlist: !owned } };
          }),
        },
      );
      qc.setQueriesData<Game[]>({ queryKey: ["data", "games"] }, (old) => (Array.isArray(old) ? old.map((g) => (g.id === gameId ? { ...g, ...patch } : g)) : old));
      qc.setQueryData<GameDetail>(keys.game(gameId), (old) => old && { ...old, game: { ...old.game, ...patch } });
    });
