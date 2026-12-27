import { createRootRoute, createRoute, createRouter, lazyRouteComponent, useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { Shell } from "./components/Shell.tsx";
import { BASE } from "./lib/api.ts";
import { launchAction, type LaunchAction } from "./lib/launch.ts";
import {
  prefetchAchievements,
  prefetchBacklog,
  prefetchCompleted,
  prefetchDashboard,
  prefetchLists,
  prefetchLookup,
  prefetchPlaying,
  prefetchSettings,
  prefetchShell,
  prefetchWrapped,
} from "./lib/prefetch.ts";
import { queryClient } from "./lib/queries.ts";
import { prefetchWishlist } from "./components/wishlist/queries.ts";
// The landing page ships in the main bundle; every other page is its own chunk (hover a nav link to prefetch it).
import { DashboardPage } from "./pages/Dashboard.tsx";

/** `?game=<id>` opens the game drawer over whichever section is showing, so any game anywhere is one click from its details. */
export interface RootSearch {
  /** Opens the game drawer over any page. */
  game?: number;
  /** Opens the Add game dialog on the Backlog, or focuses the search on the Wishlist (used by the command palette). */
  add?: 1;
  /** With `add`: the title or pasted link the Add game search starts with (the phone share target). */
  addq?: string;
  /** Opens the Pick for tonight dialog (command palette). */
  pick?: 1;
  /** Backlog: start filtered by this tag (Settings → Tags "Show in backlog"). */
  tag?: string;
  /** Completed: start filtered to games you played with this person (the Dashboard's "Who you play with"). */
  with?: string;
  /** Now playing: the playthrough whose editor is open. */
  open?: number;
  /** Starts something at once (the app icon's shortcuts): `log` opens Log time. */
  do?: LaunchAction;
}

// Loaders only start the requests (nothing is awaited): the page renders at once and its hooks share the same queries.
const rootRoute = createRootRoute({
  component: Shell,
  loader: () => prefetchShell(queryClient),
  validateSearch: (s: Record<string, unknown>): RootSearch => {
    const out: RootSearch = {};
    const n = Number(s.game);
    if (Number.isInteger(n) && n > 0) out.game = n;
    if (s.add === 1 || s.add === "1") out.add = 1;
    if (typeof s.addq === "string" && s.addq.trim() && s.addq.length <= 2000) out.addq = s.addq.trim();
    if (s.pick === 1 || s.pick === "1") out.pick = 1;
    if (typeof s.tag === "string" && s.tag.trim() && s.tag.length <= 64) out.tag = s.tag.trim();
    if (typeof s.with === "string" && s.with.trim() && s.with.length <= 64) out.with = s.with.trim();
    const o = Number(s.open);
    if (Number.isInteger(o) && o > 0) out.open = o;
    const action = launchAction(s.do);
    if (action) out.do = action;
    return out;
  },
});

const routeTree = rootRoute.addChildren([
  createRoute({ getParentRoute: () => rootRoute, path: "/", loader: () => prefetchDashboard(queryClient), component: DashboardPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/playing", loader: () => prefetchPlaying(queryClient), component: lazyRouteComponent(() => import("./pages/Playing.tsx"), "PlayingPage") }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/calendar",
    component: lazyRouteComponent(() => import("./pages/Calendar.tsx"), "CalendarPage"),
    validateSearch: (s: Record<string, unknown>): { view?: "month" | "week" | "day"; date?: string; show?: "releases" } => {
      const out: { view?: "month" | "week" | "day"; date?: string; show?: "releases" } = {};
      if (s.show === "releases") out.show = "releases";
      if (s.view === "month" || s.view === "week" || s.view === "day") out.view = s.view;
      if (typeof s.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.date) && !Number.isNaN(Date.parse(`${s.date}T00:00:00Z`))) out.date = s.date;
      return out;
    },
  }),
  createRoute({ getParentRoute: () => rootRoute, path: "/backlog", loader: () => prefetchBacklog(queryClient), component: lazyRouteComponent(() => import("./pages/Backlog.tsx"), "BacklogPage") }),
  createRoute({ getParentRoute: () => rootRoute, path: "/wishlist", loader: () => prefetchWishlist(queryClient), component: lazyRouteComponent(() => import("./pages/Wishlist.tsx"), "WishlistPage") }),
  createRoute({ getParentRoute: () => rootRoute, path: "/completed", loader: () => prefetchCompleted(queryClient), component: lazyRouteComponent(() => import("./pages/Completed.tsx"), "CompletedPage") }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/achievements",
    loader: () => prefetchAchievements(queryClient),
    component: lazyRouteComponent(() => import("./pages/Achievements.tsx"), "AchievementsPage"),
    /** `tab` = one | all; `gameId` = the game the One game tab shows (not `game`, which opens the drawer). */
    validateSearch: (s: Record<string, unknown>): { tab?: "one" | "all"; gameId?: number } => {
      const out: { tab?: "one" | "all"; gameId?: number } = {};
      if (s.tab === "one" || s.tab === "all") out.tab = s.tab;
      const n = Number(s.gameId);
      if (Number.isInteger(n) && n > 0) out.gameId = n;
      return out;
    },
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/lists",
    loader: () => prefetchLists(queryClient),
    component: lazyRouteComponent(() => import("./pages/Lists.tsx"), "ListsPage"),
    /** `list` = the list being shown; without it the overview. */
    validateSearch: (s: Record<string, unknown>): { list?: number } => {
      const n = Number(s.list);
      return Number.isInteger(n) && n > 0 ? { list: n } : {};
    },
  }),
  createRoute({ getParentRoute: () => rootRoute, path: "/lookup", loader: () => prefetchLookup(queryClient), component: lazyRouteComponent(() => import("./pages/Lookup.tsx"), "LookupPage") }),
  createRoute({ getParentRoute: () => rootRoute, path: "/settings", loader: () => prefetchSettings(queryClient), component: lazyRouteComponent(() => import("./pages/Settings.tsx"), "SettingsPage") }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/wrapped", loader: () => prefetchWrapped(queryClient),
    component: lazyRouteComponent(() => import("./pages/Wrapped.tsx"), "WrappedPage"),
    validateSearch: (s: Record<string, unknown>): { year?: number } => {
      const y = Number(s.year);
      return Number.isInteger(y) && y >= 1970 && y <= 2100 ? { year: y } : {};
    },
  }),
  createRoute({ getParentRoute: () => rootRoute, path: "/share", component: lazyRouteComponent(() => import("./pages/Share.tsx"), "SharePage") }),
  createRoute({ getParentRoute: () => rootRoute, path: "/activity", component: lazyRouteComponent(() => import("./pages/Activity.tsx"), "ActivityPage") }),
  createRoute({ getParentRoute: () => rootRoute, path: "/data-check", component: lazyRouteComponent(() => import("./pages/DataCheck.tsx"), "DataCheckPage") }),
  createRoute({ getParentRoute: () => rootRoute, path: "/whats-new", component: lazyRouteComponent(() => import("./pages/WhatsNew.tsx"), "WhatsNewPage") }),
]);

export const router = createRouter({ routeTree, basepath: BASE || "/", defaultPreload: "intent", scrollRestoration: true, defaultViewTransition: true });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

/** Open a game's drawer from anywhere. The function is stable, so rows and columns that use it don't re-render when the URL changes. */
export function useOpenGame() {
  const navigate = useNavigate();
  return useCallback((id: number) => void navigate({ to: ".", search: (prev: Record<string, unknown>) => ({ ...prev, game: id }) } as never), [navigate]);
}

/** Close the game drawer. Stable. */
export function useCloseGame() {
  const navigate = useNavigate();
  return useCallback(
    () =>
      void navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => {
          const { game: _g, ...rest } = prev;
          return rest;
        },
      } as never),
    [navigate],
  );
}

/** The open game's id (`?game=`) or null. Only re-renders when the id changes, not on other search changes. */
export function useDrawerGameId(): number | null {
  return useSearch({ strict: false, select: (s: Record<string, unknown>) => (s as RootSearch).game ?? null } as never) as number | null;
}

/**
 * Open/close the game drawer from anywhere. The returned object is memoized: it only changes when the open game does,
 * so it is safe in dependency arrays and memoized rows. Prefer `useOpenGame()` where only `open` is needed.
 */
export function useGameDrawer() {
  const gameId = useDrawerGameId();
  const open = useOpenGame();
  const close = useCloseGame();
  return useMemo(() => ({ gameId, open, close }), [gameId, open, close]);
}
