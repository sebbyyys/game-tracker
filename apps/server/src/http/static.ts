import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants as zc, gzipSync } from "node:zlib";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Context, Hono } from "hono";
import { pickEncoding } from "./compress.ts";

/** Serves the built web UI (index.html with the base path injected, sw.js, hashed assets) and the SPA fallback. */
export function serveWebApp(app: Hono, { staticDir, base, version, authMode }: { staticDir: string; base: string; version: string; authMode?: "password" | "none" }) {
  // index.html gets the base path injected so the SPA works on a subpath; it is never cached.
  const indexHtml = readFileSync(join(staticDir, "index.html"), "utf8").replace(
    "<head>",
    // No inline script: the CSP is script-src 'self'. The SPA reads the base path from this meta tag.
    `<head><base href="${base}/"><meta name="gt-base" content="${base.replace(/"/g, "&quot;")}">${authMode ? `<meta name="gt-auth" content="${authMode}">` : ""}`,
  );
  // Compressed once at startup (the page is small and the same for everyone); validated with an ETag.
  const indexBuf = Buffer.from(indexHtml);
  const indexTag = `"${createHash("sha1").update(indexBuf).digest("base64url").slice(0, 22)}"`;
  const indexVariants = {
    br: brotliCompressSync(indexBuf, { params: { [zc.BROTLI_PARAM_QUALITY]: 11 } }),
    gzip: gzipSync(indexBuf, { level: 9 }),
  };
  const sendIndex = (c: Context) => {
    c.header("cache-control", "no-cache");
    c.header("etag", indexTag);
    c.header("vary", "Accept-Encoding");
    c.header("content-type", "text/html; charset=UTF-8");
    const inm = c.req.header("if-none-match");
    if (inm && inm.split(",").some((t) => t.trim().replace(/^W\//, "") === indexTag)) return c.body(null, 304);
    const enc = pickEncoding(c.req.header("accept-encoding"));
    if (!enc) return c.body(indexBuf);
    c.header("content-encoding", enc);
    return c.body(indexVariants[enc]);
  };
  // Served here (not by serveStatic) so the base path is always injected.
  app.get(`${base}/`, sendIndex);
  app.get(`${base}/index.html`, sendIndex);
  // The service worker carries the release version (a new release drops old caches) and is never cached itself.
  const swPath = join(staticDir, "sw.js");
  if (existsSync(swPath)) {
    const sw = readFileSync(swPath, "utf8").replace("__GT_VERSION__", `${version}-${Date.now().toString(36)}`);
    app.get(`${base}/sw.js`, (c) => {
      c.header("cache-control", "no-cache");
      c.header("content-type", "text/javascript; charset=utf-8");
      return c.body(sw);
    });
  }
  app.use(
    `${base}/assets/*`,
    serveStatic({
      root: staticDir,
      rewriteRequestPath: (p) => p.slice(base.length),
      precompressed: true, // the build writes .br and .gz next to each text file
      onFound: (_p, c) => c.header("cache-control", "public, max-age=31536000, immutable"),
    }),
  );
  // A hashed file that no longer exists (a stale tab after a deploy) must be a 404, never the SPA's HTML.
  app.all(`${base}/assets/*`, (c) => {
    c.header("cache-control", "no-store");
    return c.text("Not found", 404);
  });
  app.use(`${base}/*`, serveStatic({ root: staticDir, precompressed: true, rewriteRequestPath: (p) => p.slice(base.length) || "/" }));
  // SPA fallback for client-side routes (anything that isn't /api or a file).
  app.get(`${base}/*`, (c) => (c.req.path.startsWith(`${base}/api/`) ? c.notFound() : sendIndex(c)));
  if (base) app.get("/", (c) => c.redirect(`${base}/`));
}
