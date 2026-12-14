import { promisify } from "node:util";
import { brotliCompress, constants as z, gzip } from "node:zlib";
import type { MiddlewareHandler } from "hono";

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

/** JSON, text, JS, CSS, SVG, XML and web manifests. Images, fonts, archives and `text/event-stream` are never touched. */
const COMPRESSIBLE = /^\s*(?:text\/(?!event-stream)[^;\s]+|application\/(?:json|javascript|manifest\+json|xml)|[^;\s]+?\+(?:json|xml)|image\/svg\+xml)(?:[;\s]|$)/i;

export type Encoding = "br" | "gzip";

/** The best encoding the client accepts (brotli over gzip), honouring q-values, `*` and `identity;q=0`. */
export function pickEncoding(header: string | undefined | null): Encoding | undefined {
  if (!header) return undefined;
  const q = new Map<string, number>();
  for (const part of header.split(",")) {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    if (!name) continue;
    const qp = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    const v = qp ? Number(qp.slice(2)) : 1;
    q.set(name.trim(), Number.isFinite(v) ? v : 1);
  }
  const score = (e: string) => q.get(e) ?? q.get("*") ?? 0;
  const br = score("br");
  const gz = score("gzip") || score("x-gzip");
  if (br <= 0 && gz <= 0) return undefined;
  return br >= gz ? "br" : "gzip";
}

export function compressBuffer(body: Buffer | Uint8Array, enc: Encoding): Promise<Buffer> {
  // Quality 4 is ~gzip speed with a better ratio; static files are precompressed at the maximum at build time.
  return enc === "br"
    ? brotliAsync(body, { params: { [z.BROTLI_PARAM_QUALITY]: 4, [z.BROTLI_PARAM_SIZE_HINT]: body.length } })
    : gzipAsync(body, { level: 6 });
}

function addVary(h: Headers) {
  const v = h.get("vary");
  if (v === "*" || (v && /(?:^|,)\s*accept-encoding\s*(?:,|$)/i.test(v))) return;
  h.set("vary", v ? `${v}, Accept-Encoding` : "Accept-Encoding");
}

/**
 * Compresses text responses of at least `threshold` bytes with brotli or gzip (Hono's own `compress` has no brotli).
 * Skips responses that are already encoded (precompressed static files), partial, `no-transform`, or not text.
 */
export function compression(opts: { threshold?: number } = {}): MiddlewareHandler {
  const threshold = opts.threshold ?? 1024;
  return async (c, next) => {
    await next();
    const res = c.res;
    const h = res.headers;
    const type = h.get("content-type");
    if (!type || !COMPRESSIBLE.test(type)) return;
    addVary(h); // the answer depends on Accept-Encoding even when this client gets the plain one
    if (!res.body || res.status === 206 || res.status === 204 || res.status === 304) return;
    if (h.has("content-encoding") || h.has("transfer-encoding") || /(?:^|,)\s*no-transform\s*(?:,|$)/i.test(h.get("cache-control") ?? "")) return;
    const length = Number(h.get("content-length") ?? NaN);
    if (length < threshold) return;
    const enc = pickEncoding(c.req.header("accept-encoding"));
    if (!enc) return;
    // Assigning c.res copies the old headers over the new ones, so adjust the headers after assigning.
    if (c.req.method === "HEAD") {
      c.res = new Response(null, res);
      c.res.headers.delete("content-length");
      c.res.headers.set("content-encoding", enc);
      return;
    }
    const raw = Buffer.from(await res.arrayBuffer());
    if (raw.length < threshold) {
      c.res = new Response(raw, res);
      return;
    }
    const out = await compressBuffer(raw, enc);
    c.res = new Response(out, res);
    c.res.headers.set("content-encoding", enc);
    c.res.headers.set("content-length", String(out.length));
    const etag = c.res.headers.get("etag");
    if (etag && !etag.startsWith("W/")) c.res.headers.set("etag", `W/${etag}`);
  };
}
