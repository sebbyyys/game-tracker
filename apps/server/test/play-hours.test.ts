/**
 * The time of day on play sessions: which source gives it, and that every change that moves or copies a row keeps it.
 * The server's zone is Europe/London here, and the days are in winter, so local hours are UTC hours.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { asc, eq, sql } from "drizzle-orm";
import { undo } from "../src/activity.ts";
import { exportZip } from "../src/backup/export.ts";
import { exportBackup, restoreBackup, type BackupFile } from "../src/backup/json.ts";
import { connectPglite, type DbHandle } from "../src/db/client.ts";
import { games, playSessions, playthroughs, suggestions, timeLinks } from "../src/db/schema.ts";
import { deletePlaythrough, deleteSession, endRun, mergeGames, mergeWithPreviousRun, splitRun, startPlaying, updateSession } from "../src/services/index.ts";
import { syncPlaytime } from "../src/steam/playtime-sync.ts";
import { acceptSuggestion } from "../src/steam/suggestions.ts";
import { chooseSource } from "../src/time/counting.ts";
import { reportTime, startTimer, stopTimer, updateLink, type ReportInput, type TimeCtx } from "../src/time/ingest.ts";
import { syncMinecraft } from "../src/time/minecraft.ts";
import { resetTimeLimiter } from "../src/routes/time.ts";
import { testDb } from "./helpers.ts";
import { body, setupSync } from "./steam-helpers.ts";

const today = "2026-12-12";
const ZONE = "Europe/London";
let closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
  resetTimeLimiter();
});

/** "10:00" today, or a full timestamp. */
const when = (t: string) => new Date(t.length === 5 ? `${today}T${t}:00Z` : t);
const ctx = (t: string): TimeCtx => ({ now: when(t), timeZone: ZONE, actor: "api" });

async function setup() {
  const t = await setupSync({ requests: [], owned: {}, wishlist: [], store: {} });
  closers.push(t.close);
  const rows = () => t.db.select().from(playSessions).orderBy(asc(playSessions.playedOn), asc(playSessions.id));
  const run = async (gameId: number, startedOn = "2026-12-01", mode: "new" | "continue" = "new") =>
    (await startPlaying(t.db, gameId, { target: "Main", startedOn, mode, today }, "ui")).result.playthrough!;
  const playing = async (title = "Lantern Deep", extra: Partial<typeof games.$inferInsert> = {}) => {
    const g = await t.add({ title }, extra);
    return { ...g, pt: (await run(g.id)).id };
  };
  const report = (at: string, input: Partial<ReportInput> & { key: string; source?: string }) => reportTime(t.db, ctx(at), { source: "Heroic", kind: "heroic", ...input });
  const link = async (key: string, gameId: number, at = "08:00") => {
    const [l] = await t.db.select().from(timeLinks).where(eq(timeLinks.externalKey, key));
    return updateLink(t.db, ctx(at), l!.id, { gameId });
  };
  /** A total source with a baseline at 10:00, linked to a game that is being played. */
  const tracked = async (kind: NonNullable<ReportInput["kind"]> = "heroic", title = "Lantern Deep") => {
    const g = await playing(title);
    await report("10:00", { source: kind, kind, key: title, totalMin: 100 });
    await link(title, g.id, "10:00");
    return g;
  };
  /** A session row written directly, with its run's time, as a source would have. */
  const row = async (playthroughId: number, playedOn: string, minutes: number, hours: Record<string, number> | null, source = "prism") => {
    await t.db.update(playthroughs).set({ playedMin: sql`${playthroughs.playedMin} + ${minutes}`, lastPlayedOn: playedOn }).where(eq(playthroughs.id, playthroughId));
    return (await t.db.insert(playSessions).values({ playthroughId, playedOn, minutes, hours, source }).returning())[0]!;
  };
  const hours = async () => (await rows()).map((r) => r.hours);
  return { ...t, rows, run, playing, report, link, tracked, row, hours };
}

describe("the session timer", () => {
  it("records from start to stop, adds to the day, and Undo takes it off again", async () => {
    const t = await setup();
    const g = await t.playing();
    await startTimer(t.db, ctx("18:00"), g.id);
    await stopTimer(t.db, ctx("18:30"));
    await startTimer(t.db, ctx("20:15"), g.id);
    const second = await stopTimer(t.db, ctx("21:30"));
    expect(await t.rows()).toMatchObject([{ source: "timer", minutes: 105, hours: { "18": 30, "20": 45, "21": 30 } }]);
    await undo(t.db, second.activityId!, "ui");
    expect(await t.rows()).toMatchObject([{ minutes: 30, hours: { "18": 30 } }]);
  });

  it("gives no time when the 16-hour limit cut the session", async () => {
    const t = await setup();
    const g = await t.playing();
    await startTimer(t.db, ctx("2026-12-11T01:00:00Z"), g.id);
    expect((await stopTimer(t.db, ctx("2026-12-11T18:00:00Z"))).minutes).toBe(960);
    expect(await t.rows()).toMatchObject([{ minutes: 960, hours: null }]);
  });

  it("splits a session over midnight between the two days", async () => {
    const t = await setup();
    const g = await t.playing();
    await startTimer(t.db, ctx("2026-12-10T23:30:00Z"), g.id);
    await stopTimer(t.db, ctx("2026-12-11T00:40:00Z"));
    expect(await t.rows()).toMatchObject([
      { playedOn: "2026-12-10", minutes: 30, hours: { "23": 30 } },
      { playedOn: "2026-12-11", minutes: 40, hours: { "0": 40 } },
    ]);
  });
});

describe("start and stop events", () => {
  it("record the time, unless the 16-hour limit cut it", async () => {
    const t = await setup();
    const g = await t.playing();
    const prism = { source: "Prism", kind: "prism" as const, key: "Lantern Deep" };
    await t.report("09:00", { ...prism, event: "start" });
    await t.link("Lantern Deep", g.id);
    await t.report("09:45", { ...prism, event: "stop" });
    expect(await t.hours()).toEqual([{ "9": 45 }]);
    await t.report("2026-12-10T00:00:00Z", { ...prism, event: "start" });
    await t.report("2026-12-10T20:00:00Z", { ...prism, event: "stop" });
    expect(await t.rows()).toMatchObject([
      { playedOn: "2026-12-10", minutes: 960, hours: null },
      { playedOn: "2026-12-12", minutes: 45, hours: { "9": 45 } },
    ]);
  });
});

describe("launcher totals", () => {
  const sent = async (kind: NonNullable<ReportInput["kind"]>, now: string, input: { totalMin: number; at?: Date }) => {
    const t = await setup();
    await t.tracked(kind);
    await t.report(now, { source: kind, kind, key: "Lantern Deep", ...input });
    return t.rows();
  };

  it("Heroic and Prism: the sitting that ended at `at`", async () => {
    for (const kind of ["heroic", "prism"] as const)
      expect(await sent(kind, "20:40", { totalMin: 160, at: when("20:30") })).toMatchObject([{ minutes: 60, hours: { "19": 30, "20": 30 } }]);
  });

  it("Lutris, Playnite and other sources: the minutes, with no time of day", async () => {
    for (const kind of ["lutris", "playnite", "generic", "mcserver"] as const)
      expect(await sent(kind, "20:40", { totalMin: 160, at: when("20:30") })).toMatchObject([{ minutes: 60, hours: null }]);
  });

  it("no time without `at`, long after it, or when the gain doesn't fit since the report before", async () => {
    expect(await sent("heroic", "20:40", { totalMin: 160 })).toMatchObject([{ minutes: 60, hours: null }]);
    // Sent more than 3 hours after the play ended: the computer may have been away for several sittings.
    expect(await sent("heroic", "23:45", { totalMin: 160, at: when("20:30") })).toMatchObject([{ minutes: 60, hours: null }]);
    // The report before was at 10:00: three hours of play can't have ended at 11:00.
    expect(await sent("heroic", "11:05", { totalMin: 280, at: when("11:00") })).toMatchObject([{ minutes: 180, hours: null }]);
    // More than 16 hours is never one sitting.
    expect(await sent("heroic", "2026-12-13T10:05:00Z", { totalMin: 1100 + 100, at: when("2026-12-13T10:00:00Z") })).toMatchObject([{ hours: null }, { hours: null }]);
  });

  it("no time for a first report that brings a baseline", async () => {
    const t = await setup();
    const g = await t.playing();
    await t.report("09:00", { key: "Lantern Deep", totalMin: 60, baselineMin: 0, at: when("08:55") });
    expect((await t.db.select().from(timeLinks))[0]!.pending).toEqual([{ date: today, minutes: 60 }]);
    await t.link("Lantern Deep", g.id);
    expect(await t.rows()).toMatchObject([{ minutes: 60, hours: null }]);
  });

  it("no time for what is left of a gain after switching sources", async () => {
    const t = await setup();
    const g = await t.tracked("prism");
    await t.report("10:00", { key: "Other copy", totalMin: 500 });
    await t.link("Other copy", g.id, "10:00");
    const [, heroic] = (await body(await t.api("/api/time/sources"))).sources as { id: number }[];
    await chooseSource(t.db, { now: when("20:00"), actor: "ui" }, g.id, heroic!.id);
    await t.report("20:30", { key: "Other copy", totalMin: 590, at: when("20:25") });
    expect(await t.rows()).toMatchObject([{ minutes: 30, hours: null }]);
  });

  it("keeps the time for a key that waits for a game, and drops it when part was counted already", async () => {
    const t = await setup();
    for (const key of ["Waits", "Counted"]) {
      await t.report("18:00", { key, totalMin: 100 });
      await t.report("20:40", { key, totalMin: 160, at: when("20:30") });
    }
    const hours = { "19": 30, "20": 30 };
    expect((await t.db.select().from(timeLinks)).map((l) => l.pending)).toEqual([[{ date: today, minutes: 60, hours }], [{ date: today, minutes: 60, hours }]]);
    const a = await t.playing("Waits");
    await t.link("Waits", a.id, "21:00");
    const b = await t.playing("Counted");
    await t.row(b.pt, today, 25, null);
    await t.link("Counted", b.id, "21:00");
    expect((await t.rows()).filter((r) => r.source === "heroic")).toMatchObject([
      { playthroughId: a.pt, minutes: 60, hours },
      { playthroughId: b.pt, minutes: 35, hours: null },
    ]);
  });

  it("the Minecraft server's hourly read has no time", async () => {
    const t = await setup();
    const g = await t.playing();
    const dir = fileURLToPath(new URL("./fixtures/mc-stats/world/stats", import.meta.url));
    const read = (at: string) => syncMinecraft(t.db, dir, { timeZone: ZONE, now: () => when(at) });
    await read("10:00");
    await t.link("11111111-2222-3333-4444-555555555555", g.id);
    await t.db.update(timeLinks).set({ lastTotalMin: 30 });
    await read("11:00");
    expect(await t.rows()).toMatchObject([{ source: "mcserver", hours: null }]);
  });
});

describe("Steam", () => {
  /** A game first read at 18:00 on 100 minutes. */
  async function steam(status: "playing" | "backlog" = "playing") {
    const t = await setup();
    const extra = { steamAppId: 10, owned: true };
    const g = status === "playing" ? await t.playing("Lantern Deep", extra) : await t.add({ title: "Lantern Deep" }, extra);
    const sync = (at: string, playtimeMin: number, last: string | null) =>
      syncPlaytime(t.db, [{ appId: 10, name: "Lantern Deep", playtimeMin, lastPlayedOn: last ? today : null, lastPlayedAt: last ? when(last) : null }], { timeZone: ZONE, now: when(at) });
    await sync("12:00", 100, null);
    return { ...t, g, sync };
  }

  it("records the time when the read before was at most 3 hours ago and Steam says when", async () => {
    const t = await steam();
    await t.sync("15:00", 160, "14:30");
    expect(await t.rows()).toMatchObject([{ source: "steam", minutes: 60, hours: { "13": 30, "14": 30 } }]);
    const next = await t.sync("16:00", 180, "15:50");
    expect(await t.rows()).toMatchObject([{ minutes: 80, hours: { "13": 30, "14": 30, "15": 20 } }]);
    await undo(t.db, next.activityId!, "ui");
    expect(await t.rows()).toMatchObject([{ minutes: 60, hours: { "13": 30, "14": 30 } }]);
  });

  it("gives none after a longer gap, without a last-played time, or with an old one", async () => {
    const t = await steam();
    await t.sync("15:01", 130, "14:30");
    await t.sync("16:00", 160, null);
    await t.sync("17:00", 190, "14:30");
    expect(await t.rows()).toMatchObject([{ minutes: 90, hours: null }]);
  });

  it("keeps the earlier hours when a later gain has none", async () => {
    const t = await steam();
    await t.sync("13:00", 130, "12:50");
    await t.sync("20:00", 190, "19:50");
    expect(await t.rows()).toMatchObject([{ minutes: 90, hours: { "12": 30 } }]);
  });

  it("keeps the time in a Start playing suggestion, over several reads", async () => {
    const t = await steam("backlog");
    await t.sync("13:00", 130, "12:50");
    await t.sync("14:00", 160, "13:50");
    const [s] = await t.db.select().from(suggestions);
    expect((s!.payload as { days: unknown }).days).toEqual([{ date: today, minutes: 60, hours: { "12": 30, "13": 30 } }]);
    const r = await acceptSuggestion(t.db, s!.id, { today, source: "ui" });
    expect(await t.rows()).toMatchObject([{ minutes: 60, hours: { "12": 30, "13": 30 } }]);
    await undo(t.db, r.activityId!, "ui");
    expect(await t.rows()).toEqual([]);
  });
});

describe("changes that move or copy a session", () => {
  const evening = { "20": 45, "21": 30 };

  it("deleting a session or a run, and undo, keep it", async () => {
    const t = await setup();
    const g = await t.playing();
    const s = await t.row(g.pt, "2026-12-02", 90, evening);
    const before = await t.rows();
    const one = await deleteSession(t.db, s.id, "ui");
    await undo(t.db, one.activityId, "ui");
    expect(await t.rows()).toEqual(before);
    await endRun(t.db, g.id, { result: "dropped", endedOn: "2026-12-03", today }, "ui");
    const all = await deletePlaythrough(t.db, g.pt, "ui");
    expect(await t.rows()).toEqual([]);
    await undo(t.db, all.activityId, "ui");
    expect(await t.rows()).toEqual(before);
  });

  it("a change to the minutes or day of a typed row drops it, a new note doesn't, and undo puts it back", async () => {
    const t = await setup();
    const g = await t.playing();
    // Typed time has none; a restored file could hold some.
    const s = await t.row(g.pt, "2026-12-02", 90, evening, "manual");
    await updateSession(t.db, s.id, { note: "Boss down" }, today, "ui");
    expect(await t.hours()).toEqual([evening]);
    for (const patch of [{ minutes: 60 }, { playedOn: "2026-12-03" }]) {
      const r = await updateSession(t.db, s.id, patch, today, "ui");
      expect(await t.hours()).toEqual([null]);
      await undo(t.db, r.activityId, "ui");
      expect(await t.hours()).toEqual([evening]);
    }
  });

  it("splitting a run moves rows whole, merging adds up the same day, and undo restores both", async () => {
    const t = await setup();
    const g = await t.playing();
    await t.row(g.pt, "2026-12-02", 90, evening);
    await t.row(g.pt, "2026-12-05", 60, { "9": 60 });
    const before = await t.rows();
    const cut = await splitRun(t.db, g.pt, { date: "2026-12-05", earlier: { ended: "stopped" }, today }, "ui");
    expect(await t.hours()).toEqual([evening, { "9": 60 }]);
    await undo(t.db, cut.activityId, "ui");
    expect(await t.rows()).toEqual(before);

    await endRun(t.db, g.id, { result: "shelved", endedOn: "2026-12-06", today }, "ui");
    const second = await t.run(g.id, "2026-12-08");
    await t.row(second.id, "2026-12-05", 30, { "9": 10, "22": 20 });
    await t.row(second.id, "2026-12-02", 15, null);
    const both = await t.rows();
    const merged = await mergeWithPreviousRun(t.db, second.id, today, "ui");
    expect(await t.rows()).toMatchObject([
      { playedOn: "2026-12-02", minutes: 105, hours: evening },
      { playedOn: "2026-12-05", minutes: 90, hours: { "9": 70, "22": 20 } },
    ]);
    await undo(t.db, merged.activityId, "ui");
    expect(await t.rows()).toEqual(both);
  });

  it("merging two games keeps it", async () => {
    const t = await setup();
    const keep = await t.playing("Lantern Deep");
    const drop = await t.add({ title: "Lantern Deep copy" });
    const run = await t.run(drop.id);
    await endRun(t.db, drop.id, { result: "dropped", endedOn: "2026-12-03", today }, "ui");
    await t.row(run.id, "2026-12-02", 90, evening);
    const before = await t.rows();
    const r = await mergeGames(t.db, keep.id, drop.id, "ui");
    expect(await t.hours()).toEqual([evening]);
    await undo(t.db, r.activityId, "ui");
    expect(await t.rows()).toEqual(before);
  });
});

describe("backup and export", () => {
  const evening = { "20": 45, "21": 30 };
  async function filled() {
    const t = await setup();
    const g = await t.playing();
    await t.row(g.pt, "2026-12-02", 75, evening);
    await t.row(g.pt, "2026-12-03", 90, { "8": 30 });
    await t.row(g.pt, "2026-12-04", 20, null, "manual");
    await t.report("18:00", { key: "Waits", totalMin: 100 });
    await t.report("20:40", { key: "Waits", totalMin: 160, at: when("20:30") });
    const file = JSON.parse(JSON.stringify(await exportBackup(t.db))) as BackupFile;
    return { ...t, file };
  }
  const restored = async (file: unknown) => {
    const h = await testDb();
    closers.push(h.close);
    await restoreBackup(h.db, file, "ui");
    return {
      hours: (await h.db.select().from(playSessions).orderBy(asc(playSessions.id))).map((r) => r.hours),
      pending: (await h.db.select().from(timeLinks)).map((l) => l.pending),
    };
  };

  it("keeps the time through a round trip", async () => {
    const t = await filled();
    expect(await restored(t.file)).toEqual({ hours: [evening, { "8": 30 }, null], pending: [[{ date: today, minutes: 60, hours: { "19": 30, "20": 30 } }]] });
  });

  it("restores a backup from before the column, and drops hours that don't fit", async () => {
    const t = await filled();
    const old = structuredClone(t.file);
    for (const s of old.playSessions) delete s.hours;
    for (const l of old.timeLinks as { pending: { hours?: unknown }[] }[]) for (const p of l.pending) delete p.hours;
    expect(await restored(old)).toEqual({ hours: [null, null, null], pending: [[{ date: today, minutes: 60 }]] });
    const bad = structuredClone(t.file);
    bad.playSessions[0]!.hours = { "20": 500 };
    bad.playSessions[1]!.hours = "evening";
    expect((await restored(bad)).hours).toEqual([null, null, null]);
  });

  it("adds up the time of rows a restore has to join", async () => {
    const t = await filled();
    const file = structuredClone(t.file);
    const [first] = file.playSessions;
    file.playSessions.push({ ...first!, id: 999, minutes: 40, hours: { "21": 10, "23": 20 } });
    expect((await restored(file)).hours[0]).toEqual({ "20": 45, "21": 40, "23": 20 });
  });

  it("writes a readable column in play-sessions.csv", async () => {
    const t = await filled();
    const zip = Buffer.from(await new Response(await exportZip(t.db, { today, timeZone: ZONE, dataDir: "/nonexistent" })).arrayBuffer());
    const { inflateRawSync } = await import("node:zlib");
    const files = new Map<string, string>();
    for (let at = zip.indexOf("PK\x01\x02"); at >= 0 && zip.readUInt32LE(at) === 0x02014b50; at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)) {
      const local = zip.readUInt32LE(at + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + zip.readUInt32LE(at + 20));
      files.set(zip.subarray(at + 46, at + 46 + zip.readUInt16LE(at + 28)).toString(), (zip.readUInt16LE(at + 10) === 8 ? inflateRawSync(data) : data).toString());
    }
    const lines = files.get("play-sessions.csv")!.trim().split(/\r?\n/);
    expect(lines[0]).toMatch(/Note,Time of day$/);
    expect(lines[1]).toMatch(/,20:00 to 22:00$/);
    expect(lines[2]).toMatch(/,08:00 to 09:00 \(30 of 90 min\)$/);
    expect(lines[3]).toMatch(/,$/);
  });
});

describe("the API", () => {
  it("sends the hours where they are known, and sums them up", async () => {
    const t = await setup();
    const g = await t.playing();
    for (const day of ["02", "03", "04", "05", "06"]) await t.row(g.pt, `2026-12-${day}`, 130, { "20": 60, "21": 60 });
    await t.row(g.pt, "2026-12-07", 20, null, "manual");
    const hours = { "20": 60, "21": 60 };
    const detail = await body(await t.api(`/api/games/${g.id}`));
    expect(detail.playthroughs[0].sessions[1].hours).toEqual(hours);
    expect(detail.playthroughs[0].sessions[0]).not.toHaveProperty("hours");
    const list = await body(await t.api("/api/sessions"));
    expect(list[1].hours).toEqual(hours);
    expect(list[0]).not.toHaveProperty("hours");
    const cal = await body(await t.api("/api/calendar?from=2026-12-01&to=2026-12-12"));
    expect(cal.days[0].games[0].entries[0].hours).toEqual(hours);
    const insights = await body(await t.api("/api/stats/insights"));
    expect(insights.timeOfDay).toMatchObject({ minutes: 600, days: 5, mostly: { from: 20, to: 21 } });
    expect(insights.timeOfDay.hours).toHaveLength(24);
  });
});

describe("the migration", () => {
  it("adds an empty column and changes no row", async () => {
    const tmp = await mkdtemp(join(tmpdir(), "gt-hours-"));
    closers.push(() => rm(tmp, { recursive: true, force: true }));
    await cp(fileURLToPath(new URL("../drizzle", import.meta.url)), join(tmp, "drizzle"), { recursive: true });
    const journalPath = join(tmp, "drizzle/meta/_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8"));
    journal.entries = journal.entries.filter((e: { idx: number }) => e.idx < 31);
    await writeFile(journalPath, JSON.stringify(journal));
    process.env.MIGRATIONS_DIR = join(tmp, "drizzle");
    let old: DbHandle;
    try {
      old = await connectPglite(join(tmp, "pg"));
    } finally {
      delete process.env.MIGRATIONS_DIR;
    }
    const rows = async (h: DbHandle, q: ReturnType<typeof sql>) => ((await h.db.execute(q)) as unknown as { rows: Record<string, unknown>[] }).rows;
    await old.db.execute(sql`insert into games (title, title_key) values ('A', 'a')`);
    await old.db.execute(sql`insert into playthroughs (game_id, active, played_min) values (1, true, 90)`);
    await old.db.execute(sql`insert into play_sessions (playthrough_id, played_on, minutes, note, source) values (1, '2026-12-10', 30, 'From Steam', 'steam'), (1, '2026-12-10', 60, null, 'manual')`);
    const all = sql`select id, playthrough_id, played_on, minutes, note, source, created_at from play_sessions order by id`;
    const before = await rows(old, all);
    await old.close();

    const upgraded = await connectPglite(join(tmp, "pg"));
    closers.push(upgraded.close);
    expect(await rows(upgraded, all)).toEqual(before);
    expect(await rows(upgraded, sql`select hours from play_sessions`)).toEqual([{ hours: null }, { hours: null }]);
    await upgraded.db.execute(sql`update play_sessions set hours = '{"20": 30}'::jsonb where id = 1`);
    for (const bad of ["[1]", '"x"', "null"]) await expect(upgraded.db.execute(sql`update play_sessions set hours = ${bad}::jsonb where id = 2`)).rejects.toThrow();
  });
});
