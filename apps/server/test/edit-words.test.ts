/** What edits are called in the activity log, and what Undo says came back. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listActivity, undo } from "../src/activity.ts";
import { type Db, type DbHandle } from "../src/db/client.ts";
import { bulkUpdateGames, createGame, markComplete, startPlaying, updateCompletion, updateGame, updatePlaythrough } from "../src/services/index.ts";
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

const game = async (title: string, more: Record<string, unknown> = {}) => (await createGame(db, { title, ...more }, "ui")).result;
const summaryOf = async (id: number) => (await listActivity(db, {})).find((i) => i.id === id)!.summary;
/** Makes the change, returns what the log calls it and what undoing it says. */
async function both(change: Promise<{ activityId: number }>) {
  const { activityId } = await change;
  const summary = await summaryOf(activityId);
  const { result } = await undo(db, activityId, "ui");
  return [summary, result.message];
}

describe("game edits", () => {
  it("names the value: changed, set from nothing, cleared", async () => {
    const g = await game("Hades", { priority: "High" });
    expect(await both(updateGame(db, g.id, { priority: "Low" }, "ui", today))).toEqual([
      "Changed the priority of Hades from High to Low",
      "Undone. The priority of Hades is High again.",
    ]);
    expect(await both(updateGame(db, g.id, { priority: null }, "ui", today))).toEqual([
      "Cleared the priority of Hades (it was High)",
      "Undone. The priority of Hades is High again.",
    ]);
    expect(await both(updateGame(db, g.id, { genre: "Action" }, "ui", today))).toEqual(["Set the genre of Hades to Action", "Undone. Hades has no genre again."]);
  });

  it("uses the screens' words for lengths, dates and titles", async () => {
    const g = await game("Hades", { hltbMainMin: 1200, addedOn: "2026-01-03" });
    expect(await both(updateGame(db, g.id, { hltbMainMin: 1500 }, "ui", today))).toEqual([
      "Changed the HLTB main story of Hades from 20h 00m to 25h 00m",
      "Undone. The HLTB main story of Hades is 20h 00m again.",
    ]);
    expect(await both(updateGame(db, g.id, { addedOn: "2025-11-20" }, "ui", today))).toEqual([
      'Changed the "Got it on" date of Hades from 3 Jan 2026 to 20 Nov 2025',
      'Undone. The "Got it on" date of Hades is 3 Jan 2026 again.',
    ]);
    expect(await both(updateGame(db, g.id, { title: "Hades II" }, "ui", today))).toEqual(["Renamed Hades to Hades II", "Undone. The title is Hades again."]);
  });

  it("calls a wishlist game's date what its form calls it", async () => {
    const g = await game("Hades", { owned: false, addedOn: "2026-01-03" });
    expect(await both(updateGame(db, g.id, { addedOn: "2025-11-20" }, "ui", today))).toEqual([
      'Changed the "Wishlisted on" date of Hades from 3 Jan 2026 to 20 Nov 2025',
      'Undone. The "Wishlisted on" date of Hades is 3 Jan 2026 again.',
    ]);
    expect(await both(updateGame(db, g.id, { addedOn: null }, "ui", today))).toEqual([
      'Cleared the "Wishlisted on" date of Hades (it was 3 Jan 2026)',
      'Undone. The "Wishlisted on" date of Hades is 3 Jan 2026 again.',
    ]);
  });

  it("says yes/no fields as sentences", async () => {
    const g = await game("Hades", { owned: false });
    expect(await both(updateGame(db, g.id, { owned: true }, "ui", today))).toEqual(["Marked Hades as owned", "Undone. Hades is marked as not owned again."]);
    expect((await both(updateGame(db, g.id, { ongoing: true }, "ui", today)))[0]).toBe("Marked Hades as ongoing");
    expect((await both(updateGame(db, g.id, { trackAchievements: false }, "ui", today)))[0]).toBe("Changed the achievement tracking of Hades from Automatic to Never");
  });

  it("never puts notes or links in a message", async () => {
    const g = await game("Hades", { notes: "secret one" });
    const [s1, m1] = await both(updateGame(db, g.id, { notes: "secret two" }, "ui", today));
    expect([s1, m1]).toEqual(["Changed the notes of Hades", "Undone. The notes of Hades are back as before."]);
    const [s2, m2] = await both(updateGame(db, g.id, { backloggdUrl: "https://example.com/private" }, "ui", today));
    expect([s2, m2]).toEqual(["Changed the Backloggd link of Hades", "Undone. Hades has no Backloggd link again."]);
    expect((await both(updateGame(db, g.id, { notes: null }, "ui", today)))[0]).toBe("Cleared the notes of Hades");
  });

  it("names two or three fields, and stays as before for more or for none of the listed ones", async () => {
    const g = await game("Hades", { priority: "High" });
    expect(await both(updateGame(db, g.id, { priority: "Low", platform: "Switch" }, "ui", today))).toEqual([
      "Changed the priority and platform of Hades",
      "Undone: Changed the priority and platform of Hades",
    ]);
    expect((await both(updateGame(db, g.id, { priority: "Low", platform: "PC", genre: "RPG" }, "ui", today)))[0]).toBe("Changed the priority, platform and genre of Hades");
    expect((await both(updateGame(db, g.id, { priority: "Low", platform: "PC", genre: "RPG", releaseYear: 2020 }, "ui", today)))[0]).toBe("Edited Hades");
    expect(await both(updateGame(db, g.id, { ongoingReviewed: true }, "ui", today))).toEqual(["Edited Hades", "Undone: Edited Hades"]);
    expect((await both(updateGame(db, g.id, { coverFocus: { x: 10, y: 20, zoom: 1.2, fit: "fill" } }, "ui", today)))[0]).toBe("Moved the picture focus of Hades");
  });

  it("keeps the undo answer short for a long title", async () => {
    const g = await game(`A ${"very ".repeat(30)}long title`, { priority: "High" });
    const [, message] = await both(updateGame(db, g.id, { priority: "Low" }, "ui", today));
    expect(message!.length).toBeLessThanOrEqual(100);
    const [, two] = await both(updateGame(db, g.id, { priority: "Low", genre: "RPG" }, "ui", today));
    expect(two!.length).toBeLessThanOrEqual(100);
  });
});

describe("bulk edits", () => {
  it("names the one value set", async () => {
    const ids = [(await game("One", { platform: "PC" })).id, (await game("Two", { platform: "PC" })).id];
    expect((await both(bulkUpdateGames(db, ids, { priority: "High" }, "ui", today)))[0]).toBe("Set the priority of 2 games to High");
    expect((await both(bulkUpdateGames(db, ids, { owned: false }, "ui", today)))[0]).toBe("Marked 2 games as not owned");
    expect((await both(bulkUpdateGames(db, ids, { platform: null }, "ui", today)))[0]).toBe("Cleared the platform of 2 games");
    expect((await both(bulkUpdateGames(db, ids, { addTags: ["cozy"] }, "ui", today)))[0]).toBe("Added the tag cozy to 2 games");
    expect((await both(bulkUpdateGames(db, ids, { priority: "Low", platform: "Switch" }, "ui", today)))).toEqual([
      "Changed the priority and platform of 2 games",
      "Undone: Changed the priority and platform of 2 games",
    ]);
  });

  it("uses the title when it was one game, and names what came back", async () => {
    const g = await game("Hades", { priority: "Medium" });
    expect(await both(bulkUpdateGames(db, [g.id], { priority: "High" }, "ui", today))).toEqual(["Set the priority of Hades to High", "Undone. The priority of Hades is Medium again."]);
  });
});

describe("completion and playthrough edits", () => {
  it("names a completion's one field, or says it was edited", async () => {
    const g = await game("Hades");
    const { result } = await markComplete(db, g.id, { completedOn: "2026-05-01", score: 7, today }, "ui");
    const id = result.completion.id;
    expect(await both(updateCompletion(db, id, { score: 9 }, today, "ui"))).toEqual(["Changed the score of Hades from 7/10 to 9/10", "Undone. The score of Hades is 7/10 again."]);
    expect((await both(updateCompletion(db, id, { notes: "loved it" }, today, "ui")))[0]).toBe("Changed the review notes of Hades");
    const many = { score: 8, recommend: "Yes" as const, hundredPercent: true, playedMin: 600 };
    expect((await both(updateCompletion(db, id, many, today, "ui")))[0]).toBe("Edited the completion of Hades");
  });

  it("names a run's field, also when the area history travels with it", async () => {
    const g = await game("Hades");
    const { result } = await startPlaying(db, g.id, { target: "Main", today }, "ui");
    const id = result.playthrough!.id;
    expect(await both(updatePlaythrough(db, id, { onHold: true }, today, "ui"))).toEqual(["Put Hades on hold", "Undone. Hades is off hold again."]);
    expect(await both(updatePlaythrough(db, id, { target: "100%" }, today, "ui"))).toEqual([
      "Changed the target of Hades from Main to 100%",
      "Undone. The target of Hades is Main again.",
    ]);
    expect(await both(updatePlaythrough(db, id, { currentArea: "Elysium" }, today, "ui"))).toEqual(["Changed the area of Hades", "Undone. Hades has no area again."]);
  });
});
