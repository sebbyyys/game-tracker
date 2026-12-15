/**
 * SteamGridDB fallback for games Steam can't match (API v2, https://www.steamgriddb.com/api/v2).
 * Only game titles are sent. The key goes in an Authorization header to www.steamgriddb.com only, never to the
 * image CDN, and is never logged. Titles are matched with the same rules as Steam; art is stored under
 * DATA_DIR/art/sgdb/<sgdbGameId>/{hero,header,logo}.* and is linked to a game through art/sgdb/index.json.
 */
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ArtKind } from "@gt/core";
import { expandAbbreviations, pickBest, plainQuery, splitYearSuffix, type Candidate } from "./match.ts";
import { fetchImage, type ArtImage, type HttpClient } from "./sources.ts";

const API = "https://www.steamgriddb.com/api/v2";

/** The key was refused (HTTP 401/403). The enricher stops using the source until restart. */
export class SgdbAuthError extends Error {
  constructor() {
    super("SteamGridDB refused the API key.");
  }
}

interface Envelope<T> {
  success?: boolean;
  data?: T;
}
interface SgdbGame {
  id?: number;
  name?: string;
  release_date?: number | null;
}
interface SgdbImage {
  id?: number;
  score?: number;
  url?: string;
  width?: number;
  height?: number;
  mime?: string;
}

async function call<T>(http: HttpClient, key: string, pathAndQuery: string): Promise<T> {
  const res = await http.get(`${API}${pathAndQuery}`, "application/json", { authorization: `Bearer ${key}` });
  if (res.status === 401 || res.status === 403) {
    await res.body?.cancel();
    throw new SgdbAuthError();
  }
  if (res.status === 404) {
    await res.body?.cancel();
    return [] as unknown as T; // no grids/heroes for this game
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`www.steamgriddb.com answered ${res.status}.`);
  }
  const body = (await res.json()) as Envelope<T>;
  return (body.data ?? []) as T;
}

/** The SteamGridDB game for a title (same matching rules as Steam; the release year breaks ties), or null. */
export async function findSgdbGame(http: HttpClient, key: string, title: string, year: number | null, opts: { baseEdition?: boolean } = {}): Promise<{ id: number; name: string } | null> {
  const expanded = expandAbbreviations(title);
  const queries = [...new Set([title, expanded, plainQuery(title), plainQuery(expanded)].filter((q): q is string => !!q))];
  for (const q of queries) {
    const games = await call<SgdbGame[]>(http, key, `/search/autocomplete/${encodeURIComponent(q)}`);
    const candidates: Candidate<number>[] = (Array.isArray(games) ? games : [])
      .filter((g): g is { id: number; name: string; release_date?: number | null } => typeof g.id === "number" && typeof g.name === "string")
      .map((g) => {
        const s = splitYearSuffix(g.name);
        const y = typeof g.release_date === "number" && g.release_date > 0 ? new Date(g.release_date * 1000).getUTCFullYear() : s.year;
        return { item: g.id, title: s.name, year: y };
      });
    const best = pickBest(title, year, candidates, opts);
    if (best) return { id: best.item, name: best.title };
  }
  return null;
}

const MIMES = "image/png,image/jpeg,image/webp";

function sgdbUrl(u: unknown): string | null {
  if (typeof u !== "string") return null;
  try {
    const url = new URL(u);
    return url.protocol === "https:" && (url.hostname === "steamgriddb.com" || url.hostname.endsWith(".steamgriddb.com")) ? url.href : null;
  } catch {
    return null;
  }
}

/** Highest-scored static image; for headers, landscape 460x215 / 920x430 first. */
async function pickImage(http: HttpClient, key: string, endpoint: "grids" | "heroes" | "logos", gameId: number, extra: string): Promise<string | null> {
  const list = await call<SgdbImage[]>(http, key, `/${endpoint}/game/${gameId}?types=static&mimes=${encodeURIComponent(MIMES)}${extra}`);
  const best = (Array.isArray(list) ? list : []).filter((i) => sgdbUrl(i.url)).sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
  return best ? sgdbUrl(best.url) : null;
}

/** Download art of one kind for a SteamGridDB game; null when it has none of that kind. */
export async function downloadSgdbArt(http: HttpClient, key: string, gameId: number, kind: ArtKind): Promise<ArtImage | null> {
  const url =
    kind === "header"
      ? await pickImage(http, key, "grids", gameId, `&dimensions=${encodeURIComponent("460x215,920x430")}`)
      : kind === "hero"
        ? await pickImage(http, key, "heroes", gameId, "")
        : await pickImage(http, key, "logos", gameId, "");
  return url ? fetchImage(http, url) : null;
}

// --- storage ----------------------------------------------------------------------------------------------------

const EXTS = ["jpg", "png", "webp"] as const;
const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

export function sgdbRoot(dataDir: string): string {
  return path.join(dataDir, "art", "sgdb");
}

async function readIndex(dataDir: string): Promise<Record<string, number>> {
  try {
    const raw = JSON.parse(await readFile(path.join(sgdbRoot(dataDir), "index.json"), "utf8")) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "number")) as Record<string, number>;
  } catch {
    return {};
  }
}

/** Link a game to its SteamGridDB game (null removes the link). */
export async function setSgdbLink(dataDir: string, gameId: number, sgdbId: number | null): Promise<void> {
  const idx = await readIndex(dataDir);
  if (sgdbId == null) delete idx[String(gameId)];
  else idx[String(gameId)] = sgdbId;
  await mkdir(sgdbRoot(dataDir), { recursive: true });
  const final = path.join(sgdbRoot(dataDir), "index.json");
  const tmp = `${final}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(idx));
  await rename(tmp, final);
}

export async function sgdbIdFor(dataDir: string, gameId: number): Promise<number | null> {
  return (await readIndex(dataDir))[String(gameId)] ?? null;
}

export async function writeSgdbArt(dataDir: string, sgdbId: number, kind: ArtKind, img: ArtImage): Promise<void> {
  const dir = path.join(sgdbRoot(dataDir), String(sgdbId));
  await mkdir(dir, { recursive: true });
  for (const ext of EXTS) if (ext !== img.ext) await rm(path.join(dir, `${kind}.${ext}`), { force: true });
  const final = path.join(dir, `${kind}.${img.ext}`);
  const tmp = `${final}.${process.pid}.tmp`;
  await writeFile(tmp, img.bytes);
  await rename(tmp, final);
}

/** Path and content type of cached SteamGridDB art for a game, or null. */
export async function sgdbArtFile(dataDir: string, gameId: number, kind: ArtKind): Promise<{ file: string; type: string } | null> {
  const sgdbId = await sgdbIdFor(dataDir, gameId);
  if (sgdbId == null) return null;
  for (const ext of EXTS) {
    const file = path.join(sgdbRoot(dataDir), String(sgdbId), `${kind}.${ext}`);
    try {
      await access(file);
      return { file, type: TYPES[ext]! };
    } catch {
      /* next */
    }
  }
  return null;
}
