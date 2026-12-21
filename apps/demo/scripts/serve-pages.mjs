// Serves dist/ the way GitHub Pages does: under a subpath, with 404.html (status 404) for anything that isn't a file.
// Usage: node scripts/serve-pages.mjs [port] [base] [dir]
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const port = Number(process.argv[2] ?? process.env.PORT ?? 4173);
const base = (process.argv[3] ?? process.env.DEMO_BASE ?? "/game-tracker/").replace(/\/?$/, "/");
const dir = process.argv[4] ?? fileURLToPath(new URL("../dist", import.meta.url));
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".wasm": "application/wasm", ".data": "application/octet-stream" };

const send = (res, status, type, body) => {
  res.writeHead(status, { "content-type": type, "cache-control": "no-cache" });
  res.end(body);
};

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (path === "/") return void (res.writeHead(302, { location: base }), res.end());
  if (!path.startsWith(base)) return send(res, 404, "text/plain", "Not found");
  const rel = normalize(path.slice(base.length)).replace(/^(\.\.[/\\])+/, "") || "index.html";
  try {
    let file = join(dir, rel);
    if ((await stat(file)).isDirectory()) file = join(file, "index.html");
    send(res, 200, types[extname(file)] ?? "application/octet-stream", await readFile(file));
  } catch {
    send(res, 404, "text/html; charset=utf-8", await readFile(join(dir, "404.html")));
  }
}).listen(port, "127.0.0.1", () => console.log(`Serving ${dir} at http://127.0.0.1:${port}${base}`));
