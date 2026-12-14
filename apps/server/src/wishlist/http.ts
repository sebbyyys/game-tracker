/**
 * Outbound calls for the wishlist (IGDB, Twitch, IsThereAnyDeal, Steam, IGDB images). Server side only:
 * a fixed User-Agent, a timeout, and a minimum gap between requests to the same host.
 */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const USER_AGENT = "GameTracker/1.0 (self-hosted game tracker)";
const TIMEOUT_MS = 15_000;

/** The remote side asked us to slow down or is down for now; try again later. */
export class TransientError extends Error {
  override readonly name = "TransientError";
}

/** The remote side refused our credentials (bad key). Not worth retrying until the config changes. */
export class AuthError extends Error {
  override readonly name = "AuthError";
}

export const DEFAULT_GAPS: Record<string, number> = {
  "api.igdb.com": 260, // IGDB allows 4 requests a second
  "id.twitch.tv": 500,
  "images.igdb.com": 250,
  "api.isthereanydeal.com": 500,
  "store.steampowered.com": 1500,
};

export class Outbound {
  private nextAt = new Map<string, number>();
  private fetchImpl: FetchLike;
  private gaps: Record<string, number>;
  constructor(fetchImpl: FetchLike = fetch, gaps: Record<string, number> = DEFAULT_GAPS) {
    this.fetchImpl = fetchImpl;
    this.gaps = gaps;
  }

  async request(url: string, init: RequestInit = {}): Promise<Response> {
    const host = new URL(url).hostname;
    const gap = this.gaps[host] ?? this.gaps["*"] ?? 1000;
    const now = Date.now();
    const at = Math.max(now, this.nextAt.get(host) ?? 0);
    this.nextAt.set(host, at + gap);
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
    const headers = new Headers(init.headers);
    headers.set("user-agent", USER_AGENT);
    let res: Response;
    try {
      res = await this.fetchImpl(url, { ...init, headers, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      throw new TransientError(`${host} couldn't be reached (${(e as Error).message}).`);
    }
    if (res.status === 429 || res.status >= 500) throw new TransientError(`${host} answered ${res.status}.`);
    return res;
  }
}
