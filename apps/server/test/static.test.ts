import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { serveWebApp } from "../src/http/static.ts";

describe("web UI serving", () => {
  let dir: string;
  let app: Hono;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "gt-static-"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "index.html"), "<!doctype html><html><head></head><body>app</body></html>");
    writeFileSync(join(dir, "assets", "index-abc123.js"), "console.log(1)");
    writeFileSync(join(dir, "gt-launchers.py"), "#!/usr/bin/env python3\n");
    app = new Hono();
    serveWebApp(app, { staticDir: dir, base: "", version: "test" });
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("serves an existing hashed asset", async () => {
    const r = await app.request("/assets/index-abc123.js");
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("console.log(1)");
  });

  it("answers 404, not index.html, for an asset that no longer exists", async () => {
    const r = await app.request("/assets/index-gone.js");
    expect(r.status).toBe(404);
    expect(r.headers.get("content-type") ?? "").not.toContain("text/html");
    expect(await r.text()).not.toContain("<html");
  });

  it("tells the client up front when there is no login", async () => {
    const open = new Hono();
    serveWebApp(open, { staticDir: dir, base: "", version: "test", authMode: "none" });
    expect(await (await open.request("/")).text()).toContain('<meta name="gt-auth" content="none">');
    expect(await (await app.request("/")).text()).not.toContain("gt-auth");
  });

  it("serves a file from the web folder, such as the launcher script, not the SPA page", async () => {
    const r = await app.request("/gt-launchers.py");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type") ?? "").not.toContain("text/html");
    expect(await r.text()).toBe("#!/usr/bin/env python3\n");
  });

  it("still falls back to the SPA for client-side routes", async () => {
    const r = await app.request("/backlog");
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("gt-base");
  });
});
