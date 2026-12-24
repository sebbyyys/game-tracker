import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { todayIn } from "@gt/core";
import { testApp } from "./app-helpers.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any;

describe("GET /api/stats/insights", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t.close());

  const get = async (query = "") => (await t.api(`/api/stats/insights${query}`)).json() as Promise<J>;
  const add = async (title: string, over: Record<string, unknown> = {}) => {
    const g: J = await (await t.api("/api/games", { method: "POST", json: { title, ...over } })).json();
    return (g.result?.id ?? g.id) as number;
  };

  it("is empty on a fresh database and is in the OpenAPI document", async () => {
    const d = await get();
    expect(d.lookBack).toEqual([]);
    expect(d.backlogAge).toMatchObject({ total: 0, known: 0, unknownImport: 0, unknownNoDate: 0, median: null, oldest: [] });
    expect(d.genres).toEqual({ rows: [], known: 0, unknown: 0 });
    expect(d.releaseAge).toMatchObject({ total: 0, groups: [{ id: "new", minutes: 0 }, { id: "recent", minutes: 0 }, { id: "older", minutes: 0 }, { id: "classic", minutes: 0 }] });
    expect(d.habits).toEqual({ weeks: 0, usual: null, lately: null, weekdaysFrom: null, weekdays: [], favourite: null });
    const doc: J = await (await t.app.request("/api/openapi.json")).json();
    expect(doc.paths["/api/stats/insights"].get).toBeTruthy();
  });

  it("looks back from ?today=, leaving out deleted games", async () => {
    const id = await add("Looked back", { addedOn: "2024-03-01" });
    await t.api(`/api/games/${id}/start`, { method: "POST", json: { target: "Main", startedOn: "2026-06-10" } });
    const d = await get();
    expect(d.lookBack).toEqual([{ gameId: id, title: "Looked back", kind: "started", date: "2026-06-10", monthsAgo: 6, exact: false, score: null }]);
    expect((await get("?today=2027-03-15")).lookBack).toEqual([]);
    await t.api(`/api/games/${id}`, { method: "DELETE" });
    expect((await get()).lookBack).toEqual([]);
  });

  it("counts an import day as unknown by the day the rows were made", async () => {
    const importDay = todayIn(t.env.TZ);
    for (let i = 0; i < 20; i++) await add(`Imported ${i}`, { addedOn: importDay });
    const older = await add("Waiting since 2025", { addedOn: "2025-01-05" });
    await add("No date", { addedOn: null });
    const a = (await get()).backlogAge;
    expect(a).toMatchObject({ total: 22, known: 1, unknownImport: 20, unknownNoDate: 1 });
    expect(a.oldest).toMatchObject([{ gameId: older, since: "2025-01-05", months: 23 }]);
  });

  it("counts genres from what you own", async () => {
    const before = (await get()).genres;
    await add("Has a genre", { genre: "Puzzle" });
    await add("Wished for", { genre: "Puzzle", owned: false });
    expect((await get()).genres).toEqual({ rows: [{ name: "Puzzle", owned: 1, started: 0, finished: 0 }], known: before.known + 1, unknown: before.unknown });
  });

  it("splits the stats year's play time by how old each game was", async () => {
    const id = await add("Old favourite", { releaseYear: 2012 });
    const started: J = await (await t.api(`/api/games/${id}/start`, { method: "POST", json: { target: "Main", startedOn: "2025-01-02" } })).json();
    const run = started.result.playthrough.id as number;
    await t.api(`/api/playthroughs/${run}/sessions`, { method: "POST", json: { minutes: 45, playedOn: "2025-02-01" } });
    const year = (await get("?today=2025-06-01")).releaseAge;
    expect(year).toMatchObject({ year: 2025, total: 45 });
    expect(year.groups.find((g: J) => g.id === "classic").minutes).toBe(45);
    expect((await get("?today=2024-06-01")).releaseAge.total).toBe(0);
  });

  it("works out playing habits from the days played, leaving out deleted games", async () => {
    // A later year, so only these sessions fall in the 12 months.
    const play = async (title: string, days: [string, number][]) => {
      const id = await add(title);
      const started: J = await (await t.api(`/api/games/${id}/start`, { method: "POST", json: { target: "Main", startedOn: days[0]![0] } })).json();
      for (const [playedOn, minutes] of days) await t.api(`/api/playthroughs/${started.result.playthrough.id}/sessions`, { method: "POST", json: { minutes, playedOn } });
      return id;
    };
    // Eight Saturdays in a row from 2 January 2027, two rows on each.
    const saturdays = Array.from({ length: 8 }, (_, i) => new Date(Date.UTC(2027, 0, 2 + 7 * i)).toISOString().slice(0, 10));
    await play("Saturday game", saturdays.flatMap((d): [string, number][] => [[d, 40], [d, 20]]));
    const gone = await play("Deleted game", saturdays.map((d): [string, number] => [d, 600]));
    await t.api(`/api/games/${gone}`, { method: "DELETE" });
    const h = (await get("?today=2027-02-24")).habits;
    // 8 Saturdays of 60 minutes among the 52 of the year; the deleted game's 600 are not there.
    expect(h.weekdays[5]).toEqual({ minutes: 9, played: 8, days: 52 });
    expect(h).toMatchObject({ weekdaysFrom: "2026-02-25", favourite: 5 });
    expect(h.weeks).toBe(52);
  });
});
