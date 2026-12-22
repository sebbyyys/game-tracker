import { describe, expect, it } from "vitest";
import { findScalarBundle } from "../src/routes/docs.ts";
import { testApp } from "./app-helpers.ts";

describe("API docs", () => {
  it("serves a valid OpenAPI 3.1 document without auth", async () => {
    const t = await testApp();
    const r = await t.app.request("/api/openapi.json");
    expect(r.status).toBe(200);
    const doc = JSON.parse(await r.text());
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info).toMatchObject({ title: "Game Tracker API", version: "test" });
    expect(doc.info.description).toContain("Authorization: Bearer <API_TOKEN>");
    expect(doc.servers).toEqual([{ url: "/" }]);
    expect(doc.components.securitySchemes).toEqual({
      bearerAuth: expect.objectContaining({ type: "http", scheme: "bearer" }),
      cookieAuth: expect.objectContaining({ type: "apiKey", in: "cookie", name: "gt_session" }),
    });
    expect(doc.security).toEqual([{ bearerAuth: [] }, { cookieAuth: [] }]);
    for (const p of [
      "/api/lookup/{id}/promote",
      "/api/lookup/{id}/fill",
      "/api/achievements/summary",
      "/api/settings",
      "/api/activity/{id}/undo",
      "/api/backup",
      "/api/restore",
      "/api/import/seed",
      "/api/import/sheet",
      "/api/backups/{name}",
    ]) {
      expect(doc.paths, p).toHaveProperty([p]);
    }
    const promote = doc.paths["/api/lookup/{id}/promote"].post;
    expect(promote.tags).toEqual(["Lookup"]);
    expect(promote.summary).toBeTruthy();
    expect(promote.description).toBeTruthy();
    expect(doc.tags.find((x: { name: string }) => x.name === "Lookup").description).toMatch(/Duplicate/);
    expect(doc.components.schemas).toHaveProperty("LookupItem");
    const upcoming = doc.paths["/api/releases/upcoming"].get;
    expect(upcoming.parameters).toEqual([expect.objectContaining({ name: "recentDays", in: "query", required: false })]);
    expect(upcoming.description).toContain("recentDays");
    await t.close();
  });

  it("uses BASE_PATH as the server url", async () => {
    const t = await testApp({ BASE_PATH: "/games" });
    const doc = (await (await t.app.request("/games/api/openapi.json")).json()) as { servers: unknown };
    expect(doc.servers).toEqual([{ url: "/games" }]);
    await t.close();
  });

  it("serves the reference page and the local Scalar bundle", async () => {
    const t = await testApp();
    const r = await t.app.request("/api/docs");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/text\/html/);
    const html = await r.text();
    expect(html).toContain('data-url="openapi.json"');
    expect(html).toContain('src="docs/scalar.js"');
    expect(html).not.toMatch(/https?:\/\//);
    const csp = r.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/https?:|unsafe-eval/);

    expect(findScalarBundle()).toMatch(/standalone\.js$|scalar\.js$/);
    const js = await t.app.request("/api/docs/scalar.js", { headers: { "accept-encoding": "gzip" } });
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toMatch(/javascript/);
    expect(js.headers.get("content-encoding")).toBe("gzip");
    await t.close();
  });
});
