#!/usr/bin/env node
/**
 * One-off, run by hand (not in CI): fills in Steam's public facts for the games in apps/demo/seed/catalogue.json, the
 * ones the demo can "look up". Title, summary (our own words) and lengths (approximate) are written by hand in that file;
 * this adds appId, release date, developers, genres, Metacritic score, DLC and early access marks, the Steam Deck rating
 * and the ProtonDB tier, read the same way the real app reads them. A fact Steam doesn't give is left out, never guessed.
 * It also records the store's release day of the seed's games (`seedDates`), which demo-seed.json doesn't carry.
 *
 *   node apps/demo/scripts/fetch-catalogue.mjs [--force]
 *
 * Only game titles and app ids are sent; one request at a time.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDeck, parseTier } from "../../server/src/enrich/compat.ts";
import { genreList, nameList, parseSteamDate, steamExtras } from "../../server/src/enrich/details.ts";

const here = dirname(fileURLToPath(import.meta.url));
const FILE = resolve(here, "../seed/catalogue.json");
const SEED = resolve(here, "../seed/demo-seed.json");
const COVERS = resolve(here, "../public/covers/manifest.json");
const UA = "GameTracker/1.0 (self-hosted game tracker)";
const DELAY_MS = 1500;

/** Exact title -> Steam app id, for titles the search gets wrong or Steam lists under a longer name. */
const OVERRIDES = {
  Spiritfarer: 972660,
  "Sea of Stars": 1244090,
  "Divinity: Original Sin 2": 435150,
  "BioShock Infinite": 8870,
  "The Elder Scrolls V: Skyrim Special Edition": 489830,
  "DOOM (2016)": 379720,
  "Elden Ring: Shadow of the Erdtree": 2778580,
  "Cyberpunk 2077: Phantom Liberty": 2138330,
  "The Witcher 3: Wild Hunt - Blood and Wine": 378648,
  "Mass Effect Legendary Edition": 1328670,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => s.toLowerCase().replace(/[™®©]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

async function json(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow" });
  await sleep(DELAY_MS);
  if (res.status === 429 || res.status >= 500) throw new Error(`${new URL(url).host} answered ${res.status}; try again later`);
  return res.ok ? res.json() : null;
}

async function findApp(title) {
  const body = await json(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&cc=gb&l=english`);
  const want = norm(title);
  return (body?.items ?? []).find((i) => i.type === "app" && norm(i.name) === want)?.id ?? null;
}

async function appData(appId) {
  const body = await json(`https://store.steampowered.com/api/appdetails?appids=${appId}&cc=GB&l=english`);
  const entry = body?.[String(appId)];
  return entry?.success ? entry.data : null;
}

/** Everything but the hand-written fields, in a fixed order, without empty ones. */
async function factsFor(appId, d) {
  const date = parseSteamDate(d.release_date?.date);
  const coming = !!d.release_date?.coming_soon;
  const extras = steamExtras(d);
  const deck = parseDeck(await json(`https://store.steampowered.com/saleaction/ajaxgetdeckappcompatibilityreport?nAppID=${appId}`));
  const tier = parseTier(await json(`https://www.protondb.com/api/v1/reports/summaries/${appId}.json`));
  const genres = genreList((d.genres ?? []).map((g) => g.description ?? ""));
  const developers = nameList(d.developers);
  const out = {
    appId,
    releaseYear: date && !(coming && !date.date) ? date.year : null,
    releaseDate: date?.date ?? null,
    releaseNote: extras.releaseNote,
    comingSoon: coming || null,
    developers: developers.length ? developers : null,
    genres: genres.length ? genres : null,
    criticScore: d.metacritic?.score ?? null,
    isDlc: d.type === "dlc" || null,
    earlyAccess: extras.earlyAccess || null,
    ongoingHint: extras.ongoingHint,
    deckStatus: deck === "unknown" ? null : deck,
    protondbTier: tier === "pending" ? null : tier,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v != null));
}

const HAND = ["title", "summary", "hltbMainMin", "hltbExtraMin", "hltbCompletionistMin"];
const force = process.argv.includes("--force");
const file = JSON.parse(readFileSync(FILE, "utf8"));
const save = () => writeFileSync(FILE, `${JSON.stringify(file, null, 2)}\n`);

for (const [i, game] of file.games.entries()) {
  if (game.appId && !force) continue;
  const appId = OVERRIDES[game.title] ?? (await findApp(game.title));
  const d = appId ? await appData(appId) : null;
  if (!d) {
    console.log(`${game.title}  ->  NOT FOUND (${appId ?? "no exact match"})`);
    continue;
  }
  // The store's own name is printed, so a wrong id is easy to spot.
  console.log(`${game.title}  ->  ${appId}  ${d.name}${d.release_date?.coming_soon ? `  (coming soon: ${d.release_date.date})` : ""}`);
  const hand = Object.fromEntries(HAND.filter((k) => game[k] != null).map((k) => [k, game[k]]));
  file.games[i] = { ...hand, ...(await factsFor(appId, d)) };
  save();
}

// The seed's own games: only the store's release day, and only when it is the year the seed gives (not a later port).
const seed = JSON.parse(readFileSync(SEED, "utf8"));
const covers = JSON.parse(readFileSync(COVERS, "utf8"));
file.seedDates ??= {};
const done = new Set();
for (const g of [...seed.backlog, ...seed.nowPlaying, ...seed.completed]) {
  if (done.has(g.title)) continue;
  done.add(g.title);
  const appId = covers[g.title]?.appId;
  if (!appId || seed.demoExtras?.[g.title]?.releaseDate || (g.title in file.seedDates && !force)) continue;
  const d = await appData(appId);
  const date = d && !d.release_date?.coming_soon ? parseSteamDate(d.release_date?.date)?.date : null;
  const keep = date && g.releaseYear === Number(date.slice(0, 4));
  console.log(`seed ${g.title}  ->  ${date ?? "no day"}${keep ? "" : "  (left out)"}`);
  file.seedDates[g.title] = keep ? date : null;
  save();
}
save();
console.log(`\n${file.games.filter((g) => g.appId).length}/${file.games.length} catalogue games have facts`);
