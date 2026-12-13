import { createRootRoute, createRoute, createRouter, useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback } from "react";
import { Shell } from "./components/Shell.tsx";
import { BASE } from "./lib/api.ts";
import { DashboardPage } from "./pages/Dashboard.tsx";
import { PlayingPage } from "./pages/Playing.tsx";
import { BacklogPage } from "./pages/Backlog.tsx";
import { CompletedPage } from "./pages/Completed.tsx";
import { AchievementsPage } from "./pages/Achievements.tsx";
import { LookupPage } from "./pages/Lookup.tsx";
import { SettingsPage } from "./pages/Settings.tsx";
import { WrappedPage } from "./pages/Wrapped.tsx";
import { ActivityPage } from "./pages/Activity.tsx";

/** `?game=<id>` opens the game drawer over whichever section is showing, so any game anywhere is one click from its details. */
export interface RootSearch {
  /** Opens the game drawer over any page. */
  game?: number;
  /** Opens the Add game dialog on the Backlog (used by the command palette). */
  add?: 1;
  /** Opens the Pick for tonight dialog (command palette). */
  pick?: 1;
  /** Backlog: start filtered by this tag (Settings → Tags "Show in backlog"). */
  tag?: string;
}

const rootRoute = createRootRoute({
  component: Shell,
  validateSearch: (s: Record<string, unknown>): RootSearch => {
    const out: RootSearch = {};
    const n = Number(s.game);
    if (Number.isInteger(n) && n > 0) out.game = n;
    if (s.add === 1 || s.add === "1") out.add = 1;
    if (s.pick === 1 || s.pick === "1") out.pick = 1;
    if (typeof s.tag === "string" && s.tag.trim() && s.tag.length <= 64) out.tag = s.tag.trim();
    return out;
  },
});

const routeTree = rootRoute.addChildren([
  createRoute({ getParentRoute: () => rootRoute, path: "/", component: DashboardPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/playing", component: PlayingPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/backlog", component: BacklogPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/completed", component: CompletedPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/achievements", component: AchievementsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/lookup", component: LookupPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/settings", component: SettingsPage }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/wrapped",
    component: WrappedPage,
    validateSearch: (s: Record<string, unknown>): { year?: number } => {
      const y = Number(s.year);
      return Number.isInteger(y) && y >= 1970 && y <= 2100 ? { year: y } : {};
    },
  }),
  createRoute({ getParentRoute: () => rootRoute, path: "/activity", component: ActivityPage }),
]);

export const router = createRouter({ routeTree, basepath: BASE || "/", defaultPreload: "intent", scrollRestoration: true });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

/** Open/close the game drawer from anywhere. */
export function useGameDrawer() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as RootSearch;
  const open = useCallback(
    (id: number) => void navigate({ to: ".", search: (prev: Record<string, unknown>) => ({ ...prev, game: id }) } as never),
    [navigate],
  );
  const close = useCallback(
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
  return { gameId: search.game ?? null, open, close };
}
