/**
 * A cover you set yourself (pasted link or uploaded file): DATA_DIR/art/custom/<gameId>/header.<ext>.
 * It beats every other source and the enricher never overwrites it.
 * Link downloads are guarded against server-side request forgery: http(s) only, every host (and every redirect,
 * at most 3) is resolved and refused when it points at a private, loopback or link-local address, 8 MB cap, 15 s timeout.
 * Type is decided from the bytes, never from the header.
 */
import { lookup } from "node:dns/promises";
import { access, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";
import type { ArtKind } from "@gt/core";

export const MAX_CUSTOM_BYTES = 8 * 1024 * 1024;
const EXTS = ["jpg", "png", "webp", "avif", "gif"] as const;
export type CustomExt = (typeof EXTS)[number];
const TYPES: Record<CustomExt, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", avif: "image/avif", gif: "image/gif" };
const USER_AGENT = "GameTracker/1.0 (self-hosted game tracker)";

/** A message that is safe and useful to show the user (route turns it into HTTP 400). */
export class CustomArtError extends Error {}

export function sniffCustom(b: Uint8Array): CustomExt | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "webp";
  // ISO base media "ftyp" box with an avif brand
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8]!, b[9]!, b[10]!, b[11]!);
    if (brand === "avif" || brand === "avis") return "avif";
  }
  return null;
}

/** True for addresses a link must never make the server talk to. */
export function isBlockedIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    const mapped = /^(?:::ffff:|::)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (mapped) return isBlockedIp(mapped[1]!);
    const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s);
    if (hexMapped) {
      const n = (parseInt(hexMapped[1]!, 16) << 16) | parseInt(hexMapped[2]!, 16);
      return isBlockedIp(`${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`);
    }
    if (s === "::" || s === "::1") return true;
    return /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || s.startsWith("ff") || s.startsWith("64:ff9b:");
  }
  return true; // not an address: refuse
}

export interface CustomNet {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  resolve: (host: string) => Promise<string[]>;
}
const realNet: CustomNet = {
  fetch: (url, init) => fetch(url, init),
  resolve: async (host) => (await lookup(host, { all: true })).map((a) => a.address),
};
let net: CustomNet = realNet;
/** Tests only. */
export function setCustomNet(n: Partial<CustomNet> | null): void {
  net = n ? { ...realNet, ...n } : realNet;
}

async function assertPublicHost(u: URL): Promise<void> {
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const bad = new CustomArtError("That link points at an address on this server's own network, which isn't allowed. Use a link to a public image.");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) throw bad;
  if (isIP(host)) {
    if (isBlockedIp(host)) throw bad;
    return;
  }
  let addrs: string[];
  try {
    addrs = await net.resolve(host);
  } catch {
    throw new CustomArtError("Couldn't find that web address. Check the link and try again.");
  }
  if (addrs.length === 0 || addrs.some(isBlockedIp)) throw bad;
}

/** Download an image link, with the guards above. */
export async function downloadCustomImage(link: string): Promise<{ bytes: Uint8Array; ext: CustomExt }> {
  let u: URL;
  try {
    u = new URL(link.trim());
  } catch {
    throw new CustomArtError("That doesn't look like a link. Paste an address starting with https://.");
  }
  for (let hop = 0; hop <= 3; hop++) {
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new CustomArtError("Only http and https links work. Paste an address starting with https://.");
    if (u.username || u.password) throw new CustomArtError("Links with a username or password aren't allowed.");
    await assertPublicHost(u);
    let res: Response;
    try {
      res = await net.fetch(u.href, {
        headers: { "user-agent": USER_AGENT, accept: "image/*" },
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new CustomArtError("Couldn't download that link (no answer within 15 seconds). Check it, or save the image and upload the file instead.");
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      const loc = res.headers.get("location");
      if (!loc || hop === 3) throw new CustomArtError("That link redirects too many times. Use the direct link to the image.");
      try {
        u = new URL(loc, u);
      } catch {
        throw new CustomArtError("That link redirects somewhere that isn't a valid address.");
      }
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new CustomArtError(`The site answered ${res.status}. Check the link, or save the image and upload the file instead.`);
    }
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!Object.values(TYPES).includes(type)) {
      await res.body?.cancel();
      throw new CustomArtError("That link isn't a JPEG, PNG, WebP, AVIF or GIF image. Use the direct link to the image file.");
    }
    if (Number(res.headers.get("content-length") ?? "0") > MAX_CUSTOM_BYTES) {
      await res.body?.cancel();
      throw new CustomArtError("That image is larger than 8 MB. Use a smaller one.");
    }
    return checkBytes(await readCapped(res));
  }
  throw new CustomArtError("That link redirects too many times. Use the direct link to the image.");
}

async function readCapped(res: Response): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > MAX_CUSTOM_BYTES) {
      await reader.cancel();
      throw new CustomArtError("That image is larger than 8 MB. Use a smaller one.");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) (out.set(c, o), (o += c.byteLength));
  return out;
}

/** Size and magic-byte check for uploaded or downloaded bytes. */
export function checkBytes(bytes: Uint8Array): { bytes: Uint8Array; ext: CustomExt } {
  if (bytes.byteLength === 0) throw new CustomArtError("That file is empty.");
  if (bytes.byteLength > MAX_CUSTOM_BYTES) throw new CustomArtError("That image is larger than 8 MB. Use a smaller one.");
  const ext = sniffCustom(bytes);
  if (!ext) throw new CustomArtError("That isn't a JPEG, PNG, WebP, AVIF or GIF image.");
  return { bytes, ext };
}

// --- storage ---------------------------------------------------------------------------------------------------

export const customDir = (dataDir: string, gameId: number) => path.join(dataDir, "art", "custom", String(gameId));

export async function writeCustomArt(dataDir: string, gameId: number, img: { bytes: Uint8Array; ext: CustomExt }): Promise<void> {
  const dir = customDir(dataDir, gameId);
  await mkdir(dir, { recursive: true });
  for (const ext of EXTS) if (ext !== img.ext) await rm(path.join(dir, `header.${ext}`), { force: true });
  const final = path.join(dir, `header.${img.ext}`);
  const tmp = `${final}.${process.pid}.tmp`;
  await writeFile(tmp, img.bytes);
  await rename(tmp, final);
}

export async function removeCustomArt(dataDir: string, gameId: number): Promise<void> {
  await rm(customDir(dataDir, gameId), { recursive: true, force: true });
}

/** The custom cover for a game, served for the hero and header slots (not the logo), or null. */
export async function customArtFile(dataDir: string, gameId: number, kind: ArtKind): Promise<{ file: string; type: string } | null> {
  if (kind === "logo") return null;
  for (const ext of EXTS) {
    const file = path.join(customDir(dataDir, gameId), `header.${ext}`);
    try {
      await access(file);
      return { file, type: TYPES[ext] };
    } catch {
      /* next */
    }
  }
  return null;
}
