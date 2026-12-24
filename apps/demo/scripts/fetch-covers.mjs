#!/usr/bin/env node
/**
 * One-off, run by hand (not in CI): downloads Steam cover images for the demo's games so the demo can ship them
 * as static files. Reads apps/demo/seed/demo-seed.json and catalogue.json, writes apps/demo/public/covers/<slug>/<kind>.jpg
 * and apps/demo/public/covers/manifest.json ({ title: { appId, slug, kinds } }). Games already in the manifest with their
 * files on disk are kept as they are (pass --force to download everything again); games no longer in either file are removed.
 * The seed's games come first in the manifest (a demo game's artVersion is its position there, so theirs must not move);
 * the catalogue's games, which only need a header, follow.
 *
 *   node apps/demo/scripts/fetch-covers.mjs [--force]
 *
 * Kinds are the ones the real app shows: "header" (460x215 store header) and "hero" (library hero, shrunk to 960 wide with
 * ffmpeg when it is installed, otherwise kept as downloaded). Games Steam doesn't know keep their initials tile.
 * Cover images are the property of their publishers, shown via Steam. Only game titles and app ids are sent; one request at a time.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SEED = resolve(here, "../seed/demo-seed.json");
const CATALOGUE = resolve(here, "../seed/catalogue.json");
const OUT = resolve(here, "../public/covers");
const UA = "GameTracker/1.0 (self-hosted game tracker)";
const DELAY_MS = 400;

/** Exact title -> Steam app id, for titles the search gets wrong. null = not on Steam (keeps initials). */
const OVERRIDES = {
  // Steam lists these under a longer edition name, so the exact-title search misses them.
  "Disco Elysium": 632470, // The Final Cut
  "Sekiro: Shadows Die Twice": 814380, // GOTY Edition
  "God of War Ragnarök": 2322010,
  "Ghost of Tsushima": 2215430, // Director's Cut
  "Control": 870780, // Ultimate Edition
  "The Witcher 3: Wild Hunt": 292030,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => s.toLowerCase().replace(/[™®©]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// Folder names stay ASCII ("Ragnarök" -> "ragnarok"), so they survive every file system and URL unchanged.
const slugOf = (t) => norm(t.normalize("NFD").replace(/\p{M}/gu, "")).replace(/ /g, "-");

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

async function download(url) {
  const res = await get(url);
  if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("image/")) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  return bytes.length > 500 ? bytes : null;
}

/** The store's own record of an app: its name (to check a hand-picked id) and where its pictures are. */
async function storeItem(appId) {
  const input = { ids: [{ appid: appId }], context: { country_code: "GB", language: "english" }, data_request: { include_assets: true } };
  const res = await get(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`);
  if (!res.ok) return null;
  return (await res.json()).response?.store_items?.[0] ?? null;
}

async function image(appId, kind, item) {
  // The store record names the current picture (under a hashed path); the plain paths can still serve a pre-release one.
  const assets = item?.assets;
  const name = assets?.[{ header: "header", hero: "library_hero" }[kind]];
  if (name && assets.asset_url_format) {
    const bytes = await download(`https://shared.akamai.steamstatic.com/store_item_assets/${assets.asset_url_format.replace("${FILENAME}", name)}`);
    if (bytes) return bytes;
  }
  const file = { header: "header.jpg", hero: "library_hero.jpg" }[kind];
  for (const base of [`https://cdn.akamai.steamstatic.com/steam/apps/${appId}`, `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}`]) {
    const bytes = await download(`${base}/${file}`);
    if (bytes) return bytes;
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

const force = process.argv.includes("--force");
const seed = JSON.parse(readFileSync(SEED, "utf8"));
const titles = [...new Set([...seed.backlog, ...seed.nowPlaying, ...seed.completed].map((g) => g.title))].sort((a, b) => a.localeCompare(b));
const MANIFEST = resolve(OUT, "manifest.json");
const before = !force && existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : {};
mkdirSync(OUT, { recursive: true });

const listed = JSON.parse(readFileSync(CATALOGUE, "utf8")).games.filter((g) => g.appId);
const wanted = [
  ...titles.map((title) => ({ title, fixed: title in OVERRIDES ? OVERRIDES[title] : undefined, pictures: ["header", "hero"] })),
  ...listed.map((g) => ({ title: g.title, fixed: g.appId, pictures: ["header"] })),
];

const manifest = {};
for (const { title, fixed, pictures } of wanted) {
  const old = before[title];
  if (old && (fixed === undefined || fixed === old.appId) && old.kinds.every((k) => existsSync(resolve(OUT, old.slug, `${k}.jpg`)))) {
    manifest[title] = old;
    continue;
  }
  let appId;
  let matched;
  if (fixed !== undefined) appId = fixed;
  else {
    const hit = await findApp(title);
    appId = hit?.id ?? null;
    matched = hit ? hit.name : "(no exact match)";
  }
  if (appId == null) {
    console.log(`${title}  ->  not on Steam  ${matched ?? ""}`);
    continue;
  }
  const item = await storeItem(appId);
  // Printed for every hand-picked id, so a wrong one is easy to spot.
  console.log(`${title}  ->  ${appId}  ${matched ?? `(override: ${item?.name ?? "unknown to the store"})`}`);
  const slug = slugOf(title);
  const kinds = [];
  for (const kind of pictures) {
    let bytes = await image(appId, kind, item);
    if (!bytes) continue;
    if (kind === "hero") bytes = shrink(bytes, 960);
    mkdirSync(resolve(OUT, slug), { recursive: true });
    writeFileSync(resolve(OUT, slug, `${kind}.jpg`), bytes);
    kinds.push(kind);
  }
  if (kinds.length) manifest[title] = { appId, slug, kinds };
  else console.log("    no images");
}
const slugs = new Set(Object.values(manifest).map((e) => e.slug));
for (const d of readdirSync(OUT, { withFileTypes: true })) if (d.isDirectory() && !slugs.has(d.name)) rmSync(resolve(OUT, d.name), { recursive: true });
writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
const total = Object.values(manifest).flatMap((e) => e.kinds.map((k) => statSync(resolve(OUT, e.slug, `${k}.jpg`)).size)).reduce((a, b) => a + b, 0);
const missing = wanted.map((w) => w.title).filter((t) => !manifest[t]);
console.log(`\n${Object.keys(manifest).length}/${wanted.length} games with covers, ${(total / 1e6).toFixed(2)} MB`);
if (missing.length) console.log(`Without covers: ${missing.join(", ")}`);
