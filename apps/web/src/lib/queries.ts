import { QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Mutation } from "./api.ts";
import type {
  AchievementSummaryRow,
  ActivityItem,
  AuthStatus,
  BacklogView,
  CompletedView,
  Dashboard,
  EnrichStatus,
  Game,
  GameDetail,
  LookupItem,
  Achievement,
  PlayingView,
  SettingsWithEffective,
  ActivityFilter,
  PickSuggestion,
  SessionItem,
  TagCount,
  Wrapped,
} from "./types.ts";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, refetchOnWindowFocus: true, retry: (n, e) => (e as { status?: number }).status !== 401 && n < 2 },
  },
});

/** Query keys: every mutation invalidates ["data"], so all derived numbers recalculate. */
export const keys = {
  auth: ["auth"] as const,
  stats: (year?: number) => ["data", "stats", year ?? "default"] as const,
  backlog: ["data", "views", "backlog"] as const,
  playing: ["data", "views", "playing"] as const,
  completed: ["data", "views", "completed"] as const,
  games: (q?: string) => ["data", "games", q ?? ""] as const,
  game: (id: number) => ["data", "game", id] as const,
  achievements: (gameId?: number) => ["data", "achievements", gameId ?? "all"] as const,
  achievementSummary: ["data", "achievements", "summary"] as const,
  lookup: (status?: string) => ["data", "lookup", status ?? "all"] as const,
  settings: ["data", "settings"] as const,
  enrich: ["data", "enrich"] as const,
  activity: ["data", "activity"] as const,
  activityFiltered: (f: ActivityFilter) => ["data", "activity", "filtered", f] as const,
  tags: ["data", "tags"] as const,
  sessions: (f: { from?: string; to?: string; gameId?: number }) => ["data", "sessions", f] as const,
  pick: (o: PickQuery) => ["data", "pick", o] as const,
  wrappedYears: ["data", "wrapped"] as const,
  wrapped: (year: number) => ["data", "wrapped", year] as const,
  steam: ["steam"] as const,
  backups: ["data", "backups"] as const,
};

export const useAuthStatus = () => useQuery({ queryKey: keys.auth, queryFn: () => api<AuthStatus>("/api/auth/status"), staleTime: 60_000 });
export const useStats = (year?: number) => useQuery({ queryKey: keys.stats(year), queryFn: () => api<Dashboard>("/api/stats", { query: { year } }) });
export const useBacklog = () => useQuery({ queryKey: keys.backlog, queryFn: () => api<BacklogView>("/api/views/backlog") });
export const usePlaying = () => useQuery({ queryKey: keys.playing, queryFn: () => api<PlayingView>("/api/views/playing") });
export const useCompleted = () => useQuery({ queryKey: keys.completed, queryFn: () => api<CompletedView>("/api/views/completed") });
export const useGames = (q?: string) => useQuery({ queryKey: keys.games(q), queryFn: () => api<Game[]>("/api/games", { query: { q } }) });
/** `pollArt`: while the game's art is still being looked up, refetch every 3 seconds. */
export const useGame = (id: number | null, pollArt = false) =>
  useQuery({
    queryKey: keys.game(id ?? 0),
    queryFn: () => api<GameDetail>(`/api/games/${id}`),
    enabled: id != null,
    refetchInterval: (q) => {
      const s = q.state.data?.game.artStatus;
      return pollArt && q.state.data && (s == null || s === "pending") ? 3000 : false;
    },
  });
/** Art lookup status. Polls every 5 seconds only while games are queued or the lookup is paused. */
export const useEnrich = () =>
  useQuery({
    queryKey: keys.enrich,
    queryFn: () => api<EnrichStatus>("/api/enrich"),
    staleTime: 30_000,
    refetchInterval: (q) => (q.state.data?.enabled && (q.state.data.queued > 0 || q.state.data.paused) ? 5000 : false),
  });
export const useAchievements = (gameId?: number) =>
  useQuery({ queryKey: keys.achievements(gameId), queryFn: () => api<Achievement[]>("/api/achievements", { query: { gameId } }) });
export const useAchievementSummary = () =>
  useQuery({ queryKey: keys.achievementSummary, queryFn: () => api<AchievementSummaryRow[]>("/api/achievements/summary") });
export const useLookup = (status?: string) =>
  useQuery({ queryKey: keys.lookup(status), queryFn: () => api<LookupItem[]>("/api/lookup", { query: { status } }) });
export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: () => api<SettingsWithEffective>("/api/settings") });
export const useActivity = () =>
  useQuery({ queryKey: keys.activity, queryFn: () => api<{ items: ActivityItem[]; nextBefore: number | null }>("/api/activity", { query: { limit: 50 } }) });

/** Activity with filters, 50 a page (see ActivityFilter). */
export const useActivityFiltered = (f: ActivityFilter) =>
  useQuery({
    queryKey: keys.activityFiltered(f),
    queryFn: () => api<{ items: ActivityItem[]; nextBefore: number | null }>("/api/activity", { query: { limit: 50, ...f } }),
    placeholderData: (prev) => prev,
  });
/** All tags with how many games use each, most used first. */
export const useTags = () => useQuery({ queryKey: keys.tags, queryFn: () => api<TagCount[]>("/api/tags"), staleTime: 60_000 });
/** Logged play sessions, newest first. Dates are inclusive yyyy-mm-dd. */
export const useSessions = (f: { from?: string; to?: string; gameId?: number } = {}) =>
  useQuery({ queryKey: keys.sessions(f), queryFn: () => api<SessionItem[]>("/api/sessions", { query: f }) });

export interface PickQuery {
  /** Minutes available tonight. */
  minutes?: number;
  mode?: "any" | "continue" | "new";
  tag?: string;
  /** 0 = straight ranking; other values reshuffle near-equal options ("Show others"). */
  seed?: number;
  count?: number;
}
export const usePick = (o: PickQuery, enabled = true) =>
  useQuery({ queryKey: keys.pick(o), queryFn: () => api<PickSuggestion[]>("/api/pick", { query: { ...o } }), enabled, placeholderData: (prev) => prev });
export const useWrappedYears = () => useQuery({ queryKey: keys.wrappedYears, queryFn: () => api<{ years: number[]; current: number }>("/api/wrapped") });
export const useWrapped = (year: number) => useQuery({ queryKey: keys.wrapped(year), queryFn: () => api<Wrapped>(`/api/wrapped/${year}`) });
export const useSteamConfigured = () =>
  useQuery({ queryKey: keys.steam, queryFn: () => api<{ configured: boolean }>("/api/import/steam"), staleTime: 5 * 60_000 });

/**
 * Generic mutation that invalidates all data afterwards and reports the activity id
 * (the caller shows an Undo toast with it).
 */
export function useApiMutation<TVars, TResult>(fn: (vars: TVars) => Promise<Mutation<TResult>>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => qc.invalidateQueries({ queryKey: ["data"] }),
  });
}

export const undoActivity = (id: number) => api<Mutation<unknown>>(`/api/activity/${id}/undo`, { method: "POST" });
