import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { DEFAULT_SETTINGS } from "@gt/core/server";
import { schema, type Db, type DbHandle } from "../src/db/client.ts";
import { listActivity } from "../src/activity.ts";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  addSession,
  bulkUpdateGames,
  createAchievement,
  createGame,
  createLookup,
  deleteGame,
  fillLookup,
  getGame,
  getSettings,
  listGames,
  loadTrackerData,
  markComplete,
  moveToBacklog,
  promoteLookup,
  saveSettings,
  startPlaying,
  updateGame,
} from "../src/services/index.ts";
import { testDb } from "./helpers.ts";

const today = "2026-12-12";
let h: DbHandle;
let db: Db;

beforeEach(async () => {
  h = await testDb();
  db = h.db;
});
afterEach(async () => {
  await h.close();
});

describe("game lifecycle", () => {
  it("create → start → session → complete", async () => {
    const created = await createGame(db, { title: "  Enshrouded ", hltbMainMin: 2400, platform: "Linux" }, "ui");
    const g = created.result;
    expect(g).toMatchObject({ title: "Enshrouded", status: "backlog", origin: "backlog", owned: true, type: "Game" });
    expect(created.activityId).toBeGreaterThan(0);
    const [row] = await db.select().from(schema.games).where(eq(schema.games.id, g.id));
    expect(row!.titleKey).toBe("enshrouded");

    const started = await startPlaying(db, g.id, { target: "Main", clockStartMin: 30, today }, "ui");
    expect(started.result.game.status).toBe("playing");
    const pt = started.result.playthrough!;
    expect(pt).toMatchObject({ active: true, target: "Main", startedOn: today, clockStartMin: 30, playedMin: 30 });

    const s = await addSession(db, pt.id, { minutes: 90, playedOn: "2026-12-10", today }, "ui");
    expect(s.result.playthrough.playedMin).toBe(120);
    expect(s.result.playthrough.lastPlayedOn).toBe("2026-12-10");
    const [act] = await listActivity(db, { limit: 1 });
    expect(act!.summary).toBe("Added 1h 30m to Enshrouded");
    expect(act!.id).toBe(s.activityId);

    // An older session doesn't move lastPlayedOn back.
    await addSession(db, pt.id, { minutes: 15, playedOn: "2026-12-01", today }, "ui");
    const sessions = await db.select().from(schema.playSessions);
    expect(sessions.map((x) => x.minutes).sort()).toEqual([15, 90]);

    const done = await markComplete(db, g.id, { score: 8, today }, "ui");
    expect(done.result.completion).toMatchObject({
      completedOn: today,
      playedMin: 105, // this run: 135 on the clock minus the 30 it started with
      score: 8,
      playthroughId: pt.id,
    });
    const detail = await getGame(db, g.id);
    expect(detail.game.status).toBe("completed");
    expect(detail.playthroughs).toHaveLength(1);
    expect(detail.playthroughs[0]).toMatchObject({ active: false, playedMin: 135, lastPlayedOn: "2026-12-10" });
    expect(detail.playthroughs[0]!.sessions.map((x) => x.playedOn)).toEqual(["2026-12-10", "2026-12-01"]);
    expect(detail.completions).toHaveLength(1);
  });

  it("refuses invalid transitions with ConflictError", async () => {
    const { result: g } = await createGame(db, { title: "Celeste" }, "ui");
    await expect(moveToBacklog(db, g.id, "ui")).rejects.toThrow(ConflictError);
    await startPlaying(db, g.id, { target: "Main", today }, "ui");
    await expect(startPlaying(db, g.id, { target: "Main", today }, "ui")).rejects.toThrow(
      "This game is already being played.",
    );
    await markComplete(db, g.id, { today }, "ui");
    await expect(markComplete(db, g.id, { today }, "ui")).rejects.toThrow(ConflictError);
  });

  it("replays a completed game and allows finishing from the backlog", async () => {
    const { result: g } = await createGame(db, { title: "Hades" }, "ui");
    const quick = await markComplete(db, g.id, { completedOn: "2026-01-02", playedMin: 600, today }, "ui");
    expect(quick.result.completion).toMatchObject({ playthroughId: null, playedMin: 600 });
    const replay = await startPlaying(db, g.id, { target: "100%", platform: "Linux", today }, "ui");
    expect(replay.result.game).toMatchObject({ status: "playing", playedBefore: true, platform: "Linux" });
    const back = await moveToBacklog(db, g.id, "ui");
    expect(back.result.game.status).toBe("backlog");
    expect(back.result.playthrough!.active).toBe(false);
    const detail = await getGame(db, g.id);
    expect(detail.playthroughs).toHaveLength(1);
    expect(detail.completions).toHaveLength(1);
  });

  it("validates input with plain messages", async () => {
    await expect(createGame(db, { title: "  " }, "ui")).rejects.toThrow("Title can't be empty.");
    const { result: g } = await createGame(db, { title: "X" }, "ui");
    await expect(updateGame(db, g.id, { priority: "Urgent" as never }, "ui", today)).rejects.toThrow(ValidationError);
    const { result } = await startPlaying(db, g.id, { target: "Main", today }, "ui");
    await expect(addSession(db, result.playthrough!.id, { minutes: 0, today }, "ui")).rejects.toThrow(ValidationError);
    await expect(getGame(db, 9999)).rejects.toThrow(NotFoundError);
  });
});

describe("games", () => {
  it("bulk-updates several games with one activity", async () => {
    const ids: number[] = [];
    for (const title of ["A", "B", "C"]) ids.push((await createGame(db, { title }, "ui")).result.id);
    const before = (await listActivity(db, { limit: 100 })).length;
    const r = await bulkUpdateGames(db, ids, { priority: "High", owned: false }, "ui", today);
    expect(r.result.map((g) => [g.priority, g.owned])).toEqual([
      ["High", false],
      ["High", false],
      ["High", false],
    ]);
    expect((await listActivity(db, { limit: 100 })).length).toBe(before + 1);
    await expect(bulkUpdateGames(db, [ids[0]!, 999], { priority: "Low" }, "ui", today)).rejects.toThrow(NotFoundError);
  });

  it("lists by status and hides soft-deleted games", async () => {
    const a = (await createGame(db, { title: "Alpha" }, "ui")).result;
    const b = (await createGame(db, { title: "Beta" }, "ui")).result;
    await startPlaying(db, b.id, { target: "Main", today }, "ui");
    expect((await listGames(db, { status: "playing" })).map((g) => g.title)).toEqual(["Beta"]);
    await deleteGame(db, a.id, "ui");
    expect((await listGames(db)).map((g) => g.title)).toEqual(["Beta"]);
    expect((await listGames(db, { includeDeleted: true })).length).toBe(2);
    await expect(getGame(db, a.id)).rejects.toThrow(NotFoundError);
  });
});

describe("lookup", () => {
  it("fills and promotes a new item", async () => {
    const { result: item } = await createLookup(db, { name: "outer wilds" }, "ui");
    const filled = await fillLookup(
      db,
      item.id,
      { hltbMainMin: 1320, hltbExtraMin: 1500, hltb100Min: 1800, matchedAs: "Outer Wilds", matchPct: 97 },
      "ui",
    );
    expect(filled.result).toMatchObject({ status: "Filled", hltbMainMin: 1320, matchedAs: "Outer Wilds" });
    const p = await promoteLookup(db, item.id, { priority: "High", today }, "ui");
    expect(p.result.duplicate).toBe(false);
    expect(p.result.game).toMatchObject({
      title: "Outer Wilds",
      status: "backlog",
      hltbMainMin: 1320,
      hltbExtraMin: 1500,
      hltb100Min: 1800,
      priority: "High",
      addedOn: today,
    });
    expect(p.result.item).toMatchObject({ status: "Added", gameId: p.result.game.id });
    await expect(promoteLookup(db, item.id, {}, "ui")).rejects.toThrow(ConflictError);
  });

  it("marks duplicates instead of creating a second game", async () => {
    const { result: g } = await createGame(db, { title: "Hollow Knight" }, "ui");
    const { result: item } = await createLookup(db, { name: "HOLLOW  knight" }, "ui");
    const p = await promoteLookup(db, item.id, {}, "ui");
    expect(p.result.duplicate).toBe(true);
    expect(p.result.game.id).toBe(g.id);
    expect(p.result.item).toMatchObject({ status: "Duplicate", gameId: g.id });
    expect(await listGames(db)).toHaveLength(1);
  });
});

describe("settings", () => {
  it("returns defaults, saves partial updates and rejects invalid values", async () => {
    expect(await getSettings(db)).toEqual(DEFAULT_SETTINGS);
    const saved = await saveSettings(db, { yearlyGoal: 52, releaseEras: [2010, 1990, 2010] }, "ui");
    expect(saved.result.yearlyGoal).toBe(52);
    expect(saved.result.releaseEras).toEqual([1990, 2010]);
    expect(await getSettings(db)).toEqual(saved.result);
    await expect(saveSettings(db, { yearlyGoal: 0 }, "ui")).rejects.toThrow("Yearly goal must be at least 1.");
    expect((await getSettings(db)).yearlyGoal).toBe(52);
  });

  it("falls back to defaults for invalid stored keys", async () => {
    await db.insert(schema.settings).values({ id: 1, data: { yearlyGoal: -5, hoursPerWeek: 20, junk: true } });
    const s = await getSettings(db);
    expect(s.yearlyGoal).toBe(DEFAULT_SETTINGS.yearlyGoal);
    expect(s.hoursPerWeek).toBe(20);
  });
});

describe("loadTrackerData", () => {
  it("excludes soft-deleted games and their children", async () => {
    const keep = (await createGame(db, { title: "Keep" }, "ui")).result;
    const gone = (await createGame(db, { title: "Gone" }, "ui")).result;
    for (const g of [keep, gone]) {
      await startPlaying(db, g.id, { target: "Main", today }, "ui");
      await createAchievement(db, g.id, { name: "First steps" }, "ui");
      await markComplete(db, g.id, { today }, "ui");
    }
    await deleteGame(db, gone.id, "ui");
    const data = await loadTrackerData(db);
    expect(data.games.map((g) => g.id)).toEqual([keep.id]);
    for (const list of [data.playthroughs, data.completions, data.achievements]) {
      expect(list).toHaveLength(1);
      expect(list[0]!.gameId).toBe(keep.id);
    }
  });
});
