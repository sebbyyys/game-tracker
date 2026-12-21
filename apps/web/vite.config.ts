import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { brotliCompressSync, constants as z, gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

/** Text formats worth compressing (images and fonts are already compressed). */
const COMPRESSIBLE = /\.(?:js|css|svg|html|webmanifest|json)$/;
/** Files the service worker precaches on install: everything hashed the app needs to run offline. */
const PRECACHE = /\.(?:js|css|woff2)$/;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/**
 * After the build: writes `precache-manifest.json` (the hashed JS/CSS/fonts for the service worker) and a
 * brotli (q11) and gzip (level 9) copy of every text asset, which the server sends when the client accepts them.
 */
function deliveryPlugin(): Plugin {
  let outDir = "";
  return {
    name: "gt-delivery",
    apply: "build",
    enforce: "post",
    configResolved(cfg) {
      outDir = resolve(cfg.root, cfg.build.outDir);
    },
    // Hashed font names change every build, so the preload tags have to be generated from the bundle.
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const fonts = Object.keys(ctx.bundle ?? {}).filter((f) => /(?:schibsted-grotesk|archivo)[^/]*\.woff2$/.test(f));
        return fonts.map((f) => ({
          tag: "link",
          attrs: { rel: "preload", as: "font", type: "font/woff2", crossorigin: "", href: `./${f}` },
          injectTo: "head-prepend" as const,
        }));
      },
    },
    generateBundle(_o, bundle) {
      const files = Object.keys(bundle).filter((f) => PRECACHE.test(f)).sort();
      this.emitFile({ type: "asset", fileName: "precache-manifest.json", source: JSON.stringify(files) });
    },
    closeBundle() {
      if (!outDir) return;
      for (const file of walk(outDir)) {
        if (!COMPRESSIBLE.test(file)) continue;
        const raw = readFileSync(file);
        if (raw.length < 256) continue;
        const br = brotliCompressSync(raw, {
          params: { [z.BROTLI_PARAM_QUALITY]: 11, [z.BROTLI_PARAM_SIZE_HINT]: raw.length },
        });
        const gz = gzipSync(raw, { level: 9 });
        if (br.length < raw.length) writeFileSync(`${file}.br`, br);
        if (gz.length < raw.length) writeFileSync(`${file}.gz`, gz);
        console.log(`  compressed ${relative(outDir, file).split(sep).join("/")}: ${raw.length} -> br ${br.length}, gz ${gz.length}`);
      }
    },
  };
}

const nm = (...pkgs: string[]) => new RegExp(`node_modules[\\\\/](?:\\.pnpm[\\\\/][^\\\\/]+[\\\\/]node_modules[\\\\/])?(?:${pkgs.join("|")})[\\\\/]`);

// Relative base so the build works on a subdomain or under BASE_PATH (the server injects <base href>).
export default defineConfig({
  base: "./",
  plugins: [react(), tailwind(), deliveryPlugin()],
  build: {
    outDir: "dist",
    assetsDir: "assets",
    sourcemap: false,
    target: "es2022",
    rolldownOptions: {
      output: {
        // Vendor code in long-lived chunks; d3 only loads with the pages that draw charts.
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
  server: {
    port: 5173,
    // API_PORT lets a second dev stack run beside the first.
    proxy: { "/api": `http://127.0.0.1:${process.env.API_PORT ?? 8080}`, "/healthz": `http://127.0.0.1:${process.env.API_PORT ?? 8080}` },
  },
});
