import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Login } from "./components/Login.tsx";
import { onUnauthorized } from "./lib/api.ts";
import { readAuthHint, writeAuthHint } from "./lib/auth-hint.ts";
import { startWithCoverMorph } from "./lib/coverMorph.ts";
import { keys, queryClient, queryOptions, useAuthStatus } from "./lib/queries.ts";
import { router } from "./router.tsx";
import "./styles/index.css";

// Route changes use view transitions. When a navigation starts before the previous transition finished, the
// browser skips the old one and rejects its promises ("Transition was skipped"). That's expected, so swallow it
// instead of logging an unhandled rejection. Opening or closing the game window also morphs its cover here.
if (typeof document.startViewTransition === "function") {
  const start = document.startViewTransition.bind(document);
  document.startViewTransition = ((arg?: Parameters<typeof start>[0]) => {
    const t = startWithCoverMorph(start, arg, (router.latestLocation.search as { game?: unknown }).game);
    for (const p of [t.ready, t.finished, t.updateCallbackDone]) p.catch(() => {});
    return t;
  }) as typeof document.startViewTransition;
}

/**
 * The router renders at once; the sign-in check runs beside it. Only a visitor who might be signed out waits for it
 * (a blank page for the length of one tiny request, instead of a flash of the app): see lib/auth-hint.ts.
 * A 401 from any call still brings up the login.
 */
const initialHint = readAuthHint();

function App() {
  const auth = useAuthStatus();
  useEffect(() => onUnauthorized(() => void queryClient.invalidateQueries({ queryKey: keys.auth })), []);
  useEffect(() => {
    const a = auth.data;
    if (a) writeAuthHint(a.authMode === "none" ? "none" : a.signedIn ? "in" : "out");
  }, [auth.data]);
  if (auth.data?.authMode === "password" && !auth.data.signedIn) return <Login />;
  if (auth.isPending && initialHint !== "none" && initialHint !== "in") return null;
  return <RouterProvider router={router} />;
}

// Installable app + opens offline (app shell only; see public/sw.js). Production builds only, so dev never caches.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(new URL("sw.js", document.baseURI)).catch(() => {});
  });
}

// Start the sign-in check before React renders.
void queryClient.prefetchQuery(queryOptions.auth());

// Fetch the current page's chunk while the auth check is still in flight, instead of after it.
void router.preloadRoute({ to: router.latestLocation.pathname as never, search: router.latestLocation.search as never }).catch(() => {});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
