import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { planSeedImport } from "@gt/core/server";
import { schema, type Db, type DbHandle } from "../src/db/client.ts";
import { applyImportPlan } from "../src/import/write.ts";
import { seedExamplesIfEmpty } from "../src/import/examples.ts";
import { testDb } from "./helpers.ts";

const seed = JSON.parse(readFileSync(fileURLToPath(new URL("../../../fixtures/seed-data.json", import.meta.url)), "utf8"));

let handle: DbHandle | undefined;
afterEach(async () => {
  await handle?.close();
  handle = undefined;
});
async function freshDb(): Promise<Db> {
  handle = await testDb();
  return handle.db;
}

async function n(db: Db, query: ReturnType<typeof sql>): Promise<number> {
  const r = (await db.execute(query)) as unknown as { rows: { n: number }[] };
  return Number(r.rows[0]!.n);
}

async function statusCounts(db: Db) {
  const rows = await db
    .select({ status: schema.games.status, n: sql<number>`count(*)::int` })
    .from(schema.games)
    .groupBy(schema.games.status);
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
}

async function expectNoDuplicates(db: Db) {
  expect(await n(db, sql`select count(*)::int as n from (select title_key from games group by title_key having count(*) > 1) d`)).toBe(0);
  expect(
    await n(db, sql`select count(*)::int as n from (select game_id, completed_on from completions group by 1, 2 having count(*) > 1) d`),
  ).toBe(0);
  expect(
    await n(db, sql`select count(*)::int as n from (select game_id, lower(name) from achievements group by 1, 2 having count(*) > 1) d`),
  ).toBe(0);
  expect(
    await n(db, sql`select count(*)::int as n from (select game_id from playthroughs where active group by 1 having count(*) > 1) d`),
  ).toBe(0);
}

describe("applyImportPlan", () => {
  it("replace-imports seed-data.json into an empty database", async () => {
    const db = await freshDb();
    const r = await applyImportPlan(db, planSeedImport(seed), { mode: "replace", includeSettings: true, source: "cli", label: "seed-data.json" });

    expect(r.counts).toEqual({ backlog: 111, playing: 4, completed: 32 });
    expect(r.created).toEqual({ games: 147, playthroughs: 4, completions: 32, achievements: 7, lookup: 0 });
    expect(r.nearDuplicates).toEqual([{ a: "God of War: Ragnarök", b: "God of War Ragnarok" }]);
    expect(r.warnings).toEqual([expect.stringContaining("Space Marine II")]);
    expect(r.settingsWritten).toBe(true);

    expect(await statusCounts(db)).toEqual({ backlog: 111, playing: 4, completed: 32 });
    expect(await n(db, sql`select count(*)::int as n from games`)).toBe(147);
    expect(await n(db, sql`select count(*)::int as n from playthroughs where active`)).toBe(4);
    expect(await n(db, sql`select count(*)::int as n from completions`)).toBe(32);
    expect(await n(db, sql`select count(*)::int as n from achievements`)).toBe(7);

    for (const title of [
      "Papers, Please",
      "Grand Theft Auto IV",
      "Grand Theft Auto IV: The Ballad of Gay Tony",
      "Grand Theft Auto IV: The Lost and Damned",
    ]) {
      const [g] = await db.select().from(schema.games).where(eq(schema.games.title, title));
      expect(g, title).toMatchObject({ origin: "backlog", status: "completed" });
    }
    const [celeste] = await db.select().from(schema.games).where(eq(schema.games.title, "Celeste"));
    expect(celeste).toMatchObject({ origin: "direct", status: "completed", titleKey: "celeste" });

    const [act] = await db.select().from(schema.activity);
    expect(act).toMatchObject({ action: "import", source: "cli", undo: null });
    expect(act!.summary).toContain("seed-data.json");
    expect(act!.summary).toContain("111 backlog, 4 playing, 32 completed");

    const [s] = await db.select().from(schema.settings);
    expect(s?.data).toMatchObject({ yearlyGoal: 40 });
    await expectNoDuplicates(db);
  });

  it("replace mode wipes previous data but keeps settings unless asked", async () => {
    const db = await freshDb();
    await db.insert(schema.settings).values({ id: 1, data: { custom: true } });
    const [old] = await db.insert(schema.games).values({ title: "Old Game", titleKey: "old game" }).returning();
    await db.insert(schema.playthroughs).values({ gameId: old!.id });
    await db.insert(schema.lookupItems).values({ name: "Old lookup" });
    await db.insert(schema.meta).values({ key: "keep", value: 1 });

    const r = await applyImportPlan(db, planSeedImport(seed), { mode: "replace" });
    expect(r.counts).toEqual({ backlog: 111, playing: 4, completed: 32 });
    expect(await db.select().from(schema.games).where(eq(schema.games.title, "Old Game"))).toEqual([]);
    expect(await n(db, sql`select count(*)::int as n from lookup_items`)).toBe(0);
    expect(await n(db, sql`select count(*)::int as n from playthroughs`)).toBe(4);
    expect(await n(db, sql`select count(*)::int as n from meta`)).toBe(1);
    const [s] = await db.select().from(schema.settings);
    expect(s?.data).toEqual({ custom: true });

    // A second replace with a smaller plan leaves only that plan.
    const r2 = await applyImportPlan(db, planSeedImport({ backlog: [{ title: "Only One" }] }), { mode: "replace" });
    expect(r2.counts).toEqual({ backlog: 1, playing: 0, completed: 0 });
    expect(await n(db, sql`select count(*)::int as n from completions`)).toBe(0);
  });

  it("merge import twice creates nothing the second time", async () => {
    const db = await freshDb();
    const plan = planSeedImport(seed);
    const first = await applyImportPlan(db, plan, { mode: "merge" });
    expect(first.created.games).toBe(147);
    const second = await applyImportPlan(db, planSeedImport(seed), { mode: "merge" });
    expect(second.created).toEqual({ games: 0, playthroughs: 0, completions: 0, achievements: 0, lookup: 0 });
    expect(second.updated.games).toBe(0);
    expect(second.counts).toEqual({ backlog: 111, playing: 4, completed: 32 });
    expect(second.skipped).toContain("147 games were already up to date.");
    expect(await n(db, sql`select count(*)::int as n from games`)).toBe(147);
    await expectNoDuplicates(db);
  });

  it("merge fills gaps, keeps user edits and only moves status forward", async () => {
    const db = await freshDb();
    const [g] = await db
      .insert(schema.games)
      .values({ title: "Celeste", titleKey: "celeste", status: "backlog", notes: "my note", hltbMainMin: null, platform: "Switch" })
      .returning();
    const [done] = await db
      .insert(schema.games)
      .values({ title: "Enshrouded", titleKey: "enshrouded", status: "completed" })
      .returning();
    await db.insert(schema.games).values({ title: "Celeste: Farewell Edition!", titleKey: "celeste: farewell edition!" });

    const plan = planSeedImport({
      backlog: [{ title: "Enshrouded", hltbMainMin: 1800 }, { title: "celeste  farewell edition" }],
      nowPlaying: [{ title: "Enshrouded", hoursPlayedMin: 60 }],
      completed: [{ title: "CELESTE", completedOn: "2026-10-02", score: 10, hltbMainMin: 499, notes: "imported note", platform: "Linux" }],
    });
    const r = await applyImportPlan(db, plan, { mode: "merge" });

    const [c] = await db.select().from(schema.games).where(eq(schema.games.id, g!.id));
    expect(c).toMatchObject({ title: "Celeste", status: "completed", notes: "my note", hltbMainMin: 499, platform: "Switch" });
    expect(await db.select().from(schema.completions).where(eq(schema.completions.gameId, g!.id))).toHaveLength(1);

    const [e] = await db.select().from(schema.games).where(eq(schema.games.id, done!.id));
    expect(e).toMatchObject({ status: "completed", hltbMainMin: 1800 });
    expect(await db.select().from(schema.playthroughs).where(eq(schema.playthroughs.gameId, done!.id))).toEqual([]);
    expect(r.skipped).toEqual([expect.stringContaining('"Enshrouded" is already completed')]);
    expect(r.nearDuplicates).toEqual([{ a: "Celeste: Farewell Edition!", b: "celeste  farewell edition" }]);
    expect(r.created.games).toBe(1);
  });

  it("merge updates an active playthrough with the larger played time", async () => {
    const db = await freshDb();
    const [g] = await db.insert(schema.games).values({ title: "Hades II", titleKey: "hades ii", status: "playing" }).returning();
    await db.insert(schema.playthroughs).values({ gameId: g!.id, playedMin: 600, currentArea: null });
    await applyImportPlan(
      db,
      planSeedImport({ nowPlaying: [{ title: "Hades II", hoursPlayedMin: 300, currentArea: "Erebus" }] }),
      { mode: "merge" },
    );
    const pts = await db.select().from(schema.playthroughs);
    expect(pts).toHaveLength(1);
    expect(pts[0]).toMatchObject({ playedMin: 600, currentArea: "Erebus", active: true });

    await applyImportPlan(db, planSeedImport({ nowPlaying: [{ title: "Hades II", hoursPlayedMin: 900 }] }), { mode: "merge" });
    expect((await db.select().from(schema.playthroughs))[0]).toMatchObject({ playedMin: 900 });

    // Completing it closes the open playthrough and links the completion to it.
    await applyImportPlan(db, planSeedImport({ completed: [{ title: "Hades II", completedOn: "2026-12-01" }] }), { mode: "merge" });
    const [pt] = await db.select().from(schema.playthroughs);
    expect(pt).toMatchObject({ active: false });
    const [comp] = await db.select().from(schema.completions);
    expect(comp).toMatchObject({ playthroughId: pt!.id, completedOn: "2026-12-01" });
  });
});

describe("seedExamplesIfEmpty", () => {
  it("seeds 3 backlog, 2 playing, 3 completed once", async () => {
    const db = await freshDb();
    expect(await seedExamplesIfEmpty(db)).toBe(true);
    expect(await statusCounts(db)).toEqual({ backlog: 3, playing: 2, completed: 3 });
    expect(await n(db, sql`select count(*)::int as n from achievements`)).toBe(7);
    expect(await n(db, sql`select count(*)::int as n from lookup_items`)).toBe(2);
    const [dupItem] = await db.select().from(schema.lookupItems).where(eq(schema.lookupItems.status, "Duplicate"));
    const [celeste] = await db.select().from(schema.games).where(eq(schema.games.title, "Celeste"));
    expect(dupItem?.gameId).toBe(celeste!.id);
    expect(await n(db, sql`select count(*)::int as n from settings`)).toBe(1);
    const [flag] = await db.select().from(schema.meta).where(eq(schema.meta.key, "examples_seeded"));
    expect(flag?.value).toBe(true);
    const [act] = await db.select().from(schema.activity);
    expect(act?.source).toBe("examples");

    expect(await seedExamplesIfEmpty(db)).toBe(false);
    expect(await n(db, sql`select count(*)::int as n from games`)).toBe(8);
  });

  it("skips a database that already has games but still ensures settings", async () => {
    const db = await freshDb();
    await db.insert(schema.games).values({ title: "Mine", titleKey: "mine" });
    expect(await seedExamplesIfEmpty(db)).toBe(false);
    expect(await n(db, sql`select count(*)::int as n from games`)).toBe(1);
    expect(await n(db, sql`select count(*)::int as n from settings`)).toBe(1);
    expect(await n(db, sql`select count(*)::int as n from meta where key = 'examples_seeded'`)).toBe(1);
  });

  it("merges the full seed into the examples without duplicates", async () => {
    const db = await freshDb();
    await seedExamplesIfEmpty(db);
    const r = await applyImportPlan(db, planSeedImport(seed), { mode: "merge" });
    expect(r.counts).toEqual({ backlog: 111, playing: 4, completed: 32 });
    expect(await statusCounts(db)).toEqual({ backlog: 111, playing: 4, completed: 32 });
    expect(await n(db, sql`select count(*)::int as n from games`)).toBe(147);
    expect(await n(db, sql`select count(*)::int as n from completions`)).toBe(32);
    expect(await n(db, sql`select count(*)::int as n from achievements`)).toBe(7);
    expect(await n(db, sql`select count(*)::int as n from playthroughs where active`)).toBe(4);
    expect(r.created.games).toBe(147 - 8);
    expect(r.created.achievements).toBe(0);
    await expectNoDuplicates(db);
  });
});
