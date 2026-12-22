/*
 * Game Tracker service worker: makes the app installable and lets it open without a connection.
 * - Caches the app shell only (the page and its hashed assets). API data is never cached here,
 *   so numbers are always live; offline, the app opens and says it can't reach the server.
 * - Scope is the folder this file is served from, so it works on a subdomain or under BASE_PATH.
 * - The build lists every hashed JS/CSS/font file in precache-manifest.json; install downloads the ones not
 *   cached yet, so after the first visit every page (and the offline shell) opens without the network.
 * - The server replaces the version below on each release; a new version drops the old caches.
 */
const VERSION = "__GT_VERSION__";
const SHELL = `gt-shell-${VERSION}`;
// Hashed files never change, so this cache outlives releases; each install drops entries the new build no longer lists.
const ASSETS = "gt-assets";
const BASE = new URL("./", self.location.href).pathname; // e.g. "/" or "/games/"
const PRECACHE = ["./", "./favicon.svg", "./boot.js", "./manifest.webmanifest", "./icon-192.png"];

/** Downloads the build's hashed files into ASSETS. Best effort: a failure only means they are fetched on first use. */
async function precacheAssets() {
  try {
    const res = await fetch("./precache-manifest.json", { cache: "reload" });
    if (!res.ok) return;
    const files = (await res.json()).filter((f) => typeof f === "string" && f.startsWith("assets/"));
    const cache = await caches.open(ASSETS);
    const wanted = new Set(files.map((f) => new URL(f, self.location.href).href));
    await Promise.allSettled(
      [...wanted].map(async (url) => {
        if (await cache.match(url)) return;
        const r = await fetch(url);
        if (r.ok) await cache.put(url, r);
      }),
    );
    for (const req of await cache.keys()) if (!wanted.has(req.url)) await cache.delete(req);
  } catch {
    /* offline or server restarting: skip */
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(PRECACHE))
      .then(precacheAssets)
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
          // Only a page is the shell: opening a file such as gt-launchers.py must not replace it.
          if (res.ok && res.headers.get("content-type")?.includes("text/html")) {
            const copy = res.clone();
            caches.open(SHELL).then((c) => c.put("./", copy));
          }
          return res;
        })
        .catch(async () => (await caches.match("./", { cacheName: SHELL })) ?? Response.error()),
    );
    return;
  }

  // Other static files (icons, boot.js): network first, cache as fallback.
  event.respondWith(fetch(req).catch(async () => (await caches.match(req)) ?? Response.error()));
});
