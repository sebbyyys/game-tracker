import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@gt/core/server";
import { testApp } from "./app-helpers.ts";

type T = Awaited<ReturnType<typeof testApp>>;
type Err = { error: { code: string; message: string } };
let t: T;

beforeEach(async () => {
  t = await testApp();
});
afterEach(async () => {
  await t.close();
});

const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("settings API", () => {
  it("reads defaults with the effective stats year", async () => {
    const r = await t.api("/api/settings");
    expect(r.status).toBe(200);
    expect(await body(r)).toEqual({ ...DEFAULT_SETTINGS, effectiveStatsYear: 2026 });
  });

  it("merges a partial update and validates the result", async () => {
    const r = await t.api("/api/settings", { method: "PUT", json: { yearlyGoal: 52, statsYear: 2025, releaseEras: [2000, 1990, 2000] } });
    expect(r.status).toBe(200);
    const b = await body(r);
    expect(b.activityId).toEqual(expect.any(Number));
    expect(b.result).toMatchObject({ yearlyGoal: 52, statsYear: 2025, effectiveStatsYear: 2025, releaseEras: [1990, 2000], hoursPerWeek: 10 });
    expect(await body(await t.api("/api/settings"))).toMatchObject({ yearlyGoal: 52, platforms: DEFAULT_SETTINGS.platforms });
  });

  it("round-trips the backlog weights and saved views", async () => {
    const view = { id: "v1", name: "Short", q: "", own: "owned", tags: [], filters: { length: ["Short (under 10h)"] }, sort: { id: "main", desc: false } };
    const r = await t.api("/api/settings", { method: "PUT", json: { backlog: { views: [view], whatNext: { price: 2 } } } });
    expect(r.status).toBe(200);
    const b = (await body(await t.api("/api/settings"))).backlog;
    expect(b.views).toEqual([view]);
    expect(b.whatNext).toEqual({ ...DEFAULT_SETTINGS.backlog.whatNext, price: 2 });
    const reset = await t.api("/api/settings", { method: "PUT", json: { backlog: { views: [] } } });
    const rb = (await body(reset)).result.backlog;
    expect(rb.views).toEqual([]);
    expect(rb.whatNext.price).toBe(2);
    expect((await t.api("/api/settings", { method: "PUT", json: { backlog: { whatNext: { price: 9 } } } })).status).toBe(400);
  });

  it("rejects invalid settings with a plain sentence", async () => {
    const cases: [unknown, string][] = [
      [{ yearlyGoal: 0 }, "Yearly goal must be at least 1."],
      [{ yearlyGoal: "lots" }, "Yearly goal must be a number."],
      [{ hoursPerWeek: 200 }, "Hours per week must be at most 168."],
      [{ lengthBuckets: [] }, "Length buckets needs at least 1 entry."],
    ];
    for (const [json, msg] of cases) {
      const r = await t.api("/api/settings", { method: "PUT", json });
      expect(r.status, JSON.stringify(json)).toBe(400);
      const e = await body<Err>(r);
      expect(e.error.code).toBe("validation");
      expect(e.error.message).toBe(msg);
    }
    expect((await body(await t.api("/api/settings"))).yearlyGoal).toBe(40);
  });

  it("undoes a settings change", async () => {
    const { activityId } = await body(await t.api("/api/settings", { method: "PUT", json: { yearlyGoal: 12 } }));
    expect((await t.api(`/api/activity/${activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect((await body(await t.api("/api/settings"))).yearlyGoal).toBe(40);
  });
});
