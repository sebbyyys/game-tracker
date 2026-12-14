import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { compression, pickEncoding } from "../src/http/compress.ts";
import { testApp } from "./app-helpers.ts";

const get = (t: Awaited<ReturnType<typeof testApp>>, path: string, enc?: string, extra: Record<string, string> = {}) =>
  t.api(path, { headers: { ...(enc ? { "accept-encoding": enc } : {}), ...extra } });

describe("pickEncoding", () => {
  it("prefers brotli, falls back to gzip, honours q-values", () => {
    expect(pickEncoding("gzip, deflate, br, zstd")).toBe("br");
    expect(pickEncoding("gzip")).toBe("gzip");
    expect(pickEncoding("gzip;q=1.0, br;q=0.5")).toBe("gzip");
    expect(pickEncoding("br;q=0, gzip")).toBe("gzip");
    expect(pickEncoding("*")).toBe("br");
    expect(pickEncoding("identity")).toBeUndefined();
    expect(pickEncoding("deflate")).toBeUndefined();
    expect(pickEncoding(undefined)).toBeUndefined();
  });
});

describe("API compression", () => {
  it("sends brotli when accepted, with Vary and the original content type", async () => {
    const t = await testApp();
    const plain = await get(t, "/api/openapi.json");
    const raw = await plain.text();
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(plain.headers.get("vary")).toMatch(/accept-encoding/i);
    expect(raw.length).toBeGreaterThan(1024);

    const r = await get(t, "/api/openapi.json", "gzip, deflate, br");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-encoding")).toBe("br");
    expect(r.headers.get("vary")).toMatch(/accept-encoding/i);
    expect(r.headers.get("content-type")).toMatch(/^application\/json/);
    const body = Buffer.from(await r.arrayBuffer());
    expect(Number(r.headers.get("content-length"))).toBe(body.length);
    expect(body.length).toBeLessThan(raw.length / 2);
    expect(brotliDecompressSync(body).toString("utf8")).toBe(raw);
    await t.close();
  });

  it("falls back to gzip, and to identity when nothing is accepted", async () => {
    const t = await testApp();
    const raw = await (await get(t, "/api/openapi.json")).text();
    const gz = await get(t, "/api/openapi.json", "gzip");
    expect(gz.headers.get("content-encoding")).toBe("gzip");
    expect(gunzipSync(Buffer.from(await gz.arrayBuffer())).toString("utf8")).toBe(raw);
    const id = await get(t, "/api/openapi.json", "identity");
    expect(id.headers.get("content-encoding")).toBeNull();
    expect(await id.text()).toBe(raw);
    await t.close();
  });

  it("compresses authenticated API JSON and keeps no-store", async () => {
    const t = await testApp();
    const r = await get(t, "/api/settings", "br");
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const text = r.headers.get("content-encoding") ? brotliDecompressSync(Buffer.from(await r.arrayBuffer())).toString("utf8") : await r.text();
    expect(() => JSON.parse(text)).not.toThrow();
    await t.close();
  });

  it("leaves small responses alone", async () => {
    const t = await testApp();
    const r = await t.app.request("/healthz", { headers: { "accept-encoding": "br, gzip" } });
    expect(r.headers.get("content-encoding")).toBeNull();
    expect(await r.json()).toMatchObject({ status: "ok" });
    await t.close();
  });
});

describe("compression middleware rules", () => {
  const big = "x".repeat(5000);
  const mk = () => {
    const app = new Hono();
    app.use("*", compression());
    app.get("/json", (c) => c.json({ big }));
    app.get("/sse", (c) => c.body(big, 200, { "content-type": "text/event-stream" }));
    app.get("/png", (c) => c.body(big, 200, { "content-type": "image/png" }));
    app.get("/svg", (c) => c.body(big, 200, { "content-type": "image/svg+xml" }));
    app.get("/encoded", (c) => c.body(big, 200, { "content-type": "text/javascript", "content-encoding": "br" }));
    app.get("/notransform", (c) => c.body(big, 200, { "content-type": "text/plain", "cache-control": "no-transform" }));
    app.get("/etag", (c) => c.body(big, 200, { "content-type": "text/plain", etag: '"abc"' }));
    return app;
  };
  const ask = (path: string, init: RequestInit = {}) => mk().request(path, { ...init, headers: { "accept-encoding": "br, gzip" } });

  it("never compresses event streams, images or already-encoded bodies", async () => {
    expect((await ask("/sse")).headers.get("content-encoding")).toBeNull();
    expect((await ask("/png")).headers.get("content-encoding")).toBeNull();
    expect((await ask("/encoded")).headers.get("content-encoding")).toBe("br");
    expect((await ask("/notransform")).headers.get("content-encoding")).toBeNull();
  });

  it("compresses SVG, and weakens ETags", async () => {
    expect((await ask("/svg")).headers.get("content-encoding")).toBe("br");
    expect((await ask("/etag")).headers.get("etag")).toBe('W/"abc"');
  });

  it("answers HEAD with the headers and no body", async () => {
    const r = await ask("/json", { method: "HEAD" });
    expect(r.headers.get("content-encoding")).toBe("br");
    expect(await r.text()).toBe("");
  });
});
