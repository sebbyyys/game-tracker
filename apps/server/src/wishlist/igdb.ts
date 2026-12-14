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

  private async query(body: string): Promise<RawGame[]> {
    for (let attempt = 0; ; attempt++) {
      const token = await this.accessToken(attempt > 0);
      const res = await this.http.request("https://api.igdb.com/v4/games", {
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
      return (await res.json()) as RawGame[];
    }
  }

  async search(q: string, limit = 15): Promise<IgdbGame[]> {
    const rows = await this.query(
      `search ${apicalypseString(q)}; fields ${FIELDS}; where game_type = ${WANTED_TYPES} & version_parent = null; limit ${Math.min(Math.max(limit, 1), 20)};`,
    );
    return rows.map(toIgdbGame);
  }

  async byId(id: number): Promise<IgdbGame | null> {
    const rows = await this.query(`fields ${FIELDS}; where id = ${Math.trunc(id)}; limit 1;`);
    return rows[0] ? toIgdbGame(rows[0]) : null;
  }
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
