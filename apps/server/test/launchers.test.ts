import { afterEach, describe, expect, it } from "vitest";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import { connectPglite, migrationsFolder, type DbHandle } from "../src/db/client.ts";
import { playSessions, timeLinks, timeSources } from "../src/db/schema.ts";
import { resetTimeLimiter } from "../src/routes/time.ts";
import { reportTime, type ReportInput, type TimeCtx } from "../src/time/ingest.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";
import { body, setupSync } from "./steam-helpers.ts";

const closers: (() => Promise<void>)[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
  resetTimeLimiter();
});

async function setup() {
  const t = await setupSync({ requests: [], owned: {}, wishlist: [], store: {} });
  closers.push(t.close);
  const at = (iso: string): TimeCtx => ({ now: new Date(iso), timeZone: "Europe/London", actor: "api" });
  const report = (iso: string, input: Partial<ReportInput> & { key: string }) => reportTime(t.db, at(iso), { source: "Heroic", kind: "heroic", ...input });
  const sessions = () => t.db.select().from(playSessions).orderBy(playSessions.playedOn, playSessions.id);
  const linkTo = (gameId: number, key: string) => t.db.update(timeLinks).set({ gameId }).where(eq(timeLinks.externalKey, key));
  return { ...t, at, report, sessions, linkTo };
}

describe("Heroic and Lutris kinds", () => {
  it("creates a source of each kind and tags the time with it", async () => {
    const t = await setup();
    // A fixed last-played time: against the real clock, the 30 minutes split over two days just after midnight.
    const at = "2026-12-12T12:00:00Z";
    for (const [source, kind, title] of [["Heroic", "heroic", "Celeste"], ["Lutris", "lutris", "Inside"]] as const) {
      const g = await t.add({ title, status: "playing" });
      const send = (totalMin: number) => t.api("/api/time/report", { method: "POST", json: { source, kind, key: title, name: title, totalMin, at } });
      expect((await send(10)).status).toBe(200);
      await t.linkTo(g.id, title);
      expect(await body(await send(40))).toMatchObject({ addedMin: 30, outcome: "session" });
    }
    expect((await t.sessions()).map((s) => [s.source, s.note])).toEqual([["heroic", "From Heroic"], ["lutris", "From Lutris"]]);
    expect((await t.db.select().from(timeSources)).map((s) => s.kind).sort()).toEqual(["heroic", "lutris"]);
    const bad = await t.api("/api/time/report", { method: "POST", json: { source: "x", kind: "nope", key: "y", totalMin: 1 } });
    expect(bad.status).toBe(400);
  });
});

describe("baselineMin", () => {
  it("counts from the given baseline on a key's first total, so the first session isn't lost", async () => {
    const t = await setup();
    const first = await t.report("2026-12-12T10:00:00Z", { key: "new", totalMin: 45, baselineMin: 0 });
    expect(first).toMatchObject({ linked: false, outcome: "kept" });
    const [l] = await t.db.select().from(timeLinks);
    expect(l!.lastTotalMin).toBe(45);
    expect(l!.pending).toEqual([{ date: "2026-12-12", minutes: 45 }]);
  });

  it("is ignored once the key has a total", async () => {
    const t = await setup();
    await t.report("2026-12-12T10:00:00Z", { key: "old", totalMin: 500 });
    await t.report("2026-12-12T11:00:00Z", { key: "old", totalMin: 520, baselineMin: 0 });
    const [l] = await t.db.select().from(timeLinks);
    expect(l!.pending).toEqual([{ date: "2026-12-12", minutes: 20 }]);
  });

  it("adds only the difference, and nothing when the total is below it", async () => {
    const t = await setup();
    const g = await t.add({ title: "Celeste", status: "playing" });
    await t.report("2026-12-12T10:00:00Z", { key: "a", totalMin: 0 });
    await t.report("2026-12-12T10:00:00Z", { key: "b", totalMin: 100, baselineMin: 70 });
    await t.report("2026-12-12T10:00:00Z", { key: "c", totalMin: 10, baselineMin: 70 });
    const rows = await t.db.select().from(timeLinks).orderBy(timeLinks.id);
    expect(rows.map((r) => r.pending)).toEqual([[], [{ date: "2026-12-12", minutes: 30 }], []]);
    expect(g.id).toBeGreaterThan(0);
  });

  it("is accepted by the API and checked", async () => {
    const t = await setup();
    const send = (baselineMin: unknown) => t.api("/api/time/report", { method: "POST", json: { source: "Lutris", kind: "lutris", key: String(baselineMin), totalMin: 5, baselineMin } });
    expect(await body(await send(0))).toMatchObject({ outcome: "kept" });
    expect((await send(-1)).status).toBe(400);
    expect((await send(1.5)).status).toBe(400);
  });
});

describe("`at` on a total", () => {
  it("puts the time on the day it was played, and treats a future time as now", async () => {
    const t = await setup();
    const g = await t.add({ title: "Celeste", status: "playing" });
    await t.report("2026-12-12T10:00:00Z", { key: "k", totalMin: 100 });
    await t.linkTo(g.id, "k");
    await t.report("2026-12-12T10:00:00Z", { key: "k", totalMin: 160, at: new Date("2026-12-09T21:00:00Z") });
    await t.report("2026-12-12T11:00:00Z", { key: "k", totalMin: 170, at: new Date("2027-01-01T00:00:00Z") });
    expect((await t.sessions()).map((s) => [s.playedOn, s.minutes])).toEqual([["2026-12-09", 60], ["2026-12-12", 10]]);
  });
});

describe("rate limit", () => {
  it("says how long to wait", async () => {
    const t = await setup();
    resetTimeLimiter();
    let last: Response | undefined;
    for (let i = 0; i < 61; i++) last = await t.api("/api/time/report", { method: "POST", json: { source: "Heroic", key: "k", totalMin: 1 } });
    expect(last!.status).toBe(429);
    expect(Number(last!.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(Number(last!.headers.get("retry-after"))).toBeLessThanOrEqual(60);
  });
});

describe("migration 0025 (Heroic and Lutris)", () => {
  it("widens the kinds without touching existing rows", async () => {
    const tmp = await mkdtemp(join(tmpdir(), "gt-mig25-"));
    dirs.push(tmp);
    await cp(migrationsFolder(), join(tmp, "drizzle"), { recursive: true });
    const journalPath = join(tmp, "drizzle/meta/_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8"));
    journal.entries = journal.entries.filter((e: { idx: number }) => e.idx < 25);
    await writeFile(journalPath, JSON.stringify(journal));
    const dataDir = join(tmp, "pg");
    process.env.MIGRATIONS_DIR = join(tmp, "drizzle");
    let old: DbHandle;
    try {
      old = await connectPglite(dataDir);
    } finally {
      delete process.env.MIGRATIONS_DIR;
    }
    await old.db.execute(sql`insert into games (title, title_key) values ('A', 'a')`);
    await old.db.execute(sql`insert into playthroughs (game_id, active, played_min) values (1, true, 30)`);
    await old.db.execute(sql`insert into play_sessions (playthrough_id, played_on, minutes, source) values (1, '2026-12-10', 30, 'playnite')`);
    await old.db.execute(sql`insert into time_sources (kind, name) values ('playnite', 'Playnite'), ('prism', 'Prism')`);
    await old.db.execute(sql`insert into time_links (source_id, external_key, display_name, game_id, last_total_min) values (1, 'g', 'A', 1, 90)`);
    await expect(old.db.execute(sql`insert into time_sources (kind, name) values ('heroic', 'Heroic')`)).rejects.toThrow();
    const rows = async (h: DbHandle, q: ReturnType<typeof sql>) => ((await h.db.execute(q)) as unknown as { rows: Record<string, unknown>[] }).rows;
    const snapshot = (h: DbHandle) =>
      Promise.all([
        rows(h, sql`select id, kind, name from time_sources order by id`),
        rows(h, sql`select id, source_id, external_key, game_id, last_total_min from time_links order by id`),
        rows(h, sql`select id, played_on, minutes, source from play_sessions order by id`),
      ]);
    const before = await snapshot(old);
    await old.close();

    const up = await connectPglite(dataDir);
    closers.push(up.close);
    expect(await snapshot(up)).toEqual(before);
    await up.db.execute(sql`insert into time_sources (kind, name) values ('heroic', 'Heroic'), ('lutris', 'Lutris')`);
    await up.db.execute(sql`insert into play_sessions (playthrough_id, played_on, minutes, source) values (1, '2026-12-11', 5, 'heroic'), (1, '2026-12-11', 6, 'lutris')`);
    await expect(up.db.execute(sql`insert into time_sources (kind, name) values ('nope', 'Nope')`)).rejects.toThrow();
    await expect(up.db.execute(sql`insert into play_sessions (playthrough_id, played_on, minutes, source) values (1, '2026-12-11', 5, 'nope')`)).rejects.toThrow();
    expect(await rows(up, sql`select linked_at from time_links`)).toEqual([{ linked_at: null }]);
    expect(await rows(up, sql`select * from time_choices`)).toEqual([]);
  });
});

describe("backups and the new kinds", () => {
  it("round-trips Heroic and Lutris time, and still restores a backup from before them", async () => {
    const t = await testApp();
    closers.push(t.close);
    const g = (await body(await t.api("/api/games", { method: "POST", json: { title: "Celeste", status: "playing" } }))).result;
    const ctx: TimeCtx = { now: new Date("2026-12-12T10:00:00Z"), timeZone: "Europe/London", actor: "api" };
    for (const [source, kind] of [["Heroic", "heroic"], ["Playnite", "playnite"]] as const) {
      await reportTime(t.db, ctx, { source, kind, key: "k", totalMin: 10 });
    }
    await t.db.update(timeLinks).set({ gameId: g.id });
    await reportTime(t.db, ctx, { source: "Heroic", key: "k", totalMin: 25 });
    const file = JSON.parse(JSON.stringify(await exportBackup(t.db)));
    expect(file.playSessions.map((s: { source: string }) => s.source)).toEqual(["heroic"]);

    const target = await testDb();
    closers.push(target.close);
    await restoreBackup(target.db, file, "ui");
    expect((await target.db.select().from(timeSources)).map((s) => s.kind).sort()).toEqual(["heroic", "playnite"]);

    // As written by the version before: no linked dates and no picks.
    const old = structuredClone(file) as Record<string, unknown>;
    delete old.timeChoices;
    for (const l of old.timeLinks as Record<string, unknown>[]) delete l.linkedAt;
    const older = await testDb();
    closers.push(older.close);
    await restoreBackup(older.db, old, "ui");
    expect(await older.db.select().from(timeLinks)).toHaveLength(2);
    expect(await older.db.select().from(playSessions)).toHaveLength(1);
  });
});
