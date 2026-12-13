// Bundles the server (and the @gt/core workspace package, which ships as TypeScript source) into dist/.
// npm dependencies stay external and come from `pnpm deploy --prod` in the Docker image.
import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const pkg = JSON.parse(await readFile(new URL("./package.json", import.meta.url), "utf8"));
// PGlite (in-process Postgres for tests/dev) is optional at runtime and never bundled.
const external = [...Object.keys(pkg.dependencies ?? {}).filter((d) => !d.startsWith("@gt/")), "@electric-sql/pglite"];

await rm("dist", { recursive: true, force: true });
await build({
  entryPoints: { main: "src/main.ts", cli: "src/cli.ts" },
  outdir: "dist",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  sourcemap: "linked",
  external: [...external, ...external.map((d) => `${d}/*`)],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "info",
});

// Migrations, healthcheck, offline API-docs bundle, and the web UI build.
await cp("drizzle", "dist/drizzle", { recursive: true });
await writeFile(
  "dist/healthcheck.mjs",
  `const port = process.env.PORT || 8080; const base = (process.env.BASE_PATH || "").replace(/\\/+$/, "");
fetch(\`http://127.0.0.1:\${port}\${base}/healthz\`).then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1));\n`,
);
try {
  const require = createRequire(import.meta.url);
  // The package's "exports" hide package.json and dist/browser, so resolve the entry and walk up to the package root.
  let scalarPkg = dirname(require.resolve("@scalar/api-reference"));
  while (!existsSync(join(scalarPkg, "package.json"))) scalarPkg = dirname(scalarPkg);
  const standalone = ["dist/browser/standalone.js", "dist/browser/standalone.min.js"].map((f) => join(scalarPkg, f)).find((f) => existsSync(f));
  if (standalone) {
    await mkdir("dist/vendor", { recursive: true });
    await cp(standalone, "dist/vendor/scalar.js");
  }
} catch {
  console.warn("@scalar/api-reference not installed; /api/docs will be unavailable in this build.");
}
if (existsSync("../web/dist/index.html")) await cp("../web/dist", "dist/public", { recursive: true });
else console.warn("apps/web/dist not found; build the web app first to include the UI.");
