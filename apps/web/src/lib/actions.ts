import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { formatDuration, type Recommend, type Target } from "@gt/core";
import { api, type Mutation } from "./api.ts";
import { keys } from "./queries.ts";
import type { Completion, EnrichBody, Game, GameDetail, Playthrough } from "./types.ts";
import { toast, type ToastAction } from "./undo.ts";

/**
 * Every write goes through `run`: it calls the API, refreshes all data, and shows a toast
 * with Undo (the server records the change in the activity log). Errors become an error toast.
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
      try {
        const m = await fn();
        await qc.invalidateQueries({ queryKey: ["data"] });
        toast(typeof message === "function" ? message(m.result) : message, { activityId: m.activityId, action: action?.(m.result) });
        return m.result;
      } catch (e) {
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
  addSession: (playthroughId: number, minutes: number, playedOn?: string) =>
    api<Mutation<{ playthrough: Playthrough }>>(`/api/playthroughs/${playthroughId}/sessions`, { method: "POST", json: { duration: minutes, playedOn } }),
  start: (gameId: number, body: { target: Target; platform?: string | null; startedOn?: string; clockStart?: number }) =>
    api<Mutation<{ game: Game; playthrough: Playthrough }>>(`/api/games/${gameId}/start`, { method: "POST", json: body }),
  complete: (
    gameId: number,
    body: { completedOn?: string; played?: number; score?: number | null; hundredPercent?: boolean; recommend?: Recommend | null; notes?: string | null },
  ) => api<Mutation<{ game: Game; completion: Completion }>>(`/api/games/${gameId}/complete`, { method: "POST", json: body }),
  toBacklog: (gameId: number) => api<Mutation<{ game: Game }>>(`/api/games/${gameId}/backlog`, { method: "POST" }),
  updateGame: (gameId: number, patch: Record<string, unknown>) => api<Mutation<Game>>(`/api/games/${gameId}`, { method: "PATCH", json: patch }),
  deleteGame: (gameId: number) => api<Mutation<Game>>(`/api/games/${gameId}`, { method: "DELETE" }),
  createGame: (body: Record<string, unknown>) => api<Mutation<Game>>("/api/games", { method: "POST", json: body }),
  bulkUpdate: (ids: number[], patch: Record<string, unknown>) => api<Mutation<Game[]>>("/api/games/bulk", { method: "POST", json: { ids, patch } }),
  updatePlaythrough: (id: number, patch: Record<string, unknown>) => api<Mutation<Playthrough>>(`/api/playthroughs/${id}`, { method: "PATCH", json: patch }),
  updateCompletion: (id: number, patch: Record<string, unknown>) => api<Mutation<Completion>>(`/api/completions/${id}`, { method: "PATCH", json: patch }),
};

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
        await qc.invalidateQueries({ queryKey: ["data"] });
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
