import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { formatDuration, type Recommend, type RunNote, type RunResult, type SplitChoice, type Target } from "@gt/core";
import { api, type Mutation } from "./api.ts";
import { canPatchOptimistically, invalidateData, optimisticAddSession, optimisticUpdateGame, SKIP, type Optimistic, type Skip } from "./optimistic.ts";
import { keys } from "./queries.ts";
import { goalsBefore, playCue, type Cue } from "./sound/cue.ts";
import type { Moment } from "./sound/prefs.ts";
import type { Completion, EnrichBody, Game, GameDetail, Playthrough } from "./types.ts";
import { toast, type ToastAction } from "./undo.ts";

/**
 * What a write knows about itself, attached to its request promise (see `tag`): which parts of the cache it can't touch,
 * how to show it early, and which sound it may make.
 */
interface ActionMeta {
  skip?: Skip;
  optimistic?: Optimistic;
  cue?: Cue;
}
const metaOf = new WeakMap<Promise<unknown>, ActionMeta>();
const tag = <P extends Promise<unknown>>(p: P, m: ActionMeta): P => (metaOf.set(p, m), p);

/**
 * A write that finishes a game or logs time, so it may also reach a goal: the stats from before it are read first
 * (only when that sound is on; otherwise it is sent at once).
 */
export function withCue<T>(moments: readonly Moment[], send: () => Promise<T>, meta?: ActionMeta): Promise<T> {
  const before = goalsBefore();
  return tag(before ? before.then(send) : send(), { ...meta, cue: { moments, goalsBefore: before } });
}

/**
 * Every write goes through `run`: it calls the API, refreshes the data it touched, and shows a toast
 * with Undo (the server records the change in the activity log). Errors become an error toast.
 *
 * Calls built with `actions.*` carry hints: a narrower refresh (a time log doesn't refetch the backlog) and, for
 * "add time" and priority/owned edits, an optimistic update that shows at once, rolls back on error and settles with a
 * background refetch (the toast then doesn't wait for it). Any other `fn` refreshes everything as before.
 */
export function useRunAction() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T,>(
      fn: () => Promise<Mutation<T>>,
      message: string | ((r: T) => string),
      action?: (r: T) => ToastAction | undefined,
    ): Promise<T | undefined> => {
      setBusy(true);
      let rollback: (() => void) | undefined;
      let skip: Skip | undefined;
      try {
        const request = fn();
        request.catch(() => {}); // handled below; keeps a fast failure from looking unhandled while the patch is applied
        const meta = metaOf.get(request);
        skip = meta?.skip;
        if (meta?.optimistic) rollback = await meta.optimistic(qc);
        const m = await request;
        if (rollback) void invalidateData(qc, skip); // settle in the background, the screen is already right
        else await invalidateData(qc, skip);
        toast(typeof message === "function" ? message(m.result) : message, { activityId: m.activityId, thenUndo: m.thenUndo, action: action?.(m.result) });
        if (meta?.cue) playCue(meta.cue);
        return m.result;
      } catch (e) {
        rollback?.();
        if (rollback) void invalidateData(qc, skip);
        toast((e as Error).message, { tone: "error" });
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [qc],
  );
  return { run, busy };
}

/** API calls for the lifecycle and common edits (durations in minutes). */
export const actions = {
  addPastRun: (
    gameId: number,
    body: { ended: "completed" | RunResult; startedOn: string | null; endedOn: string; played: number | null; name: string | null; score?: number | null; hundredPercent?: boolean; inSteamTotal?: boolean },
  ) => tag(api<Mutation<{ playthrough: Playthrough }>>(`/api/games/${gameId}/runs`, { method: "POST", json: body }), { skip: SKIP.lifecycle }),
  addSession: (playthroughId: number, minutes: number, playedOn?: string) =>
    withCue(["log"], () => api<Mutation<{ playthrough: Playthrough }>>(`/api/playthroughs/${playthroughId}/sessions`, { method: "POST", json: { duration: minutes, playedOn } }), {
      skip: SKIP.session,
      // Only a log for today can be shown early; a backdated one moves "last played" differently.
      optimistic: playedOn === undefined ? optimisticAddSession(playthroughId, minutes) : undefined,
    }),
  start: (gameId: number, body: { target: Target; platform?: string | null; startedOn?: string; clockStart?: number; mode?: "new" | "continue"; name?: string | null; waitingTime?: boolean; skipWaitingDay?: string }) =>
    tag(api<Mutation<{ game: Game; playthrough: Playthrough }>>(`/api/games/${gameId}/start`, { method: "POST", json: body }), { skip: SKIP.lifecycle, cue: { moments: ["start"] } }),
  complete: (
    gameId: number,
    body: { startedOn?: string | null; completedOn?: string; played?: number; story?: number | null; storyOn?: string | null; score?: number | null; hundredPercent?: boolean; recommend?: Recommend | null; notes?: string | null; playedWith?: string[] },
  ) => withCue(["finish"], () => api<Mutation<{ game: Game; completion: Completion }>>(`/api/games/${gameId}/complete`, { method: "POST", json: body }), { skip: SKIP.lifecycle }),
  /** Drop or shelve the current run: the game goes back to the backlog and the run stays in its history. */
  endRun: (gameId: number, result: RunResult) =>
    tag(api<Mutation<{ game: Game; playthrough: Playthrough }>>(`/api/games/${gameId}/end-run`, { method: "POST", json: { result } }), { skip: SKIP.lifecycle }),
  toBacklog: (gameId: number) => tag(api<Mutation<{ game: Game }>>(`/api/games/${gameId}/backlog`, { method: "POST" }), { skip: SKIP.lifecycle }),
  updateGame: (gameId: number, patch: Record<string, unknown>) =>
    tag(api<Mutation<Game>>(`/api/games/${gameId}`, { method: "PATCH", json: patch }), {
      // A change of status can't come through here, so counts stay; priority and owned show at once.
      skip: SKIP.game,
      optimistic: canPatchOptimistically(patch) ? optimisticUpdateGame(gameId, patch as { priority?: Game["priority"]; owned?: boolean }) : undefined,
    }),
  deleteGame: (gameId: number) => tag(api<Mutation<Game>>(`/api/games/${gameId}`, { method: "DELETE" }), { skip: SKIP.lifecycle }),
  createGame: (body: Record<string, unknown>) => tag(api<Mutation<Game>>("/api/games", { method: "POST", json: body }), { skip: SKIP.lifecycle }),
  bulkDelete: (ids: number[]) =>
    tag(api<Mutation<{ count: number; ignored: number[] }>>("/api/games/bulk-delete", { method: "POST", json: { ids } }), { skip: SKIP.lifecycle }),
  bulkDeleteAchievements: (ids: number[]) =>
    tag(api<Mutation<{ count: number; ignored: number[] }>>("/api/achievements/bulk-delete", { method: "POST", json: { ids } }), {}),
  bulkUpdate: (ids: number[], patch: Record<string, unknown>) =>
    tag(api<Mutation<Game[]>>("/api/games/bulk", { method: "POST", json: { ids, patch } }), { skip: SKIP.game }),
  /** Shelve, drop or complete several games being played, in one undoable change. `date` is the end or completion day (default today). */
  bulkRun: (ids: number[], action: "shelve" | "drop" | "complete", date?: string) => {
    const send = () => api<Mutation<{ count: number }>>("/api/games/bulk-run", { method: "POST", json: { ids, action, date } });
    return action === "complete" ? withCue(["finish"], send, { skip: SKIP.lifecycle }) : tag(send(), { skip: SKIP.lifecycle });
  },
  /** Set (or clear, with null) the score of several completions. */
  bulkScore: (ids: number[], score: number | null) =>
    tag(api<Mutation<{ count: number }>>("/api/completions/bulk", { method: "POST", json: { ids, patch: { score } } }), { skip: SKIP.completion }),
  updatePlaythrough: (id: number, patch: Record<string, unknown>) =>
    // The names on a run also show on Completed.
    tag(api<Mutation<Playthrough>>(`/api/playthroughs/${id}`, { method: "PATCH", json: patch }), { skip: "playedWith" in patch ? SKIP.lifecycle : SKIP.playthrough }),
  splitRun: (playthroughId: number, choice: SplitChoice) =>
    api<Mutation<{ earlier: Playthrough; later: Playthrough }>>(`/api/playthroughs/${playthroughId}/split`, { method: "POST", json: choice }),
  mergeRun: (playthroughId: number) => api<Mutation<Playthrough>>(`/api/playthroughs/${playthroughId}/merge-previous`, { method: "POST" }),
  /** Steam time from before a run goes off it and stays in the game's total. A finished run's hours follow. */
  leaveOutEarlier: (playthroughId: number) =>
    tag(api<Mutation<Playthrough>>(`/api/playthroughs/${playthroughId}/leave-out-earlier`, { method: "POST" }), { skip: SKIP.lifecycle }),
  updateCompletion: (id: number, patch: Record<string, unknown>) =>
    tag(api<Mutation<Completion>>(`/api/completions/${id}`, { method: "PATCH", json: patch }), {
      // A story or finish day is also written to a run carried on from it, which Now playing shows.
      skip: "storyOn" in patch || "storyMin" in patch || "completedOn" in patch ? SKIP.lifecycle : SKIP.completion,
    }),
  /** A run's story day and hours. Unlike other run edits it can change a completion too, so the lists are refreshed. */
  setStory: (playthroughId: number, body: { storyOn: string | null; storyMin: number | null }) =>
    tag(api<Mutation<Playthrough>>(`/api/playthroughs/${playthroughId}`, { method: "PATCH", json: body }), { skip: SKIP.lifecycle }),
  /** A finished game goes back to Now playing, going for 100%; its completion stays as it is until you finish again. */
  continue100: (gameId: number) =>
    tag(api<Mutation<{ game: Game; playthrough: Playthrough }>>(`/api/games/${gameId}/continue-100`, { method: "POST" }), { skip: SKIP.lifecycle, cue: { moments: ["start"] } }),
  /** Dated notes on a run; `updateNote` and `deleteNote` also work on the Area history entries. */
  addNote: (playthroughId: number, body: { text: string; notedOn: string }) =>
    tag(api<Mutation<RunNote>>(`/api/playthroughs/${playthroughId}/notes`, { method: "POST", json: body }), { skip: SKIP.session }),
  updateNote: (id: number, body: { text: string; notedOn: string }) =>
    tag(api<Mutation<RunNote>>(`/api/run-notes/${id}`, { method: "PATCH", json: body }), { skip: SKIP.session }),
  deleteNote: (id: number) => tag(api<Mutation<RunNote>>(`/api/run-notes/${id}`, { method: "DELETE" }), { skip: SKIP.session }),
};

export const continuedText = (title: string, waiting?: { minutes: number; source: string } | null) =>
  `${title} is back in Now playing${waiting ? ` with ${formatDuration(waiting.minutes)} from ${waiting.source}` : ""}, going for 100%.`;

/** "+1h" → toast text: "Added 1h 00m to Hades." */
export const addedText = (minutes: number, title: string) => `Added ${formatDuration(minutes)} to ${title}.`;

/**
 * Art and link lookups: not recorded in the activity log, so no Undo. The updated game goes straight into the
 * cache (the drawer shows its skeleton at once), then everything refreshes.
 */
export function useEnrichAction() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const enrich = useCallback(
    async (gameId: number, body: EnrichBody, message?: string): Promise<boolean> => {
      setBusy(true);
      try {
        const g = await api<Game>(`/api/games/${gameId}/enrich`, { method: "POST", json: body });
        qc.setQueryData<GameDetail>(keys.game(gameId), (old) => (old ? { ...old, game: g } : old));
        await invalidateData(qc);
        if (message) toast(message);
        return true;
      } catch (e) {
        toast((e as Error).message, { tone: "error" });
        return false;
      } finally {
        setBusy(false);
      }
    },
    [qc],
  );
  return { enrich, busy };
}
