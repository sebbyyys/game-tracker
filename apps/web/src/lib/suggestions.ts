import { useQuery } from "@tanstack/react-query";
import { api, ApiError, type Mutation } from "./api.ts";
import type { Game } from "./types.ts";

export type SuggestionKind = "start_playing" | "mark_complete";

export interface Suggestion {
  id: number;
  gameId: number;
  title: string;
  status: string;
  kind: SuggestionKind;
  reason: string;
  payload: { playedMin?: number; steamPlaytimeMin?: number; achievement?: string; beforeMin?: number; days?: { date: string; minutes: number }[]; runMode?: "continue" | "new"; runLabel?: string; hasRuns?: boolean; source?: string; label?: string };
  createdAt: string;
}

export interface SteamSyncStatus {
  configured: boolean;
  playtime: { lastRunAt: string | null; lastError: string | null; addedMin?: number };
  wishlist: { lastRunAt: string | null; lastError: string | null; added: number };
}

export const suggestionKeys = {
  list: ["data", "suggestions"] as const,
  sync: ["data", "steam-sync"] as const,
};

/** An open app picks up what the hourly sync found (it also refetches when you come back to it). */
export const HINTS_EVERY_MS = 5 * 60_000;

/** Open suggestions. A 404 (older server) quietly means "none". */
export const useSuggestions = () =>
  useQuery({
    queryKey: suggestionKeys.list,
    retry: false,
    refetchInterval: HINTS_EVERY_MS,
    queryFn: async () => {
      try {
        return (await api<{ items: Suggestion[] }>("/api/suggestions")).items;
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return [];
        throw e;
      }
    },
  });

/** Play time on a Steam game that isn't in the tracker yet. */
export interface UntrackedPlay {
  appId: number;
  name: string;
  minutes: number;
  days: { date: string; minutes: number }[];
}

export const useUntrackedPlay = () =>
  useQuery({
    queryKey: ["data", "steam-untracked"],
    retry: false,
    refetchInterval: HINTS_EVERY_MS,
    queryFn: async () => {
      try {
        return (await api<{ items: UntrackedPlay[] }>("/api/steam/untracked")).items;
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return [];
        throw e;
      }
    },
  });

export const addUntracked = (appId: number) => api<Mutation<Game>>(`/api/steam/untracked/${appId}/add`, { method: "POST" });
export const dismissUntracked = (appId: number) => api<null>(`/api/steam/untracked/${appId}/dismiss`, { method: "POST" });
export const ignoreUntracked = (appId: number) => api<Mutation<{ appId: number }>>(`/api/steam/untracked/${appId}/ignore`, { method: "POST" });

export const dismissSuggestion = (id: number) => api<Mutation<{ id: number }>>(`/api/suggestions/${id}/dismiss`, { method: "POST" });
export const acceptSuggestion = <T = Game | { id: number }>(id: number, mode?: "continue" | "new") =>
  api<Mutation<T>>(`/api/suggestions/${id}/accept${mode ? `?mode=${mode}` : ""}`, { method: "POST" });

export const useSteamSyncStatus = (enabled: boolean) =>
  useQuery({
    queryKey: suggestionKeys.sync,
    enabled,
    retry: false,
    queryFn: () => api<SteamSyncStatus>("/api/steam/sync/status"),
  });

export const runSteamSync = () => api<SteamSyncStatus>("/api/steam/sync", { method: "POST" });

/** "3 hours ago", "just now"; empty for never. */
export function relativeTime(iso: string | null, now = Date.now()): string {
  if (!iso) return "never";
  const s = Math.round((now - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (s < 3600) return rtf.format(-Math.round(s / 60), "minute");
  if (s < 86400) return rtf.format(-Math.round(s / 3600), "hour");
  return rtf.format(-Math.round(s / 86400), "day");
}
