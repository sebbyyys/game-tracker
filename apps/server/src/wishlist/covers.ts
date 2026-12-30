/** IGDB cover images, fetched by the server and cached under DATA_DIR/art/igdb so the browser only talks to this app. */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { Outbound, TransientError, type FetchLike } from "./http.ts";

export const IMAGE_ID_RE = /^[a-z0-9]{1,40}$/;
const MAX_BYTES = 3 * 1024 * 1024;
/** After a failure the same cover isn't asked for again this long. */
const HOLD_MS = 30_000;

const isJpeg = (b: Uint8Array) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

export class CoverCache {
  private http: Outbound;
  private dir: string;
  private inflight = new Map<string, Promise<Buffer | null>>();
  private held = new Map<string, number>();
  private canFetch: boolean;
  constructor(dataDir: string, canFetch: boolean, fetchImpl?: FetchLike, gaps?: Record<string, number>) {
    this.canFetch = canFetch;
    this.dir = path.join(dataDir, "art", "igdb");
    this.http = new Outbound(fetchImpl, gaps);
  }

  /**
   * The JPEG bytes for an IGDB image id, or null when it doesn't exist (or can't be fetched while lookups are off).
   * Throws when it couldn't be fetched just now.
   */
  async get(imageId: string): Promise<Buffer | null> {
    if (!IMAGE_ID_RE.test(imageId)) return null;
    const file = path.join(this.dir, `${imageId}.jpg`);
    try {
      return await readFile(file);
    } catch {
      // not cached
    }
    if (!this.canFetch) return null;
    let p = this.inflight.get(imageId);
    if (!p) {
      if ((this.held.get(imageId) ?? 0) > Date.now()) throw new TransientError("images.igdb.com failed a moment ago.");
      p = this.download(imageId, file)
        .catch((e: unknown) => {
          if (this.held.size >= 1000) this.held.clear();
          this.held.set(imageId, Date.now() + HOLD_MS);
          throw e;
        })
        .finally(() => this.inflight.delete(imageId));
      this.inflight.set(imageId, p);
    }
    return p;
  }

  private async download(imageId: string, file: string): Promise<Buffer | null> {
    const res = await this.http.request(`https://images.igdb.com/igdb/image/upload/t_cover_big/${imageId}.jpg`, { headers: { accept: "image/jpeg" } });
    if (res.status === 404 || res.status === 410) return null;
    if (!res.ok) throw new TransientError(`images.igdb.com answered ${res.status}.`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0) throw new TransientError("images.igdb.com sent no picture.");
    if (bytes.length > MAX_BYTES || !isJpeg(bytes)) return null;
    await mkdir(this.dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, bytes);
    await rename(tmp, file);
    return bytes;
  }
}
