/**
 * Steam achievement icons. The server fetches them from Steam's CDN once and caches them under
 * DATA_DIR/art/achievements/{appid}/{hash}.jpg, so the browser only ever talks to this app.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { Outbound, type FetchLike } from "../wishlist/http.ts";
import { isSteamCdnUrl } from "../import/steam.ts";

const MAX_BYTES = 1024 * 1024;
/** .../steamcommunity/public/images/apps/{appid}/{hash}.jpg */
const PATH_RE = /\/apps\/(\d{1,10})\/([0-9a-f]{20,64})\.jpg$/i;

const isJpeg = (b: Uint8Array) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

export interface IconFile {
  bytes: Buffer;
  /** Stable id of the image (its Steam hash), used for the ETag. */
  hash: string;
}

/** The cache key of a Steam icon URL, or null when it isn't a Steam CDN image URL we'd fetch. */
export function iconKey(url: string): { appId: string; hash: string } | null {
  if (!isSteamCdnUrl(url)) return null;
  const m = PATH_RE.exec(new URL(url).pathname);
  return m ? { appId: m[1]!, hash: m[2]!.toLowerCase() } : null;
}

export class IconCache {
  private http: Outbound;
  private dir: string;
  private inflight = new Map<string, Promise<IconFile | null>>();
  private canFetch: boolean;
  constructor(dataDir: string, canFetch: boolean, fetchImpl?: FetchLike, gaps?: Record<string, number>) {
    this.canFetch = canFetch;
    this.dir = path.join(dataDir, "art", "achievements");
    this.http = new Outbound(fetchImpl, gaps ?? { "*": 150 });
  }

  /** The icon's bytes, from disk or (unless ENRICH=off) from Steam's CDN. Null when unavailable. */
  async get(url: string): Promise<IconFile | null> {
    const key = iconKey(url);
    if (!key) return null;
    const file = path.join(this.dir, key.appId, `${key.hash}.jpg`);
    try {
      return { bytes: await readFile(file), hash: key.hash };
    } catch {
      // not cached
    }
    if (!this.canFetch) return null;
    let p = this.inflight.get(file);
    if (!p) {
      p = this.download(url, key.hash, file).finally(() => this.inflight.delete(file));
      this.inflight.set(file, p);
    }
    return p;
  }

  private async download(url: string, hash: string, file: string): Promise<IconFile | null> {
    try {
      const res = await this.http.request(url, { headers: { accept: "image/jpeg" } });
      if (!res.ok) return null;
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > MAX_BYTES || !isJpeg(bytes)) return null;
      await mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, bytes);
      await rename(tmp, file);
      return { bytes, hash };
    } catch {
      return null;
    }
  }
}
