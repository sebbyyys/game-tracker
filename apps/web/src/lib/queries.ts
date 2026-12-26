import { QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { BacklogAge, BestOf, GameList, GameListDetail, GenreSpread, Habits, LookBackRow, PersonStats, ReleaseAgeSplit, Spending, TimeOfDay } from "@gt/core";
import { api, type Mutation } from "./api.ts";
import type {
  AchievementSummaryRow,
  ActivityItem,
  AuthStatus,
  Profile,
  BacklogView,
  CompletedView,
  Counts,
  Dashboard,
  EnrichStatus,
  Game,
  GameIndexItem,
  GameDetail,
  LookupItem,
  Achievement,
  PlayingView,
  SettingsWithEffective,
  ActivityFilter,
  PickSuggestion,
  SessionItem,
  SetupState,
  TagCount,
  Wrapped,
  SyncStatus,
} from "./types.ts";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, refetchOnWindowFocus: true, retry: (n, e) => (e as { status?: number }).status !== 401 && n < 2 },
  },
});

/** Query keys. Unless a mutation says which parts it touches (see lib/actions.ts), it invalidates all of ["data"]. */
export const keys = {
  auth: ["auth"] as const,
  profile: ["auth", "profile"] as const,
  stats: (year?: number) => ["data", "stats", year ?? "default"] as const,
  insights: ["data", "stats", "insights"] as const,
  backlog: ["data", "views", "backlog"] as const,
  playing: ["data", "views", "playing"] as const,
  completed: ["data", "views", "completed"] as const,
  counts: ["data", "counts"] as const,
  gameIndex: ["data", "gameIndex"] as const,
  games: (q?: string) => ["data", "games", q ?? ""] as const,
  game: (id: number) => ["data", "game", id] as const,
  achievements: (gameId?: number) => ["data", "achievements", gameId ?? "all"] as const,
  achievementSummary: ["data", "achievements", "summary"] as const,
  lookup: (status?: string) => ["data", "lookup", status ?? "all"] as const,
  settings: ["data", "settings"] as const,
  setup: ["data", "setup"] as const,
  enrich: ["data", "enrich"] as const,
  activity: ["data", "activity"] as const,
  activityFiltered: (f: ActivityFilter) => ["data", "activity", "filtered", f] as const,
  tags: ["data", "tags"] as const,
  people: ["data", "people"] as const,
  currencies: ["data", "currencies"] as const,
  lists: ["data", "lists"] as const,
  list: (id: number) => ["data", "lists", id] as const,
  bestOf: (year: string, genre: string) => ["data", "lists", "best", year, genre] as const,
  sessions: (f: { from?: string; to?: string; gameId?: number }) => ["data", "sessions", f] as const,
  pick: (o: PickQuery) => ["data", "pick", o] as const,
  wrappedYears: ["data", "wrapped"] as const,
  wrapped: (year: number) => ["data", "wrapped", year] as const,
  steam: ["steam"] as const,
  backups: ["data", "backups"] as const,
  syncStatus: ["data", "achievements", "sync-status"] as const,
};

/** `/api/stats/insights`: what happened around this day in the past, how long the backlog has waited, genres, release ages and playing habits. */
export interface Insights {
  lookBack: LookBackRow[];
  backlogAge: BacklogAge;
  genres: GenreSpread;
  releaseAge: ReleaseAgeSplit;
  habits: Habits;
  timeOfDay?: TimeOfDay;
  spending?: Spending;
  people?: PersonStats[];
}

/** Query option builders, shared by the hooks and by prefetching (route loaders, hover), so both use the same key and fetcher. */
export const queryOptions = {
  auth: () => ({ queryKey: keys.auth, queryFn: () => api<AuthStatus>("/api/auth/status"), staleTime: 60_000 }),
  stats: (year?: number) => ({ queryKey: keys.stats(year), queryFn: () => api<Dashboard>("/api/stats", { query: { year } }) }),
  insights: () => ({ queryKey: keys.insights, queryFn: () => api<Insights>("/api/stats/insights") }),
  counts: () => ({ queryKey: keys.counts, queryFn: () => api<Counts>("/api/counts") }),
  backlog: () => ({ queryKey: keys.backlog, queryFn: () => api<BacklogView>("/api/views/backlog") }),
  playing: () => ({ queryKey: keys.playing, queryFn: () => api<PlayingView>("/api/views/playing") }),
  completed: () => ({ queryKey: keys.completed, queryFn: () => api<CompletedView>("/api/views/completed") }),
  games: (q?: string) => ({ queryKey: keys.games(q), queryFn: () => api<Game[]>("/api/games", { query: { q } }) }),
  /** Titles rarely change, and a mutation that renames or adds a game invalidates it, so it can stay fresh for minutes. */
  gameIndex: () => ({ queryKey: keys.gameIndex, queryFn: () => api<GameIndexItem[]>("/api/games/index"), staleTime: 5 * 60_000 }),
  lists: () => ({ queryKey: keys.lists, queryFn: () => api<GameList[]>("/api/lists") }),
  /** A list that is gone stays gone, so no retries for that. */
  list: (id: number) => ({ queryKey: keys.list(id), queryFn: () => api<GameListDetail>(`/api/lists/${id}`), retry: (n: number, e: unknown) => ![401, 404].includes((e as { status?: number }).status ?? 0) && n < 2 }),
  /** `year` and `genre` are "" for all years and any genre. */
  bestOf: (year: string, genre: string) => ({ queryKey: keys.bestOf(year, genre), queryFn: () => api<BestOf>("/api/lists/best", { query: { year: year || undefined, genre: genre || undefined } }) }),
  settings: () => ({ queryKey: keys.settings, queryFn: () => api<SettingsWithEffective>("/api/settings") }),
  setup: () => ({ queryKey: keys.setup, queryFn: () => api<SetupState>("/api/setup"), staleTime: 60_000 }),
  lookup: (status?: string) => ({ queryKey: keys.lookup(status), queryFn: () => api<LookupItem[]>("/api/lookup", { query: { status } }) }),
  achievements: (gameId?: number) => ({ queryKey: keys.achievements(gameId), queryFn: () => api<Achievement[]>("/api/achievements", { query: { gameId } }) }),
  achievementSummary: () => ({ queryKey: keys.achievementSummary, queryFn: () => api<AchievementSummaryRow[]>("/api/achievements/summary") }),
  sessions: (f: { from?: string; to?: string; gameId?: number } = {}) => ({ queryKey: keys.sessions(f), queryFn: () => api<SessionItem[]>("/api/sessions", { query: f }) }),
  wrappedYears: () => ({ queryKey: keys.wrappedYears, queryFn: () => api<{ years: number[]; current: number }>("/api/wrapped") }),
  /** The automatic achievement sync: how it stands and what its last run brought. */
  syncStatus: () => ({ queryKey: keys.syncStatus, queryFn: () => api<SyncStatus>("/api/achievements/sync/status"), staleTime: 60_000 }),
};

export const useAuthStatus = () => useQuery(queryOptions.auth());
/** The signed-in person (name, avatar), or null while loading or when nobody is. */
export const useCurrentUser = () => useAuthStatus().data?.user ?? null;
export const useProfile = () => useQuery({ queryKey: keys.profile, queryFn: () => api<Profile>("/api/profile") });
export const useStats = (year?: number) => useQuery(queryOptions.stats(year));
/** One request shared by the Looking back, Backlog age, Genres and New or older games cards. */
export const useInsights = () => useQuery(queryOptions.insights());
/** The sidebar numbers (`/api/counts`): `{ backlog, playing, completed, lookupPending }`. Tiny, so it is fine on every page. */
export const useCounts = () => useQuery(queryOptions.counts());
export const useBacklog = () => useQuery(queryOptions.backlog());
export const usePlaying = () => useQuery(queryOptions.playing());
export const useCompleted = () => useQuery(queryOptions.completed());
export const useGames = (q?: string) => useQuery(queryOptions.games(q));
/**
 * Every game as `{ id, title, status, hltbMainMin, steamAppId, artStatus, artVersion, artKinds }` (about a fifth of `useGames`).
 * For search lists and pickers. Pass `enabled: false` until it is needed (a closed palette).
 */
export const useGameIndex = ({ enabled = true }: { enabled?: boolean } = {}) => useQuery({ ...queryOptions.gameIndex(), enabled });
export const useLists = ({ enabled = true }: { enabled?: boolean } = {}) => useQuery({ ...queryOptions.lists(), enabled });
/** Warm the game index (hover or focus on the search button) so the first Ctrl+K opens with data. */
export const prefetchGameIndex = (qc: QueryClient = queryClient) => qc.prefetchQuery(queryOptions.gameIndex());
/**
 * One game. Refetches every 3 seconds while its automatic lookups are under way (`lookingUp`, a newly added game), and,
 * with `pollArt`, while its art is being looked up. What arrives refreshes the lists too.
 */
export const useGame = (id: number | null, pollArt = false) => {
  const qc = useQueryClient();
  const waiting = (d: GameDetail) => !!d.lookingUp || (pollArt && (d.game.artStatus == null || d.game.artStatus === "pending"));
  const query = useQuery({
    queryKey: keys.game(id ?? 0),
    queryFn: () => api<GameDetail>(`/api/games/${id}`),
    enabled: id != null,
    refetchInterval: (q) => (q.state.data && waiting(q.state.data) ? 3000 : false),
  });
  const data = query.data;
  const found = data ? arrived(data.game) : "";
  const before = useRef<{ id: number; found: string; waiting: boolean } | null>(null);
  useEffect(() => {
    if (!data) return;
    const was = before.current;
    before.current = { id: data.game.id, found, waiting: waiting(data) };
    if (was?.waiting && was.id === data.game.id && was.found !== found) {
      void qc.invalidateQueries({ queryKey: ["data"], predicate: (q) => !(q.queryKey[1] === "game" && q.queryKey[2] === data.game.id) });
    }
  }, [data, found]); // eslint-disable-line react-hooks/exhaustive-deps
  return query;
};
/** What the lookups have delivered so far; a change means the lists are out of date. */
const arrived = (g: GameDetail["game"]) =>
  [g.artStatus === "pending" ? null : g.artStatus, g.artVersion, g.detailsCheckedAt, g.compatCheckedAt, g.steamAppId].join("|");
/** Art lookup status. Polls every 5 seconds only while games are queued or the lookup is paused. */
export const useEnrich = () =>
  useQuery({
    queryKey: keys.enrich,
    queryFn: () => api<EnrichStatus>("/api/enrich"),
    staleTime: 30_000,
    refetchInterval: (q) => (q.state.data?.enabled && (q.state.data.queued > 0 || q.state.data.paused) ? 5000 : false),
  });
export const useAchievements = (gameId?: number) => useQuery(queryOptions.achievements(gameId));
export const useAchievementSummary = () => useQuery(queryOptions.achievementSummary());
export const useLookup = (status?: string) => useQuery(queryOptions.lookup(status));
export const useSettings = () => useQuery(queryOptions.settings());
export const useSetup = () => useQuery(queryOptions.setup());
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
/** Names used on runs, most games first. */
export const usePeople = () => useQuery({ queryKey: keys.people, queryFn: () => api<{ name: string; games: number; runs: number }[]>("/api/people"), staleTime: 60_000 });
export const useCurrencies = () => useQuery({ queryKey: keys.currencies, queryFn: () => api<{ preferred: string; used: string[] }>("/api/currencies"), staleTime: 60_000 });

export const useSessions = (f: { from?: string; to?: string; gameId?: number } = {}) => useQuery(queryOptions.sessions(f));

export interface PickQuery {
  /** Minutes available tonight. */
  minutes?: number;
  mode?: "any" | "continue" | "new";
  tag?: string;
  /** Only games that run well on Linux (ProtonDB platinum or gold, or Steam Deck verified or playable). */
  linux?: boolean;
  /** 0 = straight ranking; other values reshuffle near-equal options ("Show others"). */
  seed?: number;
  count?: number;
}
export const usePick = (o: PickQuery, enabled = true) =>
  useQuery({ queryKey: keys.pick(o), queryFn: () => api<PickSuggestion[]>("/api/pick", { query: { ...o, linux: o.linux ? 1 : undefined } }), enabled, placeholderData: (prev) => prev });
export const useWrappedYears = () => useQuery(queryOptions.wrappedYears());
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

export const undoActivity = (id: number) => api<Mutation<{ message?: string }>>(`/api/activity/${id}/undo`, { method: "POST" });
