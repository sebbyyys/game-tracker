import { afterEach, describe, expect, it } from "vitest";
import { eq, getTableName } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { DbHandle } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";
import { undo } from "../src/activity.ts";
import {
  ConflictError,
  ValidationError,
  addSession,
  createAchievement,
  createGame,
  findDuplicates,
  markComplete,
  mergeGames,
  startPlaying,
} from "../src/services/index.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";

const today = "2026-12-12";
const handles: DbHandle[] = [];
afterEach(async () => {
  for (const h of handles.splice(0)) await h.close();
});
async function fresh() {
  const h = await testDb();
  handles.push(h);
  return h.db;
}
const TABLES: PgTable[] = [
  schema.games,
  schema.playthroughs,
  schema.playSessions,
  schema.completions,
  schema.achievements,
  schema.lookupItems,
  schema.gamePrices,
  schema.pricePoints,
  schema.timeSources,
  schema.timeLinks,
];
/** Every row of every game-related table, as JSON. */
async function dump(db: DbHandle["db"]) {
  const out: Record<string, unknown> = {};
  // updatedAt moves on any write (undo included), so it isn't part of "exactly as before".
  for (const t of TABLES) {
    const rows = JSON.parse(JSON.stringify(await db.select().from(t))) as Record<string, unknown>[];
    for (const r of rows) delete r.updatedAt;
    out[getTableName(t)] = rows;
  }
  for (const k of Object.keys(out)) (out[k] as { id?: number; gameId?: number }[]).sort((a, b) => (a.id ?? a.gameId ?? 0) - (b.id ?? b.gameId ?? 0));
  return out;
}

describe("merge games", () => {
  it("moves everything onto the kept game, dedupes achievements, fills fields, and undoes exactly", async () => {
    const db = await fresh();
    const { result: keep } = await createGame(db, { title: "Hades", tags: ["roguelike"], notes: "keep notes" }, "ui");
    const { result: drop } = await createGame(
      db,
      { title: "Hades", releaseYear: 2020, genre: "Action", platform: "PC", hltbMainMin: 1200, notes: "drop notes", tags: ["Roguelike", "indie"], steamAppId: 1145360, owned: true },
      "ui",
    );
    // Run and time on the dropped game; a completion on the kept one.
    const { result: s } = await startPlaying(db, drop.id, { target: "Main", clockStartMin: 0, today }, "ui");
    await addSession(db, s.playthrough!.id, { minutes: 90, playedOn: "2026-12-11", today }, "ui");
    await markComplete(db, keep.id, { score: 9, today }, "ui");
    // Achievements: "Escaped" on both (locked on keep, unlocked on drop); "Boss" only on drop; "Early" on both, unlocked on both.
    await createAchievement(db, keep.id, { name: "Escaped", description: "Get out" }, "ui");
    await createAchievement(db, keep.id, { name: "Early", status: "Unlocked", unlockedOn: "2026-12-10" }, "ui");
    await createAchievement(db, drop.id, { name: "escaped", status: "Unlocked", unlockedOn: "2026-12-05", notes: "from drop" }, "ui");
    await createAchievement(db, drop.id, { name: "Early", status: "Unlocked", unlockedOn: "2026-12-01" }, "ui");
    await createAchievement(db, drop.id, { name: "Boss" }, "ui");
    await db.insert(schema.gamePrices).values({ gameId: drop.id, currentMinor: 999 });
    await db.insert(schema.pricePoints).values({ gameId: drop.id, store: "Steam", source: "steam", currency: "GBP", priceMinor: 999, observedAt: new Date("2026-12-01T00:00:00Z") });
    const [src] = await db.insert(schema.timeSources).values({ kind: "prism", name: "Prism" }).returning();
    await db.insert(schema.timeLinks).values({ sourceId: src!.id, externalKey: "hades", displayName: "Hades", gameId: drop.id });
    await db.insert(schema.lookupItems).values({ name: "Hades", gameId: drop.id });

    const before = await dump(db);
    const { result, activityId } = await mergeGames(db, keep.id, drop.id, "ui");
    expect(result.moved).toMatchObject({ runs: 1, completions: 0, achievements: 1, achievementsMerged: 2, timeKeys: 1, lookupItems: 1 });
    const g = result.game;
    expect(g).toMatchObject({ id: keep.id, releaseYear: 2020, genre: "Action", platform: "PC", hltbMainMin: 1200, steamAppId: 1145360, notes: "keep notes", status: "playing" });
    expect([...g.tags].sort()).toEqual(["indie", "roguelike"]);

    const rows = await db.select().from(schema.games).where(eq(schema.games.id, drop.id));
    expect(rows[0]!.deletedAt).not.toBeNull();
    expect(rows[0]!.steamAppId).toBeNull();
    const achs = await db.select().from(schema.achievements).where(eq(schema.achievements.gameId, keep.id));
    expect(achs.map((a) => a.name).sort()).toEqual(["Boss", "Early", "Escaped"]);
    const escaped = achs.find((a) => a.name === "Escaped")!;
    expect(escaped).toMatchObject({ status: "Unlocked", unlockedOn: "2026-12-05", description: "Get out", notes: "from drop" });
    expect(achs.find((a) => a.name === "Early")!.unlockedOn).toBe("2026-12-01");
    expect(await db.select().from(schema.achievements).where(eq(schema.achievements.gameId, drop.id))).toHaveLength(0);
    expect(await db.select().from(schema.playthroughs).where(eq(schema.playthroughs.gameId, keep.id))).toHaveLength(1);
    expect((await db.select().from(schema.gamePrices).where(eq(schema.gamePrices.gameId, keep.id))).length).toBe(1);
    expect((await db.select().from(schema.pricePoints).where(eq(schema.pricePoints.gameId, keep.id))).length).toBe(1);
    expect((await db.select().from(schema.timeLinks))[0]!.gameId).toBe(keep.id);
    expect((await db.select().from(schema.lookupItems))[0]!.gameId).toBe(keep.id);
    expect(await dump(db)).not.toEqual(before);

    await undo(db, activityId, "ui");
    expect(await dump(db)).toEqual(before);
  });

  it("fills developers, series and the critic score from the dropped game, keeping what it has, and undoes", async () => {
    const db = await fresh();
    const make = async (values: Partial<typeof schema.games.$inferInsert>) => {
      const { result } = await createGame(db, { title: "Zz twice" }, "ui");
      await db.update(schema.games).set(values).where(eq(schema.games.id, result.id));
      return result.id;
    };
    const keep = await make({ developers: [], series: ["Zz Kept"] });
    const drop = await make({ developers: ["Zz Studio"], series: ["Zz Other"], criticScore: 82, criticSource: "igdb" });
    const before = await dump(db);
    const { result, activityId } = await mergeGames(db, keep, drop, "ui");
    expect(result.game).toMatchObject({ developers: ["Zz Studio"], series: ["Zz Kept"], criticScore: 82, criticSource: "igdb" });
    await undo(db, activityId, "ui");
    expect(await dump(db)).toEqual(before);
    // A score of its own stays, with its source.
    const own = await make({ criticScore: 90, criticSource: "metacritic" });
    expect((await mergeGames(db, own, drop, "ui")).result.game).toMatchObject({ criticScore: 90, criticSource: "metacritic" });
  });

  it("moves a completed game's history and takes the further-along status", async () => {
    const db = await fresh();
    const { result: keep } = await createGame(db, { title: "Celeste" }, "ui");
    const { result: drop } = await createGame(db, { title: "Celeste" }, "ui");
    await markComplete(db, drop.id, { score: 10, today }, "ui");
    const { result } = await mergeGames(db, keep.id, drop.id, "ui");
    expect(result.game.status).toBe("completed");
    expect(result.moved.completions).toBe(1);
    expect((await db.select().from(schema.completions).where(eq(schema.completions.gameId, keep.id))).length).toBe(1);
  });

  it("keeps the kept game's status when it is already further along", async () => {
    const db = await fresh();
    const { result: keep } = await createGame(db, { title: "Tunic" }, "ui");
    const { result: drop } = await createGame(db, { title: "Tunic" }, "ui");
    await markComplete(db, keep.id, { today }, "ui");
    expect((await mergeGames(db, keep.id, drop.id, "ui")).result.game.status).toBe("completed");
  });

  it("refuses when both games have a run in progress, and changes nothing", async () => {
    const db = await fresh();
    const { result: a } = await createGame(db, { title: "Doom" }, "ui");
    const { result: b } = await createGame(db, { title: "Doom" }, "ui");
    await startPlaying(db, a.id, { target: "Main", clockStartMin: 0, today }, "ui");
    await startPlaying(db, b.id, { target: "Main", clockStartMin: 0, today }, "ui");
    const before = await dump(db);
    await expect(mergeGames(db, a.id, b.id, "ui")).rejects.toBeInstanceOf(ConflictError);
    expect(await dump(db)).toEqual(before);
    await expect(mergeGames(db, a.id, a.id, "ui")).rejects.toBeInstanceOf(ValidationError);
  });

  it("finds duplicates by exact and loose title", async () => {
    const db = await fresh();
    await createGame(db, { title: "God of War Ragnarok" }, "ui");
    await createGame(db, { title: "God of War: Ragnarök" }, "ui");
    await createGame(db, { title: "Hades" }, "ui");
    await createGame(db, { title: "hades " }, "ui");
    await createGame(db, { title: "Unrelated" }, "ui");
    const pairs = await findDuplicates(db);
    expect(pairs.map((p) => [p.match, p.a.game.title, p.b.game.title])).toContainEqual(["similar", "God of War Ragnarok", "God of War: Ragnarök"]);
    expect(pairs.every((p) => p.a.game.id < p.b.game.id)).toBe(true);
    expect(pairs.some((p) => p.a.game.title === "Unrelated" || p.b.game.title === "Unrelated")).toBe(false);
  });

  it("routes: duplicates, merge-info, merge (409 and undo)", async () => {
    const t = await testApp();
    const w = { "x-gt-client": "1" };
    try {
      const mk = async (title: string) => ((await (await t.api("/api/games", { method: "POST", headers: w, json: { title } })).json()) as { result: { id: number } }).result.id;
      const a = await mk("Portal");
      const b = await mk("Portal: Remastered?");
      const c = await mk("portal");
      await t.api(`/api/games/${a}/start`, { method: "POST", headers: w, json: { target: "Main" } });
      const dup = (await (await t.api("/api/games/duplicates")).json()) as { items: { match: string; a: { game: { id: number }; info: { activeRun: boolean } } }[] };
      expect(dup.items.length).toBeGreaterThan(0);
      const info = (await (await t.api(`/api/games/${a}/merge-info`)).json()) as { runs: number; activeRun: boolean };
      expect(info).toMatchObject({ runs: 1, activeRun: true });
      await t.api(`/api/games/${c}/start`, { method: "POST", headers: w, json: { target: "Main" } });
      const conflict = await t.api("/api/games/merge", { method: "POST", headers: w, json: { keepId: a, dropId: c } });
      expect(conflict.status).toBe(409);
      expect(((await conflict.json()) as { error: { message: string } }).error.message).toMatch(/run in progress/);
      const ok = await t.api("/api/games/merge", { method: "POST", headers: w, json: { keepId: a, dropId: b } });
      expect(ok.status).toBe(200);
      const m = (await ok.json()) as { activityId: number };
      expect((await t.api(`/api/games/${b}`)).status).toBe(404);
      expect((await t.api(`/api/activity/${m.activityId}/undo`, { method: "POST", headers: w })).status).toBe(200);
      expect((await t.api(`/api/games/${b}`)).status).toBe(200);
    } finally {
      await t.close();
    }
  });
});
