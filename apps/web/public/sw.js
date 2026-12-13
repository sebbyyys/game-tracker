/*
 * Game Tracker service worker: makes the app installable and lets it open without a connection.
 * - Caches the app shell only (the page and its hashed assets). API data is never cached here,
 *   so numbers are always live; offline, the app opens and says it can't reach the server.
 * - Scope is the folder this file is served from, so it works on a subdomain or under BASE_PATH.
 * - The server replaces the version below on each release; a new version drops the old caches.
 */
const VERSION = "__GT_VERSION__";
const SHELL = `gt-shell-${VERSION}`;
const ASSETS = `gt-assets-${VERSION}`;
const BASE = new URL("./", self.location.href).pathname; // e.g. "/" or "/games/"
const PRECACHE = ["./", "./favicon.svg", "./boot.js", "./manifest.webmanifest", "./icon-192.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith("gt-") && n !== SHELL && n !== ASSETS).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;
  const path = url.pathname.slice(BASE.length - 1); // "/api/…", "/assets/…", "/playing"
  if (path.startsWith("/api/") || path === "/healthz") return; // always live

  // Hashed build files never change: cache first.
  if (path.startsWith("/assets/")) {
    event.respondWith(
      caches.open(ASSETS).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  // Pages: network first (always the latest release), the cached shell when offline.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) caches.open(SHELL).then((c) => c.put("./", res.clone()));
          return res;
        })
        .catch(async () => (await caches.match("./", { cacheName: SHELL })) ?? Response.error()),
    );
    return;
  }

  // Other static files (icons, boot.js): network first, cache as fallback.
  event.respondWith(fetch(req).catch(async () => (await caches.match(req)) ?? Response.error()));
});
