import { describe, expect, it } from "vitest";
import { testApp } from "./app-helpers.ts";

interface Finding {
  check: string;
  key: string;
  game: { id: number; title: string };
  other?: { id: number };
  section: string;
  issues: { kind: string; what?: string }[];
}
interface Check {
  checked: number;
  findings: Finding[];
  hidden: Finding[];
}

describe("GET /api/data/check", () => {
  it("reports what is wrong without changing anything, and keeps a finding marked as fine until it changes", async () => {
    const t = await testApp();
    const read = async () => (await (await t.api("/api/data/check")).json()) as Check;
    const create = async (json: object) => ((await (await t.api("/api/games", { method: "POST", json })).json()) as { result: { id: number } }).result.id;
    expect(await read()).toEqual({ checked: 0, findings: [], hidden: [] });

    const a = await create({ title: "Alpha", platform: "Linux", releaseYear: 2020 });
    const b = await create({ title: "alpha", platform: "Linux", releaseYear: 2020, hltbMain: 600, addedOn: "2027-01-01" });
    const before = await (await t.api("/api/activity")).json();
    const first = await read();
    expect(first.checked).toBe(2);
    expect(first.findings.map((f) => [f.check, f.game.id])).toEqual([
      ["length", a],
      ["duplicate", a],
      ["future", b],
    ]);
    expect(first.findings[1]!.other!.id).toBe(b);
    expect(first.findings[2]).toMatchObject({ section: "game", issues: [{ kind: "future", what: "added" }] });
    expect(await (await t.api("/api/activity")).json()).toEqual(before);

    const future = first.findings[2]!.key;
    const fine = await t.api("/api/data/check/fine", { method: "POST", json: { key: future, fine: true } });
    expect(fine.status).toBe(200);
    const { result, activityId } = (await fine.json()) as { result: { hidden: number }; activityId: number };
    expect(result.hidden).toBe(1);
    expect((await read()).hidden.map((f) => f.key)).toEqual([future]);
    expect((await read()).findings.map((f) => f.check)).toEqual(["length", "duplicate"]);
    const log = (await (await t.api("/api/activity")).json()) as { items: { summary: string }[] };
    expect(log.items[0]!.summary).toBe('Marked "alpha" as fine in Check my data');

    // Undo shows it again, and the other settings are untouched.
    expect((await t.api(`/api/activity/${activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect((await read()).hidden).toEqual([]);

    await t.api("/api/data/check/fine", { method: "POST", json: { key: future, fine: true } });
    await t.api(`/api/games/${b}`, { method: "PATCH", json: { addedOn: "2027-02-02" } });
    expect((await read()).findings.map((f) => f.check)).toEqual(["length", "duplicate", "future"]);

    // Showing again, and a key that is no longer there.
    const length = (await read()).findings[0]!.key;
    await t.api("/api/data/check/fine", { method: "POST", json: { key: length, fine: true } });
    await t.api("/api/data/check/fine", { method: "POST", json: { key: length, fine: false } });
    expect((await read()).hidden).toEqual([]);
    expect((await t.api("/api/data/check/fine", { method: "POST", json: { key: "length:999:abc", fine: true } })).status).toBe(404);
    expect((await t.api("/api/data/check/fine", { method: "POST", json: { key: "x".repeat(81), fine: false } })).status).toBe(400);
    await t.close();
  });

  it("needs sign-in", async () => {
    const t = await testApp();
    expect((await t.app.request("/api/data/check")).status).toBe(401);
    await t.close();
  });
});
