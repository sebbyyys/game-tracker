import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { achievements } from "../src/db/schema.ts";
import { testApp } from "./app-helpers.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const json = async (r: Response) => (await r.json()) as any;
let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

describe("POST /api/games/{id}/achievements/import", () => {
  it("creates, is idempotent, never overwrites text and undoes", async () => {
    const t = await testApp();
    close = t.close;
    const g = (await json(await t.api("/api/games", { method: "POST", json: { title: "Xbox Game" } }))).result;
    await t.api("/api/achievements", { method: "POST", json: { gameId: g.id, name: "Mine", description: "My own words" } });
    await t.api("/api/achievements", { method: "POST", json: { gameId: g.id, name: "Blank" } });
    const post = (rows: unknown[]) => t.api(`/api/games/${g.id}/achievements/import`, { method: "POST", json: { rows } });
    const rows = [
      { name: "First Blood", description: "Win a fight." },
      { name: "  first   blood ", description: "dupe in the list" },
      { name: "Secret", hidden: true, unlocked: true, unlockedOn: "2026-12-01" },
      { name: "MINE", description: "Theirs" },
      { name: "blank", description: "Filled in" },
    ];
    const res = await post(rows);
    expect(res.status).toBe(200);
    const out = await json(res);
    expect(out.result).toEqual({ created: 2, updated: 1, unchanged: 1 });
    const list = await t.db.select().from(achievements).where(eq(achievements.gameId, g.id));
    const by = new Map(list.map((r) => [r.name, r]));
    expect(list).toHaveLength(4);
    expect(by.get("Mine")!.description).toBe("My own words");
    expect(by.get("Blank")!.description).toBe("Filled in");
    expect(by.get("First Blood")).toMatchObject({ description: "Win a fight.", status: "Locked", type: "Base", steamApiName: null });
    expect(by.get("Secret")).toMatchObject({ status: "Unlocked", unlockedOn: "2026-12-01", hidden: true });
    // Same list again: nothing to add, no new activity.
    expect((await post(rows)).status).toBe(400);
    expect(await t.db.select().from(achievements).where(eq(achievements.gameId, g.id))).toHaveLength(4);
    // One undo reverses all of it.
    expect((await t.api(`/api/activity/${out.activityId}/undo`, { method: "POST" })).status).toBe(200);
    const back = await t.db.select().from(achievements).where(eq(achievements.gameId, g.id));
    expect(back.map((r) => r.name).sort()).toEqual(["Blank", "Mine"]);
    expect(back.find((r) => r.name === "Blank")!.description).toBeNull();
  });
  it("validates rows and the game", async () => {
    const t = await testApp();
    close = t.close;
    const g = (await json(await t.api("/api/games", { method: "POST", json: { title: "G" } }))).result;
    expect((await t.api(`/api/games/${g.id}/achievements/import`, { method: "POST", json: { rows: [] } })).status).toBe(400);
    expect((await t.api(`/api/games/${g.id}/achievements/import`, { method: "POST", json: { rows: [{ name: "" }] } })).status).toBe(400);
    expect((await t.api(`/api/games/${g.id}/achievements/import`, { method: "POST", json: { rows: Array.from({ length: 2001 }, (_, i) => ({ name: `a${i}` })) } })).status).toBe(400);
    expect((await t.api(`/api/games/99999/achievements/import`, { method: "POST", json: { rows: [{ name: "x" }] } })).status).toBe(404);
  });
});
