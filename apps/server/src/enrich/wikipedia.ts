/**
 * Wikipedia as a keyless last-resort cover source (after IGDB, before borrowing a base game's art), for games no
 * other source has a picture of (GTA VI before it is on any storefront).
 * Only the game title is sent, to en.wikipedia.org; the request rate stays under Wikipedia's limit for clients
 * without a contact address (see DEFAULT_GAPS in sources.ts, one request per 6 s), and a 429 is a transient error.
 * These images are fair-use box art, used only to label the game inside this self-hosted app: they are cached on
 * the server and never published or redistributed.
 * A page is accepted only when its summary calls it a video game AND its title (minus a "(video game)" or
 * "(2025 video game)" disambiguator) equals the game's title, so a near miss gives no art rather than the wrong art.
 * The cover is stored as DATA_DIR/art/wiki/<pageId>/header.* and a game is linked to its page through
 * art/wiki/index.json (mirrors art/igdb, no database column).
 */
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ArtKind } from "@gt/core";
import { normalizeTitle } from "./match.ts";
import { fetchImage, type ArtImage, type HttpClient } from "./sources.ts";

const API = "https://en.wikipedia.org/w/api.php";
const SUMMARY = "https://en.wikipedia.org/api/rest_v1/page/summary";
const EXTS = ["jpg", "png", "webp"] as const;
const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

export interface WikiMatch {
  pageId: number;
  title: string;
  imageUrl: string;
  thumbnailUrl: string | null;
}

interface SearchResult {
  query?: { search?: { title?: string; pageid?: number }[] };
}
interface Summary {
  type?: string;
  title?: string;
  pageid?: number;
  description?: string;
  originalimage?: { source?: string };
  thumbnail?: { source?: string };
}

/** "Grand Theft Auto VI (2026 video game)" → { name: "Grand Theft Auto VI", year: 2026 }; plain titles unchanged. */
export function splitDisambiguator(pageTitle: string): { name: string; year: number | null } {
  const m = /^(.*\S)\s+\((?:(\d{4})\s+)?(?:[a-z ]+\s)?video game\)$/i.exec(pageTitle.trim());
  return m ? { name: m[1]!, year: m[2] ? Number(m[2]) : null } : { name: pageTitle.trim(), year: null };
}

const wikiImage = (u: unknown): string | null => {
  if (typeof u !== "string") return null;
  try {
    const url = new URL(u);
    return url.protocol === "https:" && url.hostname === "upload.wikimedia.org" ? url.href : null;
  } catch {
    return null;
  }
};

/** The Wikipedia article for a video game title with a cover picture, or null. Network errors propagate (the caller decides). */
export interface WikiInfo {
  /** An article matched but had no usable picture. */
  noPicture?: boolean;
}

export async function findWikiCover(http: HttpClient, title: string, year: number | null, info: WikiInfo = {}): Promise<WikiMatch | null> {
  const wanted = normalizeTitle(title);
  if (!wanted) return null;
  const q = new URLSearchParams({ action: "query", list: "search", srsearch: `${title} video game`, format: "json", srlimit: "5" });
  const res = await http.json<SearchResult>(`${API}?${q}`);
  const hits = (res.query?.search ?? []).filter((h): h is { title: string; pageid?: number } => typeof h.title === "string");
  let looked = 0;
  for (const h of hits) {
    const split = splitDisambiguator(h.title);
    if (normalizeTitle(split.name) !== wanted) continue;
    if (year != null && split.year != null && Math.abs(split.year - year) > 1) continue;
    if (++looked > 2) break; // keep to a couple of summary requests
    const s = await http.json<Summary>(`${SUMMARY}/${encodeURIComponent(h.title.replace(/ /g, "_"))}`).catch((e: unknown) => {
      if (/answered 404/.test((e as Error).message)) return null;
      throw e;
    });
    if (!s || s.type === "disambiguation" || !/video game/i.test(s.description ?? "")) continue;
    const imageUrl = wikiImage(s.originalimage?.source) ?? wikiImage(s.thumbnail?.source);
    if (!imageUrl) {
      info.noPicture = true;
      continue;
    }
    const pageId = typeof s.pageid === "number" ? s.pageid : h.pageid;
    if (typeof pageId !== "number") continue;
    return { pageId, title: h.title, imageUrl, thumbnailUrl: wikiImage(s.thumbnail?.source) };
  }
  return null;
}

/** Download the cover (original, else the thumbnail when the original is too large or unreadable). */
export async function downloadWikiCover(http: HttpClient, m: WikiMatch): Promise<ArtImage | null> {
  const img = await fetchImage(http, m.imageUrl);
  if (img || !m.thumbnailUrl || m.thumbnailUrl === m.imageUrl) return img;
  return fetchImage(http, m.thumbnailUrl);
}

export interface WikiGame {
  pageId: number;
  title: string;
  year: number | null;
  summary: string | null;
  imageUrl: string | null;
}

/** pageId → article title seen in a search (the summary API wants a title), and pageId → cover URL once looked up. Bounded. */
const titles = new Map<number, string>();
const imageUrls = new Map<number, string | null>();
const remember = <V>(m: Map<number, V>, id: number, v: V) => {
  if (m.size >= 200) m.delete(m.keys().next().value!);
  m.set(id, v);
};

interface PageSearch {
  query?: {
    pages?: Record<string, { pageid?: number; title?: string; index?: number; extract?: string; terms?: { description?: string[] } }>;
  };
}

/** Descriptions of pages about a game rather than the game ("preview special for the video game", soundtrack albums, series). */
const NOT_THE_GAME = /soundtrack|album|compilation|series|franchise|special|trailer|film|documentary|for the video game/i;

/**
 * Video games matching a search, in ONE request (search generator with page descriptions and intro text), so the
 * add-game picker can offer games no store lists yet. Only pages whose description says "video game" are kept.
 * Pictures are not part of this request (Wikipedia's page-image API skips non-free box art); the cover route reads
 * them from the page summary when a card is shown.
 */
export async function searchWikiGames(http: HttpClient, query: string, limit = 5): Promise<WikiGame[]> {
  const q = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: `${query} video game`,
    gsrlimit: String(limit),
    prop: "pageterms|extracts",
    wbptterms: "description",
    exintro: "1",
    explaintext: "1",
    exsentences: "3",
    exlimit: "max",
    format: "json",
  });
  const res = await http.json<PageSearch>(`${API}?${q}`);
  const pages = Object.values(res.query?.pages ?? {}).sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
  const out: WikiGame[] = [];
  for (const p of pages) {
    const desc = p.terms?.description?.[0] ?? "";
    if (typeof p.pageid !== "number" || typeof p.title !== "string" || !/video game/i.test(desc) || NOT_THE_GAME.test(desc)) continue;
    const ym = /\b(19|20)\d{2}\b/.exec(desc);
    remember(titles, p.pageid, p.title);
    out.push({ pageId: p.pageid, title: splitDisambiguator(p.title).name, year: ym ? Number(ym[0]) : null, summary: p.extract?.trim() || null, imageUrl: null });
  }
  return out;
}

/** The cover URL of a page: one summary request (plus a title lookup when the page was not seen in a search); null when none. */
export async function wikiImageUrl(http: HttpClient, pageId: number): Promise<string | null> {
  if (imageUrls.has(pageId)) return imageUrls.get(pageId)!;
  let title = titles.get(pageId);
  if (!title) {
    const q = new URLSearchParams({ action: "query", pageids: String(pageId), prop: "info", format: "json" });
    title = (await http.json<PageSearch>(`${API}?${q}`)).query?.pages?.[String(pageId)]?.title;
  }
  let url: string | null = null;
  if (title) {
    const s = await http.json<Summary>(`${SUMMARY}/${encodeURIComponent(title.replace(/ /g, "_"))}`).catch((e: unknown) => {
      if (/answered 404/.test((e as Error).message)) return null;
      throw e;
    });
    url = wikiImage(s?.originalimage?.source) ?? wikiImage(s?.thumbnail?.source);
  }
  remember(imageUrls, pageId, url);
  return url;
}

// --- storage ----------------------------------------------------------------------------------------------------

export function wikiRoot(dataDir: string): string {
  return path.join(dataDir, "art", "wiki");
}

async function readIndex(dataDir: string): Promise<Record<string, number>> {
  try {
    const raw = JSON.parse(await readFile(path.join(wikiRoot(dataDir), "index.json"), "utf8")) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "number")) as Record<string, number>;
  } catch {
    return {};
  }
}

/** Link a game to its Wikipedia page (null removes the link). */
export async function setWikiLink(dataDir: string, gameId: number, pageId: number | null): Promise<void> {
  const idx = await readIndex(dataDir);
  if (pageId == null) {
    if (!(String(gameId) in idx)) return;
    delete idx[String(gameId)];
  } else idx[String(gameId)] = pageId;
  await mkdir(wikiRoot(dataDir), { recursive: true });
  const final = path.join(wikiRoot(dataDir), "index.json");
  const tmp = `${final}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(idx));
  await rename(tmp, final);
}

export async function writeWikiArt(dataDir: string, pageId: number, kind: ArtKind, img: ArtImage): Promise<void> {
  const dir = path.join(wikiRoot(dataDir), String(pageId));
  await mkdir(dir, { recursive: true });
  for (const ext of EXTS) if (ext !== img.ext) await rm(path.join(dir, `${kind}.${ext}`), { force: true });
  const final = path.join(dir, `${kind}.${img.ext}`);
  const tmp = `${final}.${process.pid}.tmp`;
  await writeFile(tmp, img.bytes);
  await rename(tmp, final);
}

/** Path and content type of cached Wikipedia art for a game, or null. */
export async function wikiArtFile(dataDir: string, gameId: number, kind: ArtKind): Promise<{ file: string; type: string } | null> {
  const pageId = (await readIndex(dataDir))[String(gameId)];
  if (pageId == null) return null;
  for (const ext of EXTS) {
    const file = path.join(wikiRoot(dataDir), String(pageId), `${kind}.${ext}`);
    try {
      await access(file);
      return { file, type: TYPES[ext]! };
    } catch {
      /* next */
    }
  }
  return null;
}
