import { mkdtemp, readFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { games } from "../src/db/schema.ts";
import { Enricher } from "../src/enrich/enricher.ts";
import { isBlockedIp, setCustomNet, sniffCustom } from "../src/enrich/custom-art.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { testApp } from "./app-helpers.ts";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0]);
const AVIF = new Uint8Array([0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0, 0]);
const HTML = new TextEncoder().encode("<html>nope</html>");

interface Net {
  wiki: "article" | "none" | "nopicture" | "403";
  requests: string[];
}
/** Wikipedia (GTA VI) and nothing else; Steam and Backloggd know nothing. */
function fakeFetch(n: Net): FetchLike {
  return async (url) => {
    n.requests.push(url);
    const u = new URL(url);
    if (u.hostname === "en.wikipedia.org" && u.pathname === "/w/api.php") {
      if (n.wiki === "403") return new Response("blocked", { status: 403 });
      if (n.wiki === "none") return Response.json({ query: { search: [] } });
      return Response.json({ query: { search: [{ title: "Grand Theft Auto VI", pageid: 777 }] } });
    }
    if (u.hostname === "en.wikipedia.org") {
      return Response.json({
        type: "standard",
        description: "2026 action-adventure video game",
        pageid: 777,
        ...(n.wiki === "nopicture" ? {} : { originalimage: { source: "https://upload.wikimedia.org/wikipedia/en/gta6.jpg" } }),
      });
    }
    if (u.hostname === "upload.wikimedia.org") return new Response(JPEG, { headers: { "content-type": "image/jpeg" } });
    if (u.hostname === "store.steampowered.com") return Response.json({ items: [] });
    if (u.hostname === "backloggd.com") return Response.json({ suggestions: [] });
    return new Response("nope", { status: 404 });
  };
}

describe("not-on-Steam games get the newer art sources", () => {
  let dataDir: string;
  let t: Awaited<ReturnType<typeof testApp>>;
  let n: Net;
  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "gt-art2-"));
    n = { wiki: "article", requests: [] };
    t = await testApp({ DATA_DIR: dataDir }, { enricher: (db) => new Enricher({ db, dataDir, fetch: fakeFetch(n), gaps: { "*": 0 } }) });
  });
  afterEach(async () => {
    setCustomNet(null);
    await t.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const add = async (json: object) => ((await (await t.api("/api/games", { method: "POST", json })).json()) as any).result; // eslint-disable-line @typescript-eslint/no-explicit-any
  const game = async (id: number) => ((await (await t.api(`/api/games/${id}`)).json()) as any).game; // eslint-disable-line @typescript-eslint/no-explicit-any
  const row = async (id: number) => (await t.db.select().from(games).where(eq(games.id, id)))[0]!;
  const skipped = async (title: string, extra: Partial<typeof games.$inferInsert> = {}) => {
    const g = await add({ title });
    await t.db.update(games).set({ artStatus: "skipped", notOnSteam: true, enrichedAt: new Date(Date.now() - 10 * 86_400_000), ...extra }).where(eq(games.id, g.id));
    return g.id as number;
  };

  it("requeues skipped (not on Steam) games when the sources change, and they find Wikipedia art but stay not on Steam", async () => {
    const id = await skipped("GTA VI");
    expect(await t.enricher!.checkSources()).toBe(1);
    expect((await row(id)).artStatus).toBeNull();
    await t.enricher!.drain();
    expect(await row(id)).toMatchObject({ artStatus: "found", notOnSteam: true, steamAppId: null, artKinds: ["header"] });
    expect(n.requests.some((u) => u.includes("steampowered"))).toBe(false); // never re-linked to Steam
    expect((await t.api(`/api/games/${id}/art/header`)).status).toBe(200);
  });

  it("requeues skipped, errored and found-without-files games in the weekly batch, but not fresh ones or ones with art", async () => {
    const a = await skipped("Skipped Old");
    const b = await skipped("Errored Old", { artStatus: "error" });
    const c = await skipped("Found Empty", { artStatus: "found", artKinds: [], notOnSteam: false });
    const d = await skipped("Found With Art", { artStatus: "found", artKinds: ["header"], notOnSteam: false });
    const e = await skipped("Skipped Fresh", { enrichedAt: new Date() });
    expect(await t.enricher!.requeueStale(10)).toBe(3);
    for (const id of [a, b, c]) expect((await row(id)).artStatus).toBeNull();
    expect((await row(d)).artStatus).toBe("found");
    expect((await row(e)).artStatus).toBe("skipped");
  });

  it("'Fetch again' keeps the not-on-Steam mark; pinning or searching Steam clears it", async () => {
    const id = await skipped("GTA VI");
    await t.api(`/api/games/${id}/enrich`, { method: "POST", json: {} });
    expect(await row(id)).toMatchObject({ notOnSteam: true, artStatus: null });
    await t.api(`/api/games/${id}/enrich`, { method: "POST", json: { steamAppId: null } });
    expect(await row(id)).toMatchObject({ notOnSteam: false });
  });

  it("writes a per-game report of what each source said, and serves it", async () => {
    const id = await skipped("GTA VI");
    await t.enricher!.requeueStale();
    await t.enricher!.drain();
    const r = (await (await t.api(`/api/games/${id}/art/report`)).json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(r.custom).toBe(false);
    expect(r.report).toMatchObject({ steam: "not on Steam", steamgriddb: "no key", igdb: "no key", wikipedia: "found" });
    expect(Date.parse(r.report.checkedAt)).toBeGreaterThan(0);
    expect(JSON.stringify(r)).not.toMatch(/https?:/);
  });

  it.each([
    ["none", "no article"],
    ["nopicture", "no picture"],
    ["403", "blocked (HTTP 403)"],
  ] as const)("reports Wikipedia as %s -> %s", async (mode, text) => {
    n.wiki = mode;
    const id = await skipped("GTA VI");
    await t.enricher!.requeueStale();
    await t.enricher!.drain();
    const r = (await (await t.api(`/api/games/${id}/art/report`)).json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(r.report.wikipedia).toBe(text);
    expect((await row(id)).artStatus).toBe("skipped");
  });

  it("returns a null report before any lookup and 404 for unknown games", async () => {
    const g = await add({ title: "Never Looked Up" });
    expect(await (await t.api(`/api/games/${g.id}/art/report`)).json()).toEqual({ report: null, custom: false });
    expect((await t.api("/api/games/999999/art/report")).status).toBe(404);
  });

  // --- custom cover ---------------------------------------------------------------------------------------
  const upload = (id: number, bytes: Uint8Array, type = "image/png") => t.api(`/api/games/${id}/art/custom`, { method: "POST", body: bytes, headers: { "content-type": type } });

  it("sniffs types from the bytes, not the header", async () => {
    expect([JPEG, PNG, GIF, AVIF, HTML].map(sniffCustom)).toEqual(["jpg", "png", "gif", "avif", null]);
    const g = await add({ title: "Upload Game" });
    expect((await upload(g.id, HTML, "image/png")).status).toBe(400);
    expect((await upload(g.id, new Uint8Array(0))).status).toBe(400);
    expect((await upload(g.id, new Uint8Array(8 * 1024 * 1024 + 1).fill(0xff).map((_, i) => (i < 3 ? [0xff, 0xd8, 0xff][i]! : 0)), "image/jpeg")).status).toBe(400);
    expect((await upload(g.id, PNG, "text/plain")).status).toBe(400);
    const ok = await upload(g.id, GIF, "image/jpeg"); // header lies; bytes say gif
    expect(ok.status).toBe(200);
    const res = await t.api(`/api/games/${g.id}/art/header`);
    expect(res.headers.get("content-type")).toBe("image/gif");
  });

  it("accepts a multipart upload, serves it for hero and header, and bumps artVersion", async () => {
    const g = await add({ title: "Multipart Game" });
    const fd = new FormData();
    fd.set("file", new File([PNG], "cover.png", { type: "image/png" }));
    const res = await t.api(`/api/games/${g.id}/art/custom`, { method: "POST", body: fd });
    expect(res.status).toBe(200);
    const after = (await res.json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(after).toMatchObject({ artStatus: "found", artKinds: ["hero", "header"], artVersion: 1 });
    expect(new Uint8Array(await (await t.api(`/api/games/${g.id}/art/hero?v=1`)).arrayBuffer())).toEqual(PNG);
    expect((await t.api(`/api/games/${g.id}/art/logo`)).status).toBe(404);
    await access(path.join(dataDir, "art", "custom", String(g.id), "cover.png")); // no readable size: the tall slot
    expect(((await (await t.api(`/api/games/${g.id}/art/report`)).json()) as any).custom).toBe(true); // eslint-disable-line @typescript-eslint/no-explicit-any
  });

  it("custom art wins over Wikipedia and is never overwritten by the enricher; removing it requeues", async () => {
    const g = await add({ title: "GTA VI" });
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artKinds: ["header"] });
    await upload(g.id, PNG);
    await t.api(`/api/games/${g.id}/enrich`, { method: "POST", json: {} });
    n.requests.length = 0;
    await t.enricher!.drain();
    // One picture and nothing fetched on file (fetching again dropped it): art is looked up for the other spots, yours still wins.
    expect(await game(g.id)).toMatchObject({ artStatus: "found", artKinds: ["hero", "header"] });
    expect(new Uint8Array(await (await t.api(`/api/games/${g.id}/art/header`)).arrayBuffer())).toEqual(PNG);

    const del = await t.api(`/api/games/${g.id}/art/custom`, { method: "DELETE" });
    expect(del.status).toBe(200);
    expect(await row(g.id)).toMatchObject({ artStatus: null, artKinds: ["header"] }); // the fetched Wikipedia cover is still there
    await expect(access(path.join(dataDir, "art", "custom", String(g.id)))).rejects.toThrow();
    await t.enricher!.drain();
    expect(await game(g.id)).toMatchObject({ artStatus: "found", artKinds: ["header"] });
    expect(new Uint8Array(await (await t.api(`/api/games/${g.id}/art/header`)).arrayBuffer())).toEqual(JPEG);
  });

  // --- link download and the SSRF guard ---------------------------------------------------------------------
  const link = (id: number, url: string) => t.api(`/api/games/${id}/art/custom`, { method: "POST", json: { url } });
  const msg = async (r: Response) => ((await r.json()) as { error?: { message?: string }; message?: string }).error?.message ?? "";

  it("recognises private, loopback and link-local addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "224.0.0.1"])
      expect(isBlockedIp(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "172.32.0.1", "93.184.216.34", "2606:4700:4700::1111"]) expect(isBlockedIp(ip), ip).toBe(false);
  });

  it("refuses non-http links, local names, literal private IPs and names that resolve to private IPs", async () => {
    const g = await add({ title: "Link Game" });
    let fetched = 0;
    setCustomNet({
      fetch: async () => (fetched++, new Response(PNG, { headers: { "content-type": "image/png" } })),
      resolve: async (h) => (h === "evil.example" ? ["93.184.216.34", "10.0.0.5"] : ["93.184.216.34"]),
    });
    for (const u of ["file:///etc/passwd", "ftp://example.com/a.png", "javascript:alert(1)", "http://localhost/a.png", "http://foo.localhost/a.png", "http://127.0.0.1/a.png", "http://[::1]/a.png", "http://169.254.169.254/latest/meta-data", "http://192.168.1.10/a.png", "http://evil.example/a.png", "http://user:pw@example.com/a.png", "not a url"]) {
      const r = await link(g.id, u);
      expect(r.status, u).toBe(400);
    }
    expect(fetched).toBe(0);
    expect((await link(g.id, "https://example.com/ok.png")).status).toBe(200);
    expect(fetched).toBe(1);
  });

  it("re-checks every redirect hop and stops after 3 redirects", async () => {
    const g = await add({ title: "Redirect Game" });
    const seen: string[] = [];
    setCustomNet({
      resolve: async (h) => (h === "internal.example" ? ["10.0.0.9"] : ["93.184.216.34"]),
      fetch: async (url) => {
        seen.push(url);
        const u = new URL(url);
        if (u.pathname === "/to-internal") return new Response(null, { status: 302, headers: { location: "http://internal.example/secret.png" } });
        if (u.pathname === "/to-metadata") return new Response(null, { status: 301, headers: { location: "http://169.254.169.254/" } });
        if (u.pathname.startsWith("/hop")) return new Response(null, { status: 302, headers: { location: `/hop${Number(u.pathname.slice(4)) + 1}` } });
        if (u.pathname === "/two") return new Response(null, { status: 302, headers: { location: "/final.png" } });
        return new Response(PNG, { headers: { "content-type": "image/png" } });
      },
    });
    expect((await link(g.id, "https://example.com/to-internal")).status).toBe(400);
    expect(seen).toEqual(["https://example.com/to-internal"]); // the internal host was never contacted
    expect((await link(g.id, "https://example.com/to-metadata")).status).toBe(400);
    expect((await link(g.id, "https://example.com/hop1")).status).toBe(400); // hop1 -> hop2 -> hop3 -> hop4 -> too many
    expect(await msg(await link(g.id, "https://example.com/hop1"))).toContain("redirects");
    expect((await link(g.id, "https://example.com/two")).status).toBe(200);
  });

  it("rejects wrong content types, oversized bodies, HTML dressed up as an image, and failed downloads", async () => {
    const g = await add({ title: "Bad Link Game" });
    const mode: { v: string } = { v: "html-type" };
    setCustomNet({
      resolve: async () => ["93.184.216.34"],
      fetch: async () => {
        switch (mode.v) {
          case "html-type":
            return new Response(PNG, { headers: { "content-type": "text/html" } });
          case "fake-image":
            return new Response(HTML, { headers: { "content-type": "image/png" } });
          case "big-header":
            return new Response(PNG, { headers: { "content-type": "image/png", "content-length": String(9 * 1024 * 1024) } });
          case "big-stream": {
            const chunk = new Uint8Array(1024 * 1024).fill(1);
            chunk.set(PNG);
            let sent = 0;
            return new Response(new ReadableStream({ pull: (c) => (sent++ < 10 ? c.enqueue(chunk) : c.close()) }), { headers: { "content-type": "image/png" } });
          }
          case "404":
            return new Response("no", { status: 404 });
          default:
            throw new Error("timeout");
        }
      },
    });
    for (const m of ["html-type", "fake-image", "big-header", "big-stream", "404", "throws"]) {
      mode.v = m;
      expect((await link(g.id, "https://example.com/x")).status, m).toBe(400);
    }
    expect(await row(g.id)).toMatchObject({ artKinds: [], artVersion: 0 });
  });

  it("stores a downloaded link under art/custom and removes it again", async () => {
    const g = await add({ title: "Good Link Game" });
    setCustomNet({ resolve: async () => ["93.184.216.34"], fetch: async () => new Response(JPEG, { headers: { "content-type": "image/jpeg; charset=binary" } }) });
    expect((await link(g.id, "https://example.com/c.jpg")).status).toBe(200);
    expect(new Uint8Array(await readFile(path.join(dataDir, "art", "custom", String(g.id), "cover.jpg")))).toEqual(JPEG);
    expect((await t.api(`/api/games/${g.id}/art/custom`, { method: "DELETE" })).status).toBe(200);
    expect(await row(g.id)).toMatchObject({ artKinds: [] });
  });
});
