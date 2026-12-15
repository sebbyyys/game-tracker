import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testApp } from "./app-helpers.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any;

describe("GET /api/stats/charts", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t.close());

  it("returns every series, empty on a fresh database, and is in the OpenAPI document", async () => {
    const d: J = await (await t.api("/api/stats/charts")).json();
    expect(d.today).toBe("2026-12-12");
    expect(d.hoursPerWeek).toHaveLength(26);
    expect(d.playCalendar.activeDays).toBe(0);
    expect(d.startedVsFinished).toHaveLength(12);
    expect(d.scoreSpread.rows).toHaveLength(10);
    expect(d.backlogOverTime.points).toHaveLength(12);
    expect(d.platformsPlayed.rows).toEqual([]);
    expect(d.timeline).toEqual({ years: [2026], entries: [] });
    expect(d.timeToFinish.buckets.map((b: J) => b.label)).toEqual(["Same day", "2\u20137 days", "1\u20134 weeks", "1\u20133 months", "3+ months"]);
    expect(d.timeToFinish.noStart).toBe(0);
    const doc: J = await (await t.app.request("/api/openapi.json")).json();
    expect(doc.paths["/api/stats/charts"].get).toBeTruthy();
  });

  it("counts logged sessions and honours ?today=", async () => {
    const g: J = await (await t.api("/api/games", { method: "POST", json: { title: "Chart game", platform: "PC" } })).json();
    const id = g.result?.id ?? g.id;
    await t.api(`/api/games/${id}/start`, { method: "POST", json: { target: "Main" } });
    const pt: J = await (await t.api(`/api/games/${id}`)).json();
    const ptId = pt.playthroughs[0].id;
    await t.api(`/api/playthroughs/${ptId}/sessions`, { method: "POST", json: { duration: "1h 30m", playedOn: "2026-12-10" } });
    const d: J = await (await t.api("/api/stats/charts")).json();
    expect(d.playCalendar.totalMinutes).toBe(90);
    expect(d.hoursPerWeek.at(-1).minutes).toBe(90);
    expect(d.platformsPlayed.rows).toEqual([{ platform: "PC", games: 1 }]);
    expect(d.timeline.entries).toMatchObject([{ gameId: id, title: "Chart game", state: "playing", end: "2026-12-12" }]);
    const later: J = await (await t.api("/api/stats/charts?today=2027-12-12")).json();
    expect(later.playCalendar.totalMinutes).toBe(0);
  });
});
