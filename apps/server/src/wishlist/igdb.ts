/**
 * IGDB search (via a Twitch client-credentials token, cached until it expires, renewed on 401).
 * Only the search text or a game id leaves the server.
 */
import { Outbound, AuthError, type FetchLike } from "./http.ts";

export interface IgdbKeys {
  clientId: string;
  clientSecret: string;
}

/** What the wishlist needs from one IGDB game. */
export interface IgdbGame {
  igdbId: number;
  title: string;
  year: number | null;
  /** IGDB platform names. */
  platforms: string[];
  genres: string[];
  coverImageId: string | null;
  /** IGDB game_type id (0 main game, 1 DLC, 2 expansion, ...). */
  gameType: number | null;
  summary: string | null;
  /** Exact first release date (yyyy-mm-dd, UTC) when IGDB has one. */
  releaseDate?: string | null;
}

interface RawGame {
  id: number;
  name?: string;
  first_release_date?: number;
  platforms?: { name?: string }[];
  genres?: { name?: string }[];
  cover?: { image_id?: string };
  game_type?: number | { id?: number };
  category?: number;
  summary?: string;
}

const FIELDS = "id,name,first_release_date,platforms.name,genres.name,cover.image_id,game_type,version_parent,summary";
/** Main game, DLC, expansion, standalone expansion, remake, remaster, expanded game, port. Leaves out bundles, mods, episodes, seasons, forks, packs and updates. */
const WANTED_TYPES = "(0,1,2,4,8,9,10,11)";

export const isDlcType = (t: number | null) => t === 1 || t === 2;

const apicalypseString = (s: string) => `"${s.replace(/[\\"]/g, " ").replace(/[\r\n;]+/g, " ").trim()}"`;

export class IgdbClient {
  private http: Outbound;
  private token: { value: string; expiresAt: number } | null = null;
  private keys: IgdbKeys;
  private now: () => number;
  constructor(keys: IgdbKeys, opts: { fetch?: FetchLike; gaps?: Record<string, number>; now?: () => number } = {}) {
    this.keys = keys;
    this.http = new Outbound(opts.fetch, opts.gaps ?? { "api.igdb.com": 260, "id.twitch.tv": 500 });
    this.now = opts.now ?? Date.now;
  }

  private async accessToken(force = false): Promise<string> {
    if (!force && this.token && this.token.expiresAt > this.now() + 60_000) return this.token.value;
    const q = new URLSearchParams({ client_id: this.keys.clientId, client_secret: this.keys.clientSecret, grant_type: "client_credentials" });
    const res = await this.http.request(`https://id.twitch.tv/oauth2/token?${q}`, { method: "POST" });
    if (!res.ok) {
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        throw new AuthError("Twitch rejected the IGDB client id or secret. Check IGDB_CLIENT_ID and IGDB_CLIENT_SECRET.");
      }
      throw new Error(`Twitch answered ${res.status}.`);
    }
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new Error("Twitch didn't return an access token.");
    this.token = { value: body.access_token, expiresAt: this.now() + (body.expires_in ?? 3600) * 1000 };
    return this.token.value;
  }

  private query(body: string): Promise<RawGame[]> {
    return this.post<RawGame>("games", body);
  }

  private async post<T>(endpoint: string, body: string): Promise<T[]> {
    for (let attempt = 0; ; attempt++) {
      const token = await this.accessToken(attempt > 0);
      const res = await this.http.request(`https://api.igdb.com/v4/${endpoint}`, {
        method: "POST",
        headers: { "Client-ID": this.keys.clientId, Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "text/plain" },
        body,
      });
      if (res.status === 401 && attempt === 0) {
        this.token = null;
        continue;
      }
      if (res.status === 401) throw new AuthError("IGDB rejected the access token. Check IGDB_CLIENT_ID and IGDB_CLIENT_SECRET.");
      if (!res.ok) throw new Error(`IGDB answered ${res.status}.`);
      return (await res.json()) as T[];
    }
  }

  async search(q: string, limit = 15): Promise<IgdbGame[]> {
    const rows = await this.query(
      `search ${apicalypseString(q)}; fields ${FIELDS}; where game_type = ${WANTED_TYPES} & version_parent = null; limit ${Math.min(Math.max(limit, 1), 20)};`,
    );
    return rows.map(toIgdbGame);
  }

  /** Like search, with the extra fields the add-game picker shows: rating, Steam app id, summary. */
  async searchRich(q: string, limit = 8): Promise<IgdbRichGame[]> {
    const rows = await this.query(
      `search ${apicalypseString(q)}; fields ${RICH_FIELDS}; where game_type = ${WANTED_TYPES} & version_parent = null; limit ${Math.min(Math.max(limit, 1), 20)};`,
    );
    return rows.map(toRichGame);
  }

  /** IGDB's community time-to-beat figures (hastily = main, normally = main + extra, completely = 100%), in minutes, by IGDB game id. */
  async timeToBeat(igdbIds: number[]): Promise<Map<number, IgdbTimes>> {
    const ids = [...new Set(igdbIds.map((n) => Math.trunc(n)).filter((n) => n > 0))].slice(0, 50);
    const out = new Map<number, IgdbTimes>();
    if (ids.length === 0) return out;
    const rows = await this.post<{ game_id?: number; hastily?: number; normally?: number; completely?: number }>(
      "game_time_to_beats",
      `fields game_id,hastily,normally,completely,count; where game_id = (${ids.join(",")}); limit ${ids.length};`,
    );
    const min = (sec: number | undefined) => (typeof sec === "number" && sec > 0 ? Math.max(1, Math.round(sec / 60)) : null);
    for (const r of rows) {
      if (typeof r.game_id !== "number") continue;
      const t = { mainMin: min(r.hastily), extraMin: min(r.normally), fullMin: min(r.completely) };
      if (t.mainMin != null || t.extraMin != null || t.fullMin != null) out.set(r.game_id, t);
    }
    return out;
  }

  /** IGDB artwork image ids for a game (wide key art). Fetch pictures through the server's image cache, never from the browser. */
  async artworks(igdbId: number): Promise<string[]> {
    return this.imageIds("artworks", igdbId);
  }

  async screenshots(igdbId: number): Promise<string[]> {
    return this.imageIds("screenshots", igdbId);
  }

  /** Artwork images with their pixel sizes, so the caller can pick the largest. */
  async artworkInfo(igdbId: number): Promise<IgdbImage[]> {
    return this.imageInfos("artworks", igdbId);
  }

  async screenshotInfo(igdbId: number): Promise<IgdbImage[]> {
    return this.imageInfos("screenshots", igdbId);
  }

  private async imageInfos(endpoint: "artworks" | "screenshots", igdbId: number): Promise<IgdbImage[]> {
    const rows = await this.post<{ image_id?: string; width?: number; height?: number }>(endpoint, `fields image_id,width,height; where game = ${Math.trunc(igdbId)}; limit 20;`);
    return rows.filter((r): r is { image_id: string; width?: number; height?: number } => !!r.image_id).map((r) => ({ imageId: r.image_id, width: r.width ?? 0, height: r.height ?? 0 }));
  }

  private async imageIds(endpoint: "artworks" | "screenshots", igdbId: number): Promise<string[]> {
    const rows = await this.post<{ image_id?: string }>(endpoint, `fields image_id; where game = ${Math.trunc(igdbId)}; limit 20;`);
    return rows.map((r) => r.image_id).filter((x): x is string => !!x);
  }

  /** One game with its Steam app id (from IGDB's external sources), or null. */
  async richById(id: number): Promise<IgdbRichGame | null> {
    const rows = await this.query(`fields ${RICH_FIELDS},release_dates.date,release_dates.human; where id = ${Math.trunc(id)}; limit 1;`);
    return rows[0] ? toRichGame(rows[0]) : null;
  }

  /** The IGDB game id IGDB lists for a Steam app (its external source "Steam"), or null. Exact mapping only. */
  async idForSteamApp(appId: number): Promise<number | null> {
    const rows = await this.post<{ game?: number | { id?: number } }>(
      "external_games",
      `fields game; where external_game_source = ${STEAM_SOURCE} & uid = "${Math.trunc(appId)}"; limit 5;`,
    );
    const ids = [...new Set(rows.map((r) => (typeof r.game === "object" ? r.game?.id : r.game)).filter((n): n is number => typeof n === "number" && n > 0))];
    return ids.length === 1 ? ids[0]! : null;
  }

  /** The IGDB game id behind an igdb.com slug (letters, digits and hyphens only), or null. */
  async idForSlug(slug: string): Promise<number | null> {
    if (!/^[a-z0-9-]{1,150}$/.test(slug)) return null;
    const rows = await this.post<{ id?: number }>("games", `fields id; where slug = "${slug}"; limit 1;`);
    return typeof rows[0]?.id === "number" ? rows[0].id : null;
  }

  async byId(id: number): Promise<IgdbGame | null> {
    const rows = await this.query(`fields ${FIELDS}; where id = ${Math.trunc(id)}; limit 1;`);
    return rows[0] ? toIgdbGame(rows[0]) : null;
  }
}

export interface IgdbImage {
  imageId: string;
  width: number;
  height: number;
}

/** One game as the add-game picker shows it. */
export interface IgdbRichGame extends IgdbGame {
  /** IGDB total_rating (0 to 100), rounded. */
  rating: number | null;
  steamAppId: number | null;
  developers: string[];
  /** Series and franchise names. */
  series: string[];
  /** IGDB's average of critic reviews (0 to 100), from at least three. */
  criticScore: number | null;
  /** `releaseDate` only stands for a month, quarter or year. */
  vagueDate?: boolean;
}

export interface IgdbTimes {
  mainMin: number | null;
  extraMin: number | null;
  fullMin: number | null;
}

const RICH_FIELDS = `${FIELDS},total_rating,external_games.category,external_games.external_game_source,external_games.uid,involved_companies.developer,involved_companies.company.name,collections.name,franchises.name,aggregated_rating,aggregated_rating_count`;

interface RawRichGame extends RawGame {
  total_rating?: number;
  external_games?: { category?: number; external_game_source?: number | { id?: number }; uid?: string }[];
  involved_companies?: { developer?: boolean; company?: { name?: string } }[];
  collections?: { name?: string }[];
  franchises?: { name?: string }[];
  aggregated_rating?: number;
  aggregated_rating_count?: number;
  release_dates?: { date?: number; human?: string }[];
}

/** Fewer critic reviews than this say too little to show a score. */
const MIN_CRITICS = 3;

/** How IGDB writes a date that is not a day: "TBD", "2027", "Q3 2027", "Mar 2027". */
const VAGUE_DATE = /^(TBD|\d{4}|(Q[1-4]|[A-Za-z]{3,9}\.?),? +\d{4})$/i;

/** IGDB gives `first_release_date` for a vaguely announced game too; its release dates for that day say which it is. */
function isVagueDate(r: RawRichGame): boolean {
  const same = (r.release_dates ?? []).filter((d) => d.date === r.first_release_date);
  return same.length > 0 && same.every((d) => VAGUE_DATE.test((d.human ?? "").trim()));
}

/** IGDB's external source id for Steam. */
const STEAM_SOURCE = 1;

export function toRichGame(r: RawGame): IgdbRichGame {
  const raw = r as RawRichGame;
  const steam = (raw.external_games ?? []).find((e) => {
    const src = typeof e.external_game_source === "object" ? e.external_game_source?.id : e.external_game_source;
    return (e.category === STEAM_SOURCE || src === STEAM_SOURCE) && /^\d+$/.test(e.uid ?? "");
  });
  return {
    ...toIgdbGame(r),
    rating: typeof raw.total_rating === "number" ? Math.round(raw.total_rating) : null,
    steamAppId: steam ? Number(steam.uid) : null,
    developers: (raw.involved_companies ?? []).filter((c) => c.developer).map((c) => c.company?.name).filter((n): n is string => !!n),
    series: [...(raw.collections ?? []), ...(raw.franchises ?? [])].map((s) => s.name).filter((n): n is string => !!n),
    criticScore: typeof raw.aggregated_rating === "number" && (raw.aggregated_rating_count ?? 0) >= MIN_CRITICS ? Math.min(100, Math.max(0, Math.round(raw.aggregated_rating))) : null,
    ...(isVagueDate(raw) ? { vagueDate: true } : {}),
  };
}

export function toIgdbGame(r: RawGame): IgdbGame {
  const t = typeof r.game_type === "object" ? (r.game_type?.id ?? null) : (r.game_type ?? r.category ?? null);
  return {
    igdbId: r.id,
    title: r.name ?? "Untitled",
    year: r.first_release_date ? new Date(r.first_release_date * 1000).getUTCFullYear() : null,
    platforms: (r.platforms ?? []).map((p) => p.name).filter((n): n is string => !!n),
    genres: (r.genres ?? []).map((g) => g.name).filter((n): n is string => !!n),
    coverImageId: r.cover?.image_id ?? null,
    gameType: t,
    summary: r.summary ?? null,
    releaseDate: r.first_release_date ? new Date(r.first_release_date * 1000).toISOString().slice(0, 10) : null,
  };
}

/** IGDB platform name → the names Settings.platforms usually holds. */
const PLATFORM_MAP: [RegExp, string][] = [
  [/microsoft windows|^pc\b/i, "Windows"],
  [/^linux$/i, "Linux"],
  [/xbox series/i, "Xbox Series X"],
  [/^playstation 2$/i, "PS2"],
  [/^xbox 360$/i, "Xbox 360"],
  [/^(android|ios)$/i, "Mobile"],
];
const PLATFORM_ORDER = ["Windows", "Linux", "Xbox Series X", "PS2", "Xbox 360", "Mobile"];

/** The tracker platform for an IGDB game, when one maps cleanly (Windows first), else null. */
export function mapPlatform(igdbPlatforms: string[]): string | null {
  const mapped = new Set<string>();
  for (const p of igdbPlatforms) for (const [re, name] of PLATFORM_MAP) if (re.test(p)) mapped.add(name);
  return PLATFORM_ORDER.find((n) => mapped.has(n)) ?? null;
}
