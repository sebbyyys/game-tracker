/**
 * Outbound lookups (server side only): Steam store search + CDN art, Backloggd autocomplete.
 * Every request is rate-limited per host, times out, and sends only the game title — nothing about the user.
 * HowLongToBeat is deliberately absent: it blocks automated clients, so Hermes supplies those links.
 */
import { expandAbbreviations, normalizeTitle, pickBest, plainQuery, rankTitle, splitYearSuffix, titleBeforeSubtitle, yearFromSteamDate, type Candidate } from "./match.ts";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** The source asked us to slow down (HTTP 429/503); the enricher pauses and retries later. */
export class RateLimitedError extends Error {
  /** The source's Retry-After, in ms, when it gave one. */
  retryAfterMs: number | null;
  constructor(host: string, retryAfterMs: number | null = null) {
    super(`${host} asked us to slow down.`);
    this.retryAfterMs = retryAfterMs;
  }
}

/** A picture that may well be there but didn't come (403, 500, 502, an empty answer): not "there is none". */
export class PictureFailedError extends Error {
  constructor(host: string, answer: number | string) {
    super(`${host} answered ${answer}.`);
  }
}

/** The only answers that mean "there is no such thing". */
export const isMissing = (status: number) => status === 404 || status === 410;

/** Retry-After as milliseconds (seconds or an HTTP date), capped at an hour; null when absent or unreadable. */
function retryAfter(res: Response): number | null {
  const v = res.headers.get("retry-after");
  if (!v) return null;
  const secs = Number(v);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(v) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 3_600_000) : null;
}

const USER_AGENT = "GameTracker/1.0 (self-hosted game tracker)";
const TIMEOUT_MS = 15_000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** Minimum gap between requests to one host (ms). The CDN is generous; the store and Backloggd less so. */
const DEFAULT_GAPS: Record<string, number> = {
  "store.steampowered.com": 1500,
  "backloggd.com": 1500,
  "www.steamgriddb.com": 600,
  "cdn2.steamgriddb.com": 300,
  "images.igdb.com": 300,
  "cdn.akamai.steamstatic.com": 250,
  "shared.akamai.steamstatic.com": 250,
  // Wikipedia rate-limits clients without a contact address in the User-Agent (about 10 a minute): one request per 6 s.
  "en.wikipedia.org": 6000,
  "upload.wikimedia.org": 6000,
};

export class HttpClient {
  private nextAt = new Map<string, number>();
  private fetchImpl: FetchLike;
  private gaps: Record<string, number>;
  private sleep: (ms: number) => Promise<void>;
  private timeoutMs: number;
  constructor(
    fetchImpl: FetchLike = fetch,
    gaps: Record<string, number> = DEFAULT_GAPS,
    sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
    timeoutMs: number = TIMEOUT_MS,
  ) {
    this.fetchImpl = fetchImpl;
    this.gaps = gaps;
    this.sleep = sleep;
    this.timeoutMs = timeoutMs;
  }

  async get(url: string, accept: string, extraHeaders: Record<string, string> = {}): Promise<Response> {
    const host = new URL(url).hostname;
    const gap = this.gaps[host] ?? this.gaps["*"] ?? 1000;
    const now = Date.now();
    const at = Math.max(now, this.nextAt.get(host) ?? 0);
    this.nextAt.set(host, at + gap);
    if (at > now) await this.sleep(at - now);
    const res = await this.fetchImpl(url, {
      headers: { "user-agent": USER_AGENT, accept, ...extraHeaders },
      redirect: "follow",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (res.status === 429 || res.status === 503) throw new RateLimitedError(host, retryAfter(res));
    return res;
  }

  async json<T>(url: string): Promise<T> {
    const res = await this.get(url, "application/json");
    if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}.`);
    return (await res.json()) as T;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Steam

interface SteamSearch {
  items?: { type?: string; id?: number; name?: string }[];
}
type SteamDetails = Record<string, { success?: boolean; data?: { release_date?: { date?: string }; header_image?: string } }>;

const STORE = "https://store.steampowered.com";

/** Find the Steam app for a title. Release years are fetched (≤ 3 lookups) only to break ties. */
export async function findSteamApp(
  http: HttpClient,
  title: string,
  year: number | null,
  opts: { baseEdition?: boolean } = {},
): Promise<{ appId: number; name: string } | null> {
  // Raw title, then the shorthand-expanded one ("GTA VI" → "Grand Theft Auto VI"), then plainer spellings of each.
  const expanded = expandAbbreviations(title);
  const variants = [...new Set([title, expanded])];
  for (const v of variants) {
    const found = await findSteamAppBy(http, v, title, year, opts);
    if (found) return found;
  }
  const plains = [...new Set(variants.map((v) => plainQuery(v)).filter((q): q is string => !!q && !variants.includes(q)))];
  for (const p of plains) {
    const found = await findSteamAppBy(http, p, title, year, opts);
    if (found) return found;
  }
  // "Devil May Cry 3: Dante's Awakening": search the part before the subtitle (matched as X + edition words only).
  const base = opts.baseEdition === false ? null : titleBeforeSubtitle(expanded);
  return base && !plains.includes(base) && !variants.includes(base) ? findSteamAppBy(http, base, title, year, opts) : null;
}

async function findSteamAppBy(
  http: HttpClient,
  query: string,
  title: string,
  year: number | null,
  opts: { baseEdition?: boolean },
): Promise<{ appId: number; name: string } | null> {
  const q = new URLSearchParams({ term: query, cc: "GB", l: "english" });
  const res = await http.json<SteamSearch>(`${STORE}/api/storesearch/?${q}`);
  const candidates: Candidate<number>[] = (res.items ?? [])
    .filter((i): i is { type: string; id: number; name: string } => i.type === "app" && typeof i.id === "number" && typeof i.name === "string")
    .map((i) => {
      const s = splitYearSuffix(i.name);
      return { item: i.id, title: s.name, year: s.year };
    });
  const first = pickBest(title, null, candidates, opts);
  if (!first) return null;
  // Same title, several apps (an original and its remake): look up their years, then let the game's year decide.
  const rank = rankTitle(title, first.title);
  if (rank == null) return { appId: first.item, name: first.title };
  const key = normalizeTitle(first.title);
  const tied = candidates.filter((c) => rankTitle(title, c.title) === rank && normalizeTitle(c.title) === key).slice(0, 3);
  let best = first;
  if (year != null && tied.length > 1) {
    for (const c of tied) if (c.year == null) c.year = await steamReleaseYear(http, c.item);
    best = pickBest(title, year, tied, opts) ?? first;
  }
  return { appId: best.item, name: best.title };
}

export async function steamReleaseYear(http: HttpClient, appId: number): Promise<number | null> {
  const d = await http.json<SteamDetails>(`${STORE}/api/appdetails?appids=${appId}&filters=release_date`);
  return yearFromSteamDate(d[String(appId)]?.data?.release_date?.date);
}

async function steamHeaderUrl(http: HttpClient, appId: number): Promise<string | null> {
  const res = await http.get(`${STORE}/api/appdetails?appids=${appId}&filters=basic`, "application/json");
  if (!res.ok) {
    await res.body?.cancel();
    if (isMissing(res.status)) return null;
    // Part of fetching one picture, so it fails like one: it must not hold up every other game.
    throw new PictureFailedError(new URL(STORE).hostname, res.status);
  }
  const d = (await res.json()) as SteamDetails;
  const url = d[String(appId)]?.data?.header_image;
  return typeof url === "string" && url.startsWith("https://") ? url : null;
}

export interface ArtImage {
  bytes: Uint8Array;
  ext: "jpg" | "png" | "webp";
}

/** Steam art files by kind. Newer apps keep them under a hashed store_item_assets path. */
const STEAM_FILES = { hero: "library_hero.jpg", header: "header.jpg", logo: "logo.png" } as const;
export type SteamArtKind = keyof typeof STEAM_FILES;

export async function downloadSteamArt(http: HttpClient, appId: number, kind: SteamArtKind): Promise<ArtImage | null> {
  const file = STEAM_FILES[kind];
  const urls = [
    `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/${file}`,
    `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/${file}`,
  ];
  // Newer apps have no plain header file: the store says where it is.
  return firstImage(http, kind === "header" ? [...urls, () => steamHeaderUrl(http, appId)] : urls);
}

/** Steam's portrait capsule (600×900), or null when the app has none. The newer store_item_assets path comes first. */
export async function downloadSteamCover(http: HttpClient, appId: number): Promise<ArtImage | null> {
  const bases = [`https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}`, `https://cdn.akamai.steamstatic.com/steam/apps/${appId}`];
  return firstImage(http, bases.flatMap((b) => ["library_600x900_2x.jpg", "library_600x900.jpg"].map((file) => `${b}/${file}`)));
}

/**
 * The first of these addresses that has a picture. None (null) only when every one of them says so: one that failed
 * might have had it, so then the failure is thrown.
 */
export async function firstImage(http: HttpClient, urls: readonly (string | (() => Promise<string | null>))[]): Promise<ArtImage | null> {
  let failed: PictureFailedError | null = null;
  for (const at of urls) {
    try {
      const url = typeof at === "string" ? at : await at();
      const img = url ? await fetchImage(http, url) : null;
      if (img) return img;
    } catch (e) {
      if (!(e instanceof PictureFailedError)) throw e;
      failed ??= e;
    }
  }
  if (failed) throw failed;
  return null;
}

/**
 * An image response, checked by size and magic bytes. Null when there is none (404, 410) or what there is can't be used
 * (too large, another format); throws when it just didn't come.
 */
export async function fetchImage(http: HttpClient, url: string): Promise<ArtImage | null> {
  const res = await http.get(url, "image/*");
  const failed = (answer: number | string) => new PictureFailedError(new URL(url).hostname, answer);
  if (!res.ok) {
    await res.body?.cancel();
    if (isMissing(res.status)) return null;
    throw failed(res.status);
  }
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > MAX_IMAGE_BYTES) {
    await res.body?.cancel();
    return null;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > MAX_IMAGE_BYTES) return null;
  // An empty success is a hiccup, not an answer.
  if (bytes.byteLength === 0) throw failed("without a picture");
  const ext = sniffImage(bytes);
  return ext ? { bytes, ext } : null;
}

export function sniffImage(b: Uint8Array): ArtImage["ext"] | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "webp";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Backloggd

interface BackloggdAutocomplete {
  suggestions?: { value?: string; data?: { slug?: string; title?: string; year?: string | number } }[];
}

/** The Backloggd page for a title (exact or edition match, release year breaks ties), or null. */
export async function findBackloggdUrl(http: HttpClient, title: string, year: number | null): Promise<string | null> {
  const found = await findBackloggdBy(http, title, title, year);
  const plain = found ? null : plainQuery(title);
  return plain ? findBackloggdBy(http, plain, title, year) : found;
}

async function findBackloggdBy(http: HttpClient, query: string, title: string, year: number | null): Promise<string | null> {
  const q = new URLSearchParams({ query });
  const res = await http.json<BackloggdAutocomplete>(`https://backloggd.com/autocomplete.json?${q}`);
  const candidates: Candidate<string>[] = (res.suggestions ?? [])
    .map((s) => s.data)
    .filter((d): d is { slug: string; title: string; year?: string | number } => typeof d?.slug === "string" && /^[a-z0-9-]+$/.test(d.slug) && typeof d.title === "string")
    .map((d) => ({ item: d.slug, title: d.title, year: d.year == null || d.year === "" ? null : Number(d.year) || null }));
  const best = pickBest(title, year, candidates);
  return best ? `https://backloggd.com/games/${best.item}/` : null;
}
