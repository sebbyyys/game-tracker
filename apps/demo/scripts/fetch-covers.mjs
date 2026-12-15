#!/usr/bin/env node
/**
 * One-off, run by hand (not in CI): downloads Steam cover images for the demo's games so the demo can ship them
 * as static files. Reads apps/demo/seed/demo-seed.json, writes apps/demo/public/covers/<slug>/<kind>.jpg and
 * apps/demo/public/covers/manifest.json ({ title: { appId, slug, kinds } }).
 *
 *   node apps/demo/scripts/fetch-covers.mjs
 *
 * Kinds are the ones the real app shows: "header" (460x215 store header) and "hero" (library hero, shrunk to 960 wide with
 * ffmpeg when it is installed, otherwise kept as downloaded). Games Steam doesn't know keep their initials tile.
 * Cover images are the property of their publishers, shown via Steam. Only game titles are sent; one request at a time.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SEED = resolve(here, "../seed/demo-seed.json");
const OUT = resolve(here, "../public/covers");
const UA = "GameTracker/1.0 (self-hosted game tracker)";
const DELAY_MS = 400;

/** Exact title -> Steam app id, for titles the search gets wrong. null = not on Steam (keeps initials). */
const OVERRIDES = {
  // Steam lists these under a longer edition name, so the exact-title search misses them.
  "Disco Elysium": 632470, // The Final Cut
  "Sekiro: Shadows Die Twice": 814380, // GOTY Edition
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => s.toLowerCase().replace(/[™®©]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const slugOf = (t) => norm(t).replace(/ /g, "-");

async function get(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow" });
  await sleep(DELAY_MS);
  return res;
}

async function findApp(title) {
  const res = await get(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&cc=gb&l=english`);
  if (!res.ok) return null;
  const items = ((await res.json()).items ?? []).filter((i) => i.type === "app");
  const want = norm(title);
  return items.find((i) => norm(i.name) === want) ?? null;
}

async function image(appId, file) {
  for (const base of [`https://cdn.akamai.steamstatic.com/steam/apps/${appId}`, `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}`]) {
    const res = await get(`${base}/${file}`);
    if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("image/")) continue;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > 500) return bytes;
  }
  return null;
}

function shrink(bytes, width) {
  try {
    return execFileSync("ffmpeg", ["-v", "error", "-i", "pipe:0", "-vf", `scale='min(${width},iw)':-2`, "-q:v", "6", "-f", "image2", "-c:v", "mjpeg", "pipe:1"], { input: bytes, maxBuffer: 64 << 20 });
  } catch {
    console.log("    (ffmpeg not available; keeping the original)");
    return bytes;
  }
}

const seed = JSON.parse(readFileSync(SEED, "utf8"));
const titles = [...new Set([...seed.backlog, ...seed.nowPlaying, ...seed.completed].map((g) => g.title))].sort((a, b) => a.localeCompare(b));
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const manifest = {};
let total = 0;
for (const title of titles) {
  let appId;
  let matched = "(override)";
  if (title in OVERRIDES) appId = OVERRIDES[title];
  else {
    const hit = await findApp(title);
    appId = hit?.id ?? null;
    matched = hit ? hit.name : "(no exact match)";
  }
  console.log(`${title}  ->  ${appId ?? "not on Steam"}  ${appId ? matched : ""}`);
  if (appId == null) continue;
  const slug = slugOf(title);
  const kinds = [];
  const files = { header: "header.jpg", hero: "library_hero.jpg" };
  for (const [kind, file] of Object.entries(files)) {
    let bytes = await image(appId, file);
    if (!bytes) continue;
    if (kind === "hero") bytes = shrink(bytes, 960);
    mkdirSync(resolve(OUT, slug), { recursive: true });
    writeFileSync(resolve(OUT, slug, `${kind}.jpg`), bytes);
    total += bytes.length;
    kinds.push(kind);
  }
  if (kinds.length) manifest[title] = { appId, slug, kinds };
  else console.log("    no images");
}
writeFileSync(resolve(OUT, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`\n${Object.keys(manifest).length}/${titles.length} games with covers, ${(total / 1e6).toFixed(2)} MB`);
