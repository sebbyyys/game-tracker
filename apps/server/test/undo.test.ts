import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { schema, type Db, type DbHandle } from "../src/db/client.ts";
import { listActivity, record, restoreOp, undo } from "../src/activity.ts";
import { applyLicenceDates } from "../src/import/steam-licences.ts";
import {
  ConflictError,
  addSession,
  bulkUpdateGames,
  createAchievement,
  createGame,
  createLookup,
  deleteAchievement,
  deleteCompletion,
  deleteGame,
  deletePlaythrough,
  deleteSession,
  fillLookup,
  getGame,
  getSettings,
  listGames,
  listLookup,
  markComplete,
  moveToBacklog,
  promoteLookup,
  saveSettings,
  startPlaying,
  updateAchievement,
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

/** A game mid-playthrough with a session, an achievement and an earlier completion. */
async function seed() {
  const { result: g } = await createGame(db, { title: "Enshrouded", priority: "Medium", hltbMainMin: 2400 }, "ui");
  await markComplete(db, g.id, { completedOn: "2025-05-01", playedMin: 500, score: 7, today }, "ui");
  const { result: started } = await startPlaying(db, g.id, { target: "Main", clockStartMin: 60, today }, "ui");
  const pt = started.playthrough!;
  await addSession(db, pt.id, { minutes: 45, playedOn: "2026-12-01", today }, "ui");
  const { result: ach } = await createAchievement(db, g.id, { name: "Survivor", rarityPct: 12.5, unlockedOn: "2026-12-02", status: "Unlocked" }, "ui");
  return { g, pt, ach };
}

/** Raw rows (incl. timestamps other than updated_at) to prove undo restores exactly. */
async function rawState() {
  const strip = <T extends { updatedAt?: unknown }>(rows: T[]) => rows.map(({ updatedAt: _u, ...r }) => r);
  return {
    games: strip(await db.select().from(schema.games).orderBy(asc(schema.games.id))),
    playthroughs: strip(await db.select().from(schema.playthroughs).orderBy(asc(schema.playthroughs.id))),
    sessions: await db.select().from(schema.playSessions).orderBy(asc(schema.playSessions.id)),
    completions: strip(await db.select().from(schema.completions).orderBy(asc(schema.completions.id))),
    achievements: strip(await db.select().from(schema.achievements).orderBy(asc(schema.achievements.id))),
    lookup: strip(await db.select().from(schema.lookupItems).orderBy(asc(schema.lookupItems.id))),
  };
}

/** Run an action, undo it, and check the database is back where it started. */
async function roundTrip(action: () => Promise<{ activityId: number }>, check?: () => Promise<unknown>) {
  const before = await rawState();
  const beforeView = check ? await check() : undefined;
  const { activityId } = await action();
  expect(await rawState()).not.toEqual(before);
  const u = await undo(db, activityId, "ui");
  expect(await rawState()).toEqual(before);
  if (check) expect(await check()).toEqual(beforeView);
  return u;
}

describe("undo", () => {
  it("undoes adding a session", async () => {
    const { g, pt } = await seed();
    const u = await roundTrip(
      () => addSession(db, pt.id, { minutes: 90, playedOn: "2026-12-11", today }, "ui"),
      () => getGame(db, g.id),
    );
    expect(u.result.summary).toBe("Added 1h 30m to Enshrouded");
    const [latest] = await listActivity(db, { limit: 1 });
    expect(latest).toMatchObject({ summary: "Undid: Added 1h 30m to Enshrouded", undoable: false });
  });

  it("undoes marking complete", async () => {
    const { g } = await seed();
    await roundTrip(() => markComplete(db, g.id, { score: 9, today }, "ui"), () => getGame(db, g.id));
  });

  it("undoes starting to play", async () => {
    const { result: g } = await createGame(db, { title: "Celeste" }, "ui");
    await roundTrip(() => startPlaying(db, g.id, { target: "100%", platform: "Linux", today }, "ui"), () => getGame(db, g.id));
  });

  it("undoes moving back to the backlog", async () => {
    const { g } = await seed();
    await roundTrip(() => moveToBacklog(db, g.id, "ui"), () => getGame(db, g.id));
  });

  it("undoes deleting a game", async () => {
    const { g } = await seed();
    const before = await getGame(db, g.id);
    const { activityId } = await deleteGame(db, g.id, "ui");
    expect(await listGames(db)).toHaveLength(0);
    await undo(db, activityId, "ui");
    expect(await getGame(db, g.id)).toEqual(before);
  });

  it("undoes deleting an achievement, re-using its id", async () => {
    const { g, ach } = await seed();
    await roundTrip(() => deleteAchievement(db, ach.id, "ui"), () => getGame(db, g.id));
    // The identity sequence was moved past re-inserted ids.
    const { result: next } = await createAchievement(db, g.id, { name: "Another" }, "ui");
    expect(next.id).toBeGreaterThan(ach.id);
  });

  it("undoes deleting sessions, completions and playthroughs", async () => {
    const { g, pt } = await seed();
    const detail = await getGame(db, g.id);
    const session = detail.playthroughs[0]!.sessions[0]!;
    await roundTrip(() => deleteSession(db, session.id, "ui"), () => getGame(db, g.id));
    await roundTrip(() => deleteCompletion(db, detail.completions[0]!.id, "ui"), () => getGame(db, g.id));
    await markComplete(db, g.id, { today }, "ui");
    await roundTrip(() => deletePlaythrough(db, pt.id, "ui"), () => getGame(db, g.id));
  });

  it("undoes edits, bulk edits and achievement updates", async () => {
    const { g, ach } = await seed();
    const { result: b } = await createGame(db, { title: "Second", priority: "Low", owned: false }, "ui");
    const { result: c } = await createGame(db, { title: "Third", platform: "PS2" }, "ui");
    await roundTrip(() => updateGame(db, g.id, { title: "Enshrouded (2024)", notes: "Co-op" }, "ui", today), () => getGame(db, g.id));
    await roundTrip(
      () => bulkUpdateGames(db, [g.id, b.id, c.id], { priority: "High", platform: "Linux" }, "ui", today),
      () => listGames(db),
    );
    await roundTrip(() => updateAchievement(db, ach.id, { status: "Locked", unlockedOn: null }, "ui"));
  });

  it("undoes lookup fill and promote", async () => {
    const { result: item } = await createLookup(db, { name: "Tunic" }, "ui");
    await roundTrip(() => fillLookup(db, item.id, { hltbMainMin: 700, hltbExtraMin: 900, hltb100Min: 1200 }, "ui"));
    await fillLookup(db, item.id, { hltbMainMin: 700, hltbExtraMin: 900, hltb100Min: 1200 }, "ui");
    await roundTrip(() => promoteLookup(db, item.id, { today }, "ui"), () => listLookup(db));
    expect(await listGames(db)).toHaveLength(0);
  });

  it("undoes settings changes, including the first save", async () => {
    const defaults = await getSettings(db);
    const first = await saveSettings(db, { yearlyGoal: 25 }, "ui");
    const second = await saveSettings(db, { hoursPerWeek: 4, platforms: ["Deck"] }, "ui");
    await undo(db, second.activityId, "ui");
    expect(await getSettings(db)).toEqual({ ...defaults, yearlyGoal: 25 });
    await undo(db, first.activityId, "ui");
    expect(await getSettings(db)).toEqual(defaults);
    expect(await db.select().from(schema.settings)).toHaveLength(0);
  });

  it("refuses double undo", async () => {
    const { result: g } = await createGame(db, { title: "Celeste" }, "ui");
    const { activityId } = await updateGame(db, g.id, { priority: "High" }, "ui", today);
    await undo(db, activityId, "ui");
    await expect(undo(db, activityId, "ui")).rejects.toThrow("This change was already undone.");
  });

  it("refuses when a later change touched the same rows, until that one is undone", async () => {
    const { g, pt } = await seed();
    const s1 = await addSession(db, pt.id, { minutes: 30, today }, "ui");
    const s2 = await addSession(db, pt.id, { minutes: 20, today }, "ui");
    await expect(undo(db, s1.activityId, "ui")).rejects.toThrow(ConflictError);
    await expect(undo(db, s1.activityId, "ui")).rejects.toThrow(/Added 0h 20m to Enshrouded/);
    await undo(db, s2.activityId, "ui");
    await undo(db, s1.activityId, "ui");
    const detail = await getGame(db, g.id);
    expect(detail.playthroughs[0]!.playedMin).toBe(105);
  });

  it("refuses to undo creating a game after something was added to it", async () => {
    const { result: g } = await createGame(db, { title: "Celeste" }, "ui");
    const created = await listActivity(db, { limit: 1 });
    await createAchievement(db, g.id, { name: "Summit" }, "ui");
    await expect(undo(db, created[0]!.id, "ui")).rejects.toThrow(ConflictError);
  });

  it("allows undoing an older change when later changes touched other rows", async () => {
    const { result: a } = await createGame(db, { title: "A" }, "ui");
    const { result: b } = await createGame(db, { title: "B" }, "ui");
    const editA = await updateGame(db, a.id, { priority: "High" }, "ui", today);
    await updateGame(db, b.id, { priority: "Low" }, "ui", today);
    await undo(db, editA.activityId, "ui");
    expect((await getGame(db, a.id)).game.priority).toBeNull();
    expect((await getGame(db, b.id)).game.priority).toBe("Low");
  });
});

describe("undoing an added game after the automatic details lookup filled it", () => {
  /** What the lookup does to a game: set the empty fields, as one activity of its own. */
  async function fill(id: number) {
    return db.transaction(async (tx) => {
      const [row] = await tx.select().from(schema.games).where(eq(schema.games.id, id));
      const undoOps = [restoreOp("games", row!, { genre: "Puzzle" })];
      await tx.update(schema.games).set({ genre: "Puzzle" }).where(eq(schema.games.id, id));
      return record(tx, { action: "details.fill", summary: `Filled in details for ${row!.title}: genre`, undo: undoOps, source: "system" });
    });
  }
  const undoneAt = async (id: number) => (await listActivity(db)).find((a) => a.id === id)!.undoneAt;

  it("takes back games added from the licence list, with the dates, in one step", async () => {
    await saveSettings(db, { defaultPlatform: "Linux" }, "ui");
    const { result: had } = await createGame(db, { title: "Zz Harbour", addedOn: "2026-12-12" }, "ui");
    const m = await applyLicenceDates(db, [{ gameId: had.id, date: "2024-01-05" }], today, "ui", [
      { title: "Zz Lantern", date: "2024-02-01", status: "backlog" },
      { title: "Zz Quarry", date: "2024-03-01", status: "completed", completedOn: "2024-04-01", score: 8, playedMin: 600 },
    ]);
    expect((await getGame(db, m.result.added[0]!)).game.platform).toBe("Linux");
    const fills = [await fill(m.result.added[0]!), await fill(m.result.added[1]!)];
    await undo(db, m.activityId!, "ui");
    expect((await db.select().from(schema.games)).map((g) => [g.title, g.addedOn])).toEqual([["Zz Harbour", "2026-12-12"]]);
    expect(await db.select().from(schema.completions)).toEqual([]);
    for (const id of fills) expect(await undoneAt(id)).not.toBeNull();
  });

  it("still refuses when you changed the game yourself afterwards", async () => {
    const { result: g, activityId } = await createGame(db, { title: "Zz Lantern" }, "ui");
    const filled = await fill(g.id);
    await updateGame(db, g.id, { notes: "Keep this" }, "ui", today);
    await expect(undo(db, activityId!, "ui")).rejects.toThrow(ConflictError);
    expect((await getGame(db, g.id)).game.notes).toBe("Keep this");
    expect(await undoneAt(filled)).toBeNull();
  });

  it("still refuses when the fill was on a game that was there before", async () => {
    const { result: g } = await createGame(db, { title: "Zz Lantern" }, "ui");
    const edit = await updateGame(db, g.id, { priority: "High" }, "ui", today);
    await fill(g.id);
    await expect(undo(db, edit.activityId!, "ui")).rejects.toThrow(ConflictError);
  });
});
