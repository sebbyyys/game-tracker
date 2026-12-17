import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { playSessions } from "../src/db/schema.ts";
import { testApp } from "./app-helpers.ts";

let t: Awaited<ReturnType<typeof testApp>>;
beforeEach(async () => {
  t = await testApp();
});
afterEach(async () => {
  await t.close();
});
const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any

async function game(title: string) {
  const g = (await body(await t.api("/api/games", { method: "POST", json: { title, platform: "PC" } }))).result;
  const started = await body(await t.api(`/api/games/${g.id}/start`, { method: "POST", json: { target: "Main" } }));
  const detail = await body(await t.api(`/api/games/${g.id}`));
  return { id: g.id as number, pt: detail.playthroughs[0].id as number, started };
}

describe("GET /api/calendar", () => {
  it("sums Steam and hand-logged time per day and game, and filters by game", async () => {
    const a = await game("Alpha");
    const b = await game("Beta");
    await t.db.insert(playSessions).values({ playthroughId: a.pt, playedOn: "2026-12-10", minutes: 60, source: "steam", note: "From Steam" });
    await t.api(`/api/playthroughs/${a.pt}/sessions`, { method: "POST", json: { duration: 20, playedOn: "2026-12-10" } });
    await t.api(`/api/playthroughs/${a.pt}/sessions`, { method: "POST", json: { duration: 10, playedOn: "2026-12-10" } });
    await t.api(`/api/playthroughs/${b.pt}/sessions`, { method: "POST", json: { duration: 45, playedOn: "2026-12-10" } });
    await t.api(`/api/playthroughs/${b.pt}/sessions`, { method: "POST", json: { duration: 30, playedOn: "2026-12-11" } });
    await t.api(`/api/playthroughs/${b.pt}/sessions`, { method: "POST", json: { duration: 99, playedOn: "2026-11-01" } });

    const r = await body(await t.api("/api/calendar?from=2026-12-01&to=2026-12-31"));
    expect(r.totalMin).toBe(165);
    expect(r.daysPlayed).toBe(2);
    expect(r.days.map((d: { date: string }) => d.date)).toEqual(["2026-12-10", "2026-12-11"]);
    const d10 = r.days[0];
    expect(d10.minutes).toBe(135);
    expect(d10.games).toHaveLength(2);
    expect(d10.games[0]).toMatchObject({ gameId: a.id, title: "Alpha", platform: "PC", status: "playing", minutes: 90, steamMin: 60, manualMin: 30, playthroughId: a.pt });
    expect(d10.games[0].entries).toHaveLength(3);
    expect(d10.games[1]).toMatchObject({ gameId: b.id, minutes: 45, steamMin: 0, manualMin: 45 });

    const only = await body(await t.api(`/api/calendar?from=2026-12-01&to=2026-12-31&gameId=${b.id}`));
    expect(only.totalMin).toBe(75);
    expect(only.days.every((d: { games: { gameId: number }[] }) => d.games.every((g) => g.gameId === b.id))).toBe(true);
  });

  it("leaves out deleted games and returns an empty range as no days", async () => {
    const a = await game("Gone");
    await t.api(`/api/playthroughs/${a.pt}/sessions`, { method: "POST", json: { duration: 20, playedOn: "2026-12-10" } });
    await t.api(`/api/games/${a.id}`, { method: "DELETE" });
    const r = await body(await t.api("/api/calendar?from=2026-12-01&to=2026-12-31"));
    expect(r).toMatchObject({ days: [], totalMin: 0, daysPlayed: 0 });
  });

  it("checks the range", async () => {
    const bad = async (q: string) => t.api(`/api/calendar?${q}`);
    expect((await bad("from=2026-12-01")).status).toBe(400);
    expect((await bad("from=2026-12-05&to=2026-12-01")).status).toBe(400);
    expect((await bad("from=2026-12-01&to=2026-02-30")).status).toBe(400);
    const long = await bad("from=2025-01-01&to=2026-12-31");
    expect(long.status).toBe(400);
    expect((await body(long)).error.message).toMatch(/at most 400/);
    expect((await bad("from=2026-01-01&to=2027-02-04")).status).toBe(200);
  });
});
