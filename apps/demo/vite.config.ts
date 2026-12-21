import { cpSync, createReadStream, existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

const here = dirname(fileURLToPath(import.meta.url));
const shim = (name: string) => resolve(here, "src/shims", `${name}.ts`);

/**
 * The real server (apps/server/src) runs inside the demo's worker. Node-only modules it imports are swapped for
 * small stand-ins; none of them is reached on the code paths the demo leaves on.
 */
const NODE_SHIMS: Record<string, string> = {
  "node:fs/promises": shim("fs"),
  "node:module": shim("module"),
  "node:fs": shim("fs"),
  "node:path": shim("path"),
  "node:url": shim("url"),
  "node:util": shim("util"),
  "node:zlib": shim("zlib"),
  "node:async_hooks": shim("async_hooks"),
  "node:crypto": shim("crypto"),
  "node:dns/promises": shim("dns"),
  "node:net": shim("net"),
  pg: shim("empty"),
  "drizzle-orm/node-postgres": shim("empty"),
  "drizzle-orm/node-postgres/migrator": shim("empty"),
  "drizzle-orm/pglite/migrator": shim("empty"),
  "read-excel-file/node": shim("empty"),
  "write-excel-file/node": shim("empty"),
};

/** Site base: the demo lives at https://<user>.github.io/game-tracker/. Override with DEMO_BASE or `--base`. */
const BASE = process.env.DEMO_BASE ?? "/game-tracker/";

/** Gives index.html the same <base> and meta tags the real server injects, from the build's base path. */
function injectBase(): Plugin {
  let base = "/";
  return {
    name: "gt-demo-base",
    configResolved: (cfg) => void (base = cfg.base),
    transformIndexHtml: {
      order: "pre",
      handler: () => [
        { tag: "base", attrs: { href: base }, injectTo: "head-prepend" },
        { tag: "meta", attrs: { name: "gt-base", content: base.replace(/\/+$/, "") }, injectTo: "head-prepend" },
        { tag: "meta", attrs: { name: "gt-auth", content: "none" }, injectTo: "head-prepend" },
      ],
    },
  };
}

/**
 * Tailwind only scans class names under the project root, and the UI's sources live in apps/web.
 * Point it there without touching the web app's stylesheet.
 */
function scanWebSources(): Plugin {
  return {
    name: "gt-demo-tailwind-source",
    enforce: "pre",
    transform(code, id) {
      return id.split("?")[0]!.endsWith("/apps/web/src/styles/index.css") ? `${code}\n@source "../";\n` : null;
    },
  };
}

/**
 * The demo has no service worker or install manifest. GitHub Pages answers a deep link with 404.html and status 404, so 404.html
 * is a tiny page that sends the visitor to <base>?/<path> (the "spa-github-pages" trick) and index.html puts the path back
 * with history.replaceState before the app starts. The app itself is never served with a 404 status.
 */
function pagesOutput(): Plugin {
  let out = "";
  let base = "/";
  return {
    name: "gt-demo-pages",
    apply: "build",
    configResolved: (cfg) => void ((out = resolve(cfg.root, cfg.build.outDir)), (base = cfg.base.replace(/\/?$/, "/"))),
    closeBundle() {
      if (!existsSync(out)) return; // the build failed: let its own error show
      for (const f of ["sw.js", "manifest.webmanifest"]) rmSync(resolve(out, f), { force: true });
      const to = JSON.stringify(base);
      writeFileSync(
        resolve(out, "404.html"),
        `<!doctype html>
<html lang="en-GB">
  <head>
    <meta charset="utf-8" />
    <title>Game Tracker demo</title>
    <script>
      (function (l, base) {
        var rest = l.pathname.indexOf(base) === 0 ? l.pathname.slice(base.length) : l.pathname.replace(/^\\//, "");
        l.replace(l.origin + base + "?/" + rest.replace(/&/g, "~and~") + (l.search ? "&" + l.search.slice(1).replace(/&/g, "~and~") : "") + l.hash);
      })(location, ${to});
    </script>
  </head>
  <body><noscript><a href=${to}>Open the Game Tracker demo</a></noscript></body>
</html>
`,
      );
    },
  };
}

/** Bundled pictures (apps/demo/public: game covers and the demo's own icons): copied into the build, and served under the base in dev. */
function pictures(): Plugin {
  const types: Record<string, string> = { ".jpg": "image/jpeg", ".svg": "image/svg+xml" };
  const folders = ["covers", "art"];
  let base = "/";
  let out = "";
  return {
    name: "gt-demo-pictures",
    configResolved: (cfg) => void ((base = cfg.base), (out = resolve(cfg.root, cfg.build.outDir))),
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = decodeURIComponent((req.url ?? "").split("?")[0]!);
        const rest = path.startsWith(base) ? path.slice(base.length) : "";
        const file = resolve(here, "public", rest);
        const type = types[extname(file)];
        if (!type || !folders.some((f) => file.startsWith(resolve(here, "public", f))) || !existsSync(file)) return next();
        res.setHeader("content-type", type);
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      if (!out || !existsSync(out)) return;
      for (const f of folders) cpSync(resolve(here, "public", f), resolve(out, f), { recursive: true, filter: (src) => !src.endsWith("manifest.json") });
    },
  };
}

const nm = (...pkgs: string[]) => new RegExp(`node_modules[\\\\/](?:\\.pnpm[\\\\/][^\\\\/]+[\\\\/]node_modules[\\\\/])?(?:${pkgs.join("|")})[\\\\/]`);

export default defineConfig({
  base: BASE,
  plugins: [scanWebSources(), react(), tailwind(), injectBase(), pagesOutput(), pictures()],
  publicDir: resolve(here, "../web/public"),
  resolve: { alias: NODE_SHIMS },
  optimizeDeps: { exclude: ["@electric-sql/pglite"] },
  worker: { format: "es" },
  server: { port: 5174, fs: { allow: [resolve(here, "../..")] } },
  build: {
    outDir: "dist",
    assetsDir: "assets",
    sourcemap: false,
    target: "es2022",
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: nm("react", "react-dom", "scheduler"), priority: 30 },
            { name: "tanstack", test: nm("@tanstack[\\\\/][\\w-]+"), priority: 20 },
            { name: "icons", test: nm("lucide-react"), priority: 15 },
            { name: "d3", test: nm("d3-[\\w-]+", "internmap"), priority: 10 },
          ],
        },
      },
    },
  },
});
