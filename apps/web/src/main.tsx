import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Login } from "./components/Login.tsx";
import { onUnauthorized } from "./lib/api.ts";
import { keys, queryClient, useAuthStatus } from "./lib/queries.ts";
import { router } from "./router.tsx";
import "./styles/index.css";

function App() {
  const auth = useAuthStatus();
  useEffect(() => onUnauthorized(() => void queryClient.invalidateQueries({ queryKey: keys.auth })), []);
  if (auth.isPending) return null;
  if (auth.data && auth.data.authMode === "password" && !auth.data.signedIn) return <Login />;
  return <RouterProvider router={router} />;
}

// Installable app + opens offline (app shell only; see public/sw.js). Production builds only, so dev never caches.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(new URL("sw.js", document.baseURI)).catch(() => {});
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
