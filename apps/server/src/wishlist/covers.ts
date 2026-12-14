/** IGDB cover images, fetched by the server and cached under DATA_DIR/art/igdb so the browser only talks to this app. */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { Outbound, type FetchLike } from "./http.ts";

export const IMAGE_ID_RE = /^[a-z0-9]{1,40}$/;
const MAX_BYTES = 3 * 1024 * 1024;

const isJpeg = (b: Uint8Array) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

export class CoverCache {
  private http: Outbound;
  private dir: string;
  private inflight = new Map<string, Promise<Buffer | null>>();
  private canFetch: boolean;
  constructor(dataDir: string, canFetch: boolean, fetchImpl?: FetchLike, gaps?: Record<string, number>) {
    this.canFetch = canFetch;
    this.dir = path.join(dataDir, "art", "igdb");
    this.http = new Outbound(fetchImpl, gaps);
  }

  /** The JPEG bytes for an IGDB image id, or null when it doesn't exist (or can't be fetched while lookups are off). */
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
      p = this.download(imageId, file).finally(() => this.inflight.delete(imageId));
      this.inflight.set(imageId, p);
    }
    return p;
  }

  private async download(imageId: string, file: string): Promise<Buffer | null> {
    const res = await this.http.request(`https://images.igdb.com/igdb/image/upload/t_cover_big/${imageId}.jpg`, { headers: { accept: "image/jpeg" } });
    if (!res.ok) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_BYTES || !isJpeg(bytes)) return null;
    await mkdir(this.dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, bytes);
    await rename(tmp, file);
    return bytes;
  }
}
