import { asc } from "drizzle-orm";
import { planSeedImport, type Completion, type Game, type Playthrough } from "@gt/core/server";
import { afterEach, describe, expect, it } from "vitest";
import { undo } from "../src/activity.ts";
import { exportZip } from "../src/backup/export.ts";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import * as schema from "../src/db/schema.ts";
import { parseSheetExport } from "../src/import/sheet.ts";
import { applyImportPlan } from "../src/import/write.ts";
import {
  continueFor100,
  createGame,
  deletePlaythrough,
  listPeople,
  markComplete,
  mergeGames,
  mergeWithPreviousRun,
  paidCurrencies,
  removePerson,
  renamePerson,
  startPlaying,
  updateCompletion,
  updateGame,
  updatePlaythrough,
} from "../src/services/index.ts";
import { testApp } from "./app-helpers.ts";

const today = "2026-12-12";
type App = Awaited<ReturnType<typeof testApp>>;
const apps: App[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.close();
});

async function app() {
  const t = await testApp();
  apps.push(t);
  return t;
}
type Db = App["db"];

const add = async (db: Db, title: string, more: Parameters<typeof createGame>[1] extends infer T ? Partial<T> : never = {}) => (await createGame(db, { title, ...more }, "ui")).result;
const patchGame = (db: Db, id: number, p: Parameters<typeof updateGame>[2]) => updateGame(db, id, p, "ui", today);
const start = async (db: Db, gameId: number) => (await startPlaying(db, gameId, { target: "Main", startedOn: "2026-01-01", today }, "ui")).result.playthrough!;
const finish = (db: Db, gameId: number, over: Partial<Parameters<typeof markComplete>[2]> = {}) => markComplete(db, gameId, { today, ...over }, "ui");
const runs = (db: Db) => db.select().from(schema.playthroughs).orderBy(asc(schema.playthroughs.id));
const comps = (db: Db) => db.select().from(schema.completions).orderBy(asc(schema.completions.id));
const lastSummary = async (db: Db) => (await db.select().from(schema.activity).orderBy(asc(schema.activity.id))).at(-1)!.summary;

describe("the price paid", () => {
  it("keeps the amount and currency together", async () => {
    const t = await app();
    expect(await paidCurrencies(t.db)).toEqual({ preferred: "GBP", used: [] });
    const a = await add(t.db, "Lantern Vale", { paidMinor: 1999 });
    expect(a).toMatchObject({ paidMinor: 1999, paidCurrency: "GBP" });

    const b = await add(t.db, "Moss Keep", { paidMinor: 2500, paidCurrency: "eur" });
    expect(b.paidCurrency).toBe("EUR");
    // An amount on its own keeps the game's own currency.
    expect((await patchGame(t.db, a.id, { paidMinor: 500 })).result).toMatchObject({ paidMinor: 500, paidCurrency: "GBP" });
    // The default is the currency of the game priced last.
    const c = await add(t.db, "Nine Bells", { paidMinor: 0 });
    expect(c).toMatchObject({ paidMinor: 0, paidCurrency: "GBP" });
    await patchGame(t.db, b.id, { paidMinor: 3000 });
    expect(await paidCurrencies(t.db)).toEqual({ preferred: "EUR", used: ["GBP", "EUR"] });
    expect((await add(t.db, "Salt Road", { paidMinor: 100 })).paidCurrency).toBe("EUR");

    await expect(patchGame(t.db, a.id, { paidCurrency: "XYZ" })).rejects.toThrow(/three-letter/);
    const d = await add(t.db, "Unpriced");
    await expect(patchGame(t.db, d.id, { paidCurrency: "GBP" })).rejects.toThrow(/amount paid/);
    await expect(patchGame(t.db, d.id, { paidMinor: -1 })).rejects.toThrow(/Price paid/);
    expect((await patchGame(t.db, a.id, { paidMinor: null })).result).toMatchObject({ paidMinor: null, paidCurrency: null });
  });

  it("starts in the price region's currency", async () => {
    const t = await app();
    expect((await t.api("/api/settings", { method: "PUT", json: { prices: { region: "DE" } } })).status).toBe(200);
    expect(await (await t.api("/api/currencies")).json()).toEqual({ preferred: "EUR", used: [] });
  });

  it("is worded as one thing in the log, and comes back with Undo", async () => {
    const t = await app();
    const a = await add(t.db, "Lantern Vale");
    const set = await patchGame(t.db, a.id, { paidMinor: 3499, paidCurrency: "GBP" });
    expect(await lastSummary(t.db)).toBe("Set the price paid of Lantern Vale to £34.99");
    const free = await patchGame(t.db, a.id, { paidMinor: 0 });
    expect(await lastSummary(t.db)).toBe("Changed the price paid of Lantern Vale from £34.99 to Free");
    expect((await undo(t.db, free.activityId, "ui")).result.message).toBe("Undone. The price paid of Lantern Vale is £34.99 again.");
    expect((await undo(t.db, set.activityId, "ui")).result.message).toBe("Undone. Lantern Vale has no price paid again.");
    const [row] = await t.db.select().from(schema.games);
    expect(row).toMatchObject({ paidMinor: null, paidCurrency: null });
  });

  it("stays with the kept game in a merge, else comes from the other", async () => {
    const t = await app();
    const keep = await add(t.db, "Lantern Vale");
    const drop = await add(t.db, "Lantern Vale Deluxe", { paidMinor: 900, paidCurrency: "USD" });
    await mergeGames(t.db, keep.id, drop.id, "ui");
    const [merged] = await t.db.select().from(schema.games).orderBy(asc(schema.games.id));
    expect(merged).toMatchObject({ paidMinor: 900, paidCurrency: "USD" });
    const third = await add(t.db, "Lantern Vale HD", { paidMinor: 100, paidCurrency: "EUR" });
    await mergeGames(t.db, keep.id, third.id, "ui");
    const [again] = await t.db.select().from(schema.games).orderBy(asc(schema.games.id));
    expect(again).toMatchObject({ paidMinor: 900, paidCurrency: "USD" });
  });

  it("is totalled per currency in the insights", async () => {
    const t = await app();
    await add(t.db, "Lantern Vale", { paidMinor: 2000, paidCurrency: "GBP", addedOn: "2025-03-01" });
    await add(t.db, "Moss Keep", { paidMinor: 1000, paidCurrency: "GBP" });
    await add(t.db, "Nine Bells", { paidMinor: 5000, paidCurrency: "JPY", addedOn: "2026-04-01" });
    await add(t.db, "Wanted", { paidMinor: 9999, owned: false });
    await add(t.db, "No price");
    const body = (await (await t.api("/api/stats/insights")).json()) as { spending: { currencies: { currency: string; totalMinor: number; games: number; undated: number }[]; unpriced: number }; people: unknown[] };
    expect(body.spending.currencies.map((c) => [c.currency, c.totalMinor, c.games])).toEqual([["GBP", 3000, 2], ["JPY", 5000, 1]]);
    expect(body.spending.unpriced).toBe(1);
    expect(body.people).toEqual([]);
  });
});

describe("who you played with", () => {
  it("is kept on the run when there is one, else on the completion", async () => {
    const t = await app();
    const tracked = await add(t.db, "Lantern Vale");
    const pt = await start(t.db, tracked.id);
    await updatePlaythrough(t.db, pt.id, { playedWith: [" Alex ", "alex", "Sam"] }, today, "ui");
    expect((await runs(t.db))[0]!.playedWith).toEqual(["Alex", "Sam"]);
    const done = await finish(t.db, tracked.id, { playedWith: ["Alex", "Robin"] });
    expect(done.result.playthrough!.playedWith).toEqual(["Alex", "Robin"]);
    expect(done.result.completion.playedWith).toEqual([]);

    // From the spreadsheet or by hand: a completion with no run.
    const sheet = await add(t.db, "Moss Keep");
    const own = await finish(t.db, sheet.id, { playedWith: ["Sam"] });
    expect(own.result.completion.playedWith).toEqual(["Sam"]);
    await updateCompletion(t.db, own.result.completion.id, { playedWith: ["Sam", "Robin"] }, today, "ui");
    expect((await comps(t.db))[1]!.playedWith).toEqual(["Sam", "Robin"]);

    // Changing the completion of a tracked run changes the run.
    const change = await updateCompletion(t.db, done.result.completion.id, { playedWith: ["Alex"] }, today, "ui");
    expect((await runs(t.db))[0]!.playedWith).toEqual(["Alex"]);
    expect((await comps(t.db))[0]!.playedWith).toEqual([]);
    expect(await lastSummary(t.db)).toBe('Changed the "Played with" names of Lantern Vale');
    expect((await undo(t.db, change.activityId, "ui")).result.message).toBe('Undone. The "Played with" names of Lantern Vale are back as before.');
    expect((await runs(t.db))[0]!.playedWith).toEqual(["Alex", "Robin"]);

    const view = (await (await t.api("/api/views/completed")).json()) as { rows: { game: Game; row: { playedWith: string[] } }[] };
    expect(Object.fromEntries(view.rows.map((r) => [r.game.title, r.row.playedWith]))).toEqual({ "Lantern Vale": ["Alex", "Robin"], "Moss Keep": ["Sam", "Robin"] });
  });

  it("is checked", async () => {
    const t = await app();
    const g = await add(t.db, "Lantern Vale");
    const pt = await start(t.db, g.id);
    await expect(updatePlaythrough(t.db, pt.id, { playedWith: ["x".repeat(41)] }, today, "ui")).rejects.toThrow(/at most 40/);
    await expect(updatePlaythrough(t.db, pt.id, { playedWith: Array.from({ length: 21 }, (_, i) => `n${i}`) }, today, "ui")).rejects.toThrow(/at most 20/);
  });

  it("moves to the completion when its run is deleted, and back with Undo", async () => {
    const t = await app();
    const g = await add(t.db, "Lantern Vale");
    await start(t.db, g.id);
    const done = await finish(t.db, g.id, { playedWith: ["Alex"] });
    const before = { runs: await runs(t.db), comps: await comps(t.db) };
    const gone = await deletePlaythrough(t.db, done.result.playthrough!.id, "ui");
    expect((await comps(t.db))[0]).toMatchObject({ playthroughId: null, playedWith: ["Alex"] });
    expect(await listPeople(t.db)).toEqual([{ name: "Alex", games: 1, runs: 1 }]);
    await undo(t.db, gone.activityId, "ui");
    expect((await runs(t.db))[0]).toMatchObject({ playedWith: ["Alex"] });
    expect((await comps(t.db))[0]).toMatchObject({ playthroughId: before.comps[0]!.playthroughId, playedWith: [] });
  });

  it("goes with a run carried on for 100%", async () => {
    const t = await app();
    const g = await add(t.db, "Lantern Vale");
    await finish(t.db, g.id, { playedWith: ["Alex"] });
    const carried = await continueFor100(t.db, g.id, today, "ui");
    expect(carried.result.playthrough!.playedWith).toEqual(["Alex"]);
    expect((await comps(t.db))[0]!.playedWith).toEqual([]);
    await undo(t.db, carried.activityId, "ui");
    expect((await comps(t.db))[0]).toMatchObject({ playthroughId: null, playedWith: ["Alex"] });
  });

  it("is united when two runs are merged", async () => {
    const t = await app();
    const g = await add(t.db, "Lantern Vale");
    const one = await start(t.db, g.id);
    await updatePlaythrough(t.db, one.id, { playedWith: ["Alex"] }, today, "ui");
    await t.db.insert(schema.playthroughs).values({ gameId: g.id, active: false, startedOn: "2026-06-01", playedWith: ["Sam", "alex"] });
    const [, two] = await runs(t.db);
    await mergeWithPreviousRun(t.db, two!.id, today, "ui");
    expect((await runs(t.db)).map((r) => r.playedWith)).toEqual([["Alex", "Sam"]]);
  });

  it("is listed, renamed and removed across games, each with one Undo", async () => {
    const t = await app();
    const a = await add(t.db, "Lantern Vale");
    const pt = await start(t.db, a.id);
    await updatePlaythrough(t.db, pt.id, { playedWith: ["Alex", "Sam"] }, today, "ui");
    const b = await add(t.db, "Moss Keep");
    await finish(t.db, b.id, { playedWith: ["sam"] });
    // Spelled as on the run played last.
    expect(await (await t.api("/api/people")).json()).toEqual([
      { name: "sam", games: 2, runs: 2 },
      { name: "Alex", games: 1, runs: 1 },
    ]);

    const res = await t.api("/api/people/rename", { method: "POST", json: { from: "sam", to: "Alex" } });
    expect(res.status).toBe(200);
    const merged = (await res.json()) as { result: { games: number }; activityId: number };
    expect(merged.result).toEqual({ games: 2 });
    expect((await runs(t.db))[0]!.playedWith).toEqual(["Alex"]);
    expect((await comps(t.db))[0]!.playedWith).toEqual(["Alex"]);
    await undo(t.db, merged.activityId, "ui");
    expect((await runs(t.db))[0]!.playedWith).toEqual(["Alex", "Sam"]);
    expect((await comps(t.db))[0]!.playedWith).toEqual(["sam"]);

    const removed = await removePerson(t.db, "Alex", "ui");
    expect(removed.result).toEqual({ games: 1 });
    expect((await runs(t.db))[0]!.playedWith).toEqual(["Sam"]);
    await expect(removePerson(t.db, "Robin", "ui")).rejects.toThrow(/No run has/);
    await expect(renamePerson(t.db, "Sam", "  ", "ui")).rejects.toThrow(/can't be empty/);
  });
});

describe("backups, exports and imports", () => {
  async function filled(t: App) {
    const a = await add(t.db, "Lantern Vale", { paidMinor: 1999, paidCurrency: "GBP" });
    const pt = await start(t.db, a.id);
    await updatePlaythrough(t.db, pt.id, { playedWith: ["Alex", "Sam"] }, today, "ui");
    await finish(t.db, a.id);
    const b = await add(t.db, "Moss Keep");
    await finish(t.db, b.id, { playedWith: ["Robin"] });
  }
  const state = async (db: Db) => ({
    prices: (await db.select().from(schema.games).orderBy(asc(schema.games.id))).map((g) => [g.paidMinor, g.paidCurrency]),
    runs: (await runs(db)).map((r) => r.playedWith),
    comps: (await comps(db)).map((r) => r.playedWith),
  });

  it("round-trips, and restores a backup made before these fields", async () => {
    const t = await app();
    await filled(t);
    const file = JSON.parse(JSON.stringify(await exportBackup(t.db))) as Record<string, Record<string, unknown>[]>;
    const other = await app();
    await restoreBackup(other.db, file, "ui");
    expect(await state(other.db)).toEqual(await state(t.db));

    for (const g of file.games!) {
      delete g.paidMinor;
      delete g.paidCurrency;
    }
    for (const r of [...file.playthroughs!, ...file.completions!]) delete r.playedWith;
    await restoreBackup(other.db, file, "ui");
    expect(await state(other.db)).toEqual({ prices: [[null, null], [null, null]], runs: [[]], comps: [[], []] });
  });

  it("exports them as columns", async () => {
    const t = await app();
    await filled(t);
    const files = unzipFiles(Buffer.from(await new Response(await exportZip(t.db, { today, timeZone: "UTC", dataDir: "/nonexistent" })).arrayBuffer()));
    expect(files["games.csv"]).toMatch(/Added on,Paid,Currency,/);
    expect(files["games.csv"]).toContain(",19.99,GBP,");
    expect(files["runs.csv"]).toContain("Alex; Sam");
    expect(files["completions.csv"]).toContain("Alex; Sam");
    expect(files["completions.csv"]).toContain("Robin");
  });

  it("imports Paid, Currency and Played With, without clearing or doubling anything", async () => {
    const t = await app();
    const load = async (backlog: string, completed: string) => {
      const parsed = await parseSheetExport([
        { name: "backlog.csv", data: new TextEncoder().encode(backlog) },
        { name: "completed.csv", data: new TextEncoder().encode(completed) },
      ]);
      await applyImportPlan(t.db, planSeedImport(parsed.seed), { mode: "merge", source: "ui" });
      return parsed;
    };
    const backlog = "Title,Paid,Currency\nLantern Vale,19.99,\nMoss Keep,€25,\nNine Bells,12,usd\nSalt Road,Free,\nUnpriced,,GBP\n";
    const completed = 'Game,Date Completed,Played With\nQuiet Harbour,2026-03-01,"Alex, Sam"\n';
    const first = await load(backlog, completed);
    expect(first.ignoredColumns.Backlog ?? []).toEqual([]);
    expect(first.rowWarnings).toEqual([]);
    const prices = async () => Object.fromEntries((await t.db.select().from(schema.games)).map((g) => [g.title, [g.paidMinor, g.paidCurrency]]));
    const want = { "Lantern Vale": [1999, "GBP"], "Moss Keep": [2500, "EUR"], "Nine Bells": [1200, "USD"], "Salt Road": [0, "GBP"], Unpriced: [null, null], "Quiet Harbour": [null, null] };
    expect(await prices()).toEqual(want);
    expect((await comps(t.db))[0]!.playedWith).toEqual(["Alex", "Sam"]);

    // Blank cells clear nothing and the same file adds nothing.
    await load("Title,Paid\nLantern Vale,\nMoss Keep,99\n", "Game,Date Completed,Played With\nQuiet Harbour,2026-03-01,\n");
    expect(await prices()).toEqual(want);
    expect(await comps(t.db)).toHaveLength(1);
    expect((await comps(t.db))[0]!.playedWith).toEqual(["Alex", "Sam"]);
  });

  it("puts names from a sheet on the run when the completion gets one", async () => {
    const t = await app();
    const parsed = await parseSheetExport([
      { name: "now playing.csv", data: new TextEncoder().encode("Game,Started,Played With\nLantern Vale,2026-01-01,Alex\n") },
      { name: "completed.csv", data: new TextEncoder().encode("Game,Date Completed,Played With\nLantern Vale,2026-03-01,Sam\n") },
    ]);
    await applyImportPlan(t.db, planSeedImport(parsed.seed), { mode: "merge", source: "ui" });
    const [run] = (await runs(t.db)) as Playthrough[] & { playedWith: string[] }[];
    const [done] = (await comps(t.db)) as Completion[] & { playedWith: string[] }[];
    expect(done!.playthroughId).toBe(run!.id);
    expect(run!.playedWith).toEqual(["Alex"]);
    expect(done!.playedWith).toEqual([]);
  });
});

/** The files inside the export's ZIP (stored, not compressed), read through its central directory. */
function unzipFiles(zip: Buffer): Record<string, string> {
  const end = zip.length - 22;
  const out: Record<string, string> = {};
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    out[zip.subarray(at + 46, at + 46 + nameLength).toString()] = zip.subarray(start, start + size).toString();
    at += 46 + nameLength;
  }
  return out;
}
