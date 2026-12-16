import { copyFileSync, cpSync, createReadStream, existsSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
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

/** The demo has no service worker or install manifest, and GitHub Pages serves 404.html for deep links. */
function pagesOutput(): Plugin {
  let out = "";
  return {
    name: "gt-demo-pages",
    apply: "build",
    configResolved: (cfg) => void (out = resolve(cfg.root, cfg.build.outDir)),
    closeBundle() {
      for (const f of ["sw.js", "manifest.webmanifest"]) rmSync(resolve(out, f), { force: true });
      copyFileSync(resolve(out, "index.html"), resolve(out, "404.html"));
    },
  };
}

/** Bundled cover images (apps/demo/public/covers): copied into the build, and served under <base>covers/ in dev. */
function covers(): Plugin {
  const dir = resolve(here, "public/covers");
  let base = "/";
  let out = "";
  return {
    name: "gt-demo-covers",
    configResolved: (cfg) => void ((base = cfg.base), (out = resolve(cfg.root, cfg.build.outDir))),
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = decodeURIComponent((req.url ?? "").split("?")[0]!);
        const file = path.startsWith(`${base}covers/`) ? resolve(dir, path.slice(`${base}covers/`.length)) : "";
        if (!file.startsWith(dir) || !existsSync(file) || !/\.jpg$/.test(file)) return next();
        res.setHeader("content-type", "image/jpeg");
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      if (out && existsSync(out) && existsSync(dir)) cpSync(dir, resolve(out, "covers"), { recursive: true, filter: (src) => !src.endsWith("manifest.json") });
    },
  };
}

const nm = (...pkgs: string[]) => new RegExp(`node_modules[\\\\/](?:\\.pnpm[\\\\/][^\\\\/]+[\\\\/]node_modules[\\\\/])?(?:${pkgs.join("|")})[\\\\/]`);

export default defineConfig({
  base: BASE,
  plugins: [scanWebSources(), react(), tailwind(), injectBase(), pagesOutput(), covers()],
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
