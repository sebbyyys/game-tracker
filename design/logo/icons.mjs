// Rasterises the D icon into apps/web/public PNGs, plus a 16/32 px check render.
import { chromium } from "../../node_modules/@playwright/test/index.mjs";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = dirname(fileURLToPath(import.meta.url));
const pub = join(dir, "../../apps/web/public");
const src = readFileSync(join(dir, "D-icon.svg"), "utf8");
const inner = (s) => s.match(/<g transform="[^"]*">([\s\S]*)<\/g>/)[1];
const g = (sc) => `<g transform="translate(32 32) scale(${sc}) translate(-32 -32)">${inner(src)}</g>`;
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${body}</svg>`;
const full = (sc) => svg(`<rect width="64" height="64" fill="#121212"/>${g(sc)}`);
const jobs = [
  ["icon-192.png", 192, src, true],
  ["icon-512.png", 512, src, true],
  ["icon-maskable-512.png", 512, full(0.7), false],
  ["apple-touch-icon.png", 180, full(0.74), false],
];
const b = await chromium.launch();
const p = await b.newPage();
for (const [name, px, s, alpha] of jobs) {
  await p.setViewportSize({ width: px, height: px });
  await p.setContent(`<body style="margin:0;background:transparent"><img src="data:image/svg+xml;base64,${Buffer.from(s).toString("base64")}" width="${px}" height="${px}" style="display:block">`);
  await p.screenshot({ path: join(pub, name), omitBackground: alpha });
}
// favicon check: 16 and 32 px on dark and light, shown at 4x with pixelated scaling
const fav = readFileSync(join(pub, "favicon.svg"), "utf8");
const uri = `data:image/svg+xml;base64,${Buffer.from(fav).toString("base64")}`;
const q = await b.newPage({ viewport: { width: 700, height: 200 }, deviceScaleFactor: 1 });
await q.setContent(`<body style="margin:0;display:flex"><div style="background:#0B0B0B;padding:20px 20px;display:flex;gap:20px;align-items:center"><img src="${uri}" width="16" height="16"><img src="${uri}" width="32" height="32"></div><div style="background:#F7F7F7;padding:20px;display:flex;gap:20px;align-items:center"><img src="${uri}" width="16" height="16"><img src="${uri}" width="32" height="32"></div></body>`);
await q.waitForTimeout(300);
const shot = await q.screenshot({ path: join(dir, "favicon-check-1x.png"), clip: { x: 0, y: 0, width: 190, height: 72 } });
const r = await b.newPage({ viewport: { width: 800, height: 300 } });
await r.setContent(`<body style="margin:0;background:#333"><img src="data:image/png;base64,${shot.toString("base64")}" style="image-rendering:pixelated;width:760px">`);
await r.waitForTimeout(300);
await r.screenshot({ path: join(dir, "favicon-check.png") });
await b.close();
