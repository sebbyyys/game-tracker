import { describe, expect, it } from "vitest";
import { buildGameTimeline, buildRuns, completedRow, DEFAULT_SETTINGS, planMerge, planSplit, storyMinAt, type Completion, type EditSession, type Game, type Playthrough, type RunEditData } from "../src/index.ts";

const pt = (over: Partial<Playthrough> & Pick<Playthrough, "id">): Playthrough => ({
  gameId: 1, active: false, target: "Main", startedOn: "2025-01-01", onHold: false, clockStartMin: 0, playedMin: 0, currentArea: null, lastPlayedOn: null, notes: null,
  hltbMainMin: null, hltbExtraMin: null, hltb100Min: null, name: null, result: null, endedOn: null, review: null, ...over,
});
const comp = (over: Partial<Completion> & Pick<Completion, "id">): Completion => ({
  gameId: 1, playthroughId: null, startedOn: null, completedOn: "2025-04-01", playedMin: null, score: null, hundredPercent: false, recommend: null, notes: null, hltbMainMin: null, ...over,
});
let nextSession = 1;
const session = (playthroughId: number, playedOn: string, minutes: number): EditSession => ({ id: nextSession++, playthroughId, playedOn, minutes, source: "manual", note: null });
const game = { steamPlaytimeMin: null, status: "playing" as const };
const data = (over: Partial<RunEditData>): RunEditData => ({ game, playthroughs: [], completions: [], sessions: [], notes: [], today: "2026-01-15", ...over });
function ok<T extends { ok: boolean }>(plan: T): Extract<T, { ok: true }> {
  expect(plan).toMatchObject({ ok: true });
  return plan as Extract<T, { ok: true }>;
}

describe("story hours on a day", () => {
  const sessions = [{ playedOn: "2025-01-02", minutes: 60 }, { playedOn: "2025-02-01", minutes: 100 }, { playedOn: "2025-03-01", minutes: 20 }];
  it("is the run's time less what was played after that day", () => {
    expect(storyMinAt("2025-03-01", 300, sessions)).toBe(300);
    expect(storyMinAt("2025-02-01", 300, sessions)).toBe(280);
    expect(storyMinAt("2025-01-01", 300, sessions)).toBe(120);
    expect(storyMinAt("2025-01-01", 90, sessions)).toBe(0);
  });
  it("is unknown without a time, or without sessions before the last day played", () => {
    expect(storyMinAt("2025-02-01", null, sessions)).toBeNull();
    expect(storyMinAt("2025-02-01", 300, [], "2025-03-01")).toBeNull();
    expect(storyMinAt("2025-03-01", 300, [], "2025-03-01")).toBe(300);
    expect(storyMinAt("2025-02-01", 300, [])).toBe(300);
  });
});

describe("the story on runs, the Completed table and the timeline", () => {
  const run = pt({ id: 1, playedMin: 3660, storyOn: "2025-02-01", storyMin: 1900 });
  const done = comp({ id: 2, playthroughId: 1, playedMin: 3660, storyOn: "2025-02-01", storyMin: 1920 });

  it("reads the completion's when the run is finished, else the run's", () => {
    expect(buildRuns(game, [run], [done])[0]).toMatchObject({ storyOn: "2025-02-01", storyMin: 1920 });
    expect(buildRuns(game, [{ ...run, active: true }], [done])[0]).toMatchObject({ storyMin: 1900 });
    expect(buildRuns(game, [], [{ ...done, playthroughId: null }])[0]).toMatchObject({ storyMin: 1920 });
    expect(buildRuns(game, [pt({ id: 1 })], [])[0]).toMatchObject({ storyOn: null, storyMin: null });
  });

  it("holds the story time against the main length, else the total", () => {
    const g = { id: 1, title: "Lantern Vale", platform: null, hltbMainMin: 1920 } as Game;
    expect(completedRow(done, g, DEFAULT_SETTINGS, "2026-01-01")).toMatchObject({ storyMin: 1920, playedMin: 3660, paceVsHltb: 1 });
    expect(completedRow({ ...done, storyMin: null }, g, DEFAULT_SETTINGS, "2026-01-01").paceVsHltb).toBeCloseTo(3660 / 1920);
  });

  it("tells it once, listed under the completion on the same day", () => {
    const input = { game: { ...game, addedOn: null, releaseDate: null }, completions: [done], achievements: [], today: "2026-01-01" };
    const days = buildGameTimeline({ ...input, playthroughs: [{ ...run, sessions: [], journal: [] }] }).days;
    expect(days.find((d) => d.date === "2025-02-01")!.items).toEqual([{ kind: "story", run: null, minutes: 1920 }]);
    const same = buildGameTimeline({ ...input, completions: [{ ...done, completedOn: "2025-02-01" }], playthroughs: [{ ...run, sessions: [], journal: [] }] }).days;
    expect(same.find((d) => d.date === "2025-02-01")!.items.map((i) => i.kind)).toEqual(["completed", "story"]);
  });
});

describe("splitting and merging keep the story", () => {
  const sessions = [session(4, "2025-01-02", 60), session(4, "2025-03-01", 100), session(4, "2025-03-05", 20)];
  const playing = (story: Partial<Playthrough>) => data({ playthroughs: [pt({ id: 4, active: true, playedMin: 180, ...story })], sessions });
  const parts = (p: { earlier: Partial<Playthrough>; later: Partial<Playthrough> }) => [p.earlier, p.later].map((x) => [x.storyOn, x.storyMin]);

  it("leaves a day before the split with the first run", () => {
    expect(parts(ok(planSplit(playing({ storyOn: "2025-01-02", storyMin: 50 }), 4, { date: "2025-03-01", earlier: { ended: "stopped" } })))).toEqual([["2025-01-02", 50], [null, null]]);
  });

  it("moves a day from the split on to the second run, without the first run's time", () => {
    const at = { date: "2025-03-01", earlier: { ended: "stopped" as const } };
    expect(parts(ok(planSplit(playing({ storyOn: "2025-03-01", storyMin: 160 }), 4, at)))).toEqual([[null, null], ["2025-03-01", 100]]);
    expect(parts(ok(planSplit(playing({ storyOn: "2025-03-01", storyMin: 10 }), 4, at)))).toEqual([[null, null], ["2025-03-01", 0]]);
  });

  it("keeps hours without a day with the completion, else with the second run", () => {
    const at = { date: "2025-03-01", earlier: { ended: "stopped" as const } };
    expect(parts(ok(planSplit(playing({ storyMin: 90 }), 4, at)))).toEqual([[null, null], [null, 30]]);
    const done = ok(planSplit(playing({ storyMin: 40 }), 4, { date: "2025-03-01", earlier: { ended: "completed" } }));
    expect(parts(done)).toEqual([[null, 40], [null, null]]);
    expect(done.newCompletion).toMatchObject({ storyOn: null, storyMin: 40 });
  });

  it("changes the completions the same way", () => {
    const d = data({
      playthroughs: [pt({ id: 4, playedMin: 180 })],
      sessions,
      completions: [comp({ id: 9, playthroughId: 4, playedMin: 180, completedOn: "2025-03-05", storyOn: "2025-03-01", storyMin: 160 })],
    });
    const p = ok(planSplit(d, 4, { date: "2025-03-01", earlier: { ended: "stopped" } }));
    expect(p.moved[0]).toMatchObject({ playedMin: 120, storyOn: "2025-03-01", storyMin: 100 });
  });

  const two = (a: Partial<Playthrough>, b: Partial<Playthrough>, completions: Completion[] = []) =>
    ok(planMerge(data({ playthroughs: [pt({ id: 1, playedMin: 100, ...a }), pt({ id: 2, active: !completions.length, startedOn: "2025-02-01", playedMin: 50, ...b })], completions }), 2));

  it("lets the earlier run's story win, else adds the earlier time to the later one's", () => {
    expect(two({ storyOn: "2025-01-05", storyMin: 80 }, { storyOn: "2025-02-02", storyMin: 30 }).values).toMatchObject({ storyOn: "2025-01-05", storyMin: 80 });
    expect(two({}, { storyOn: "2025-02-02", storyMin: 30 }).values).toMatchObject({ storyOn: "2025-02-02", storyMin: 130 });
    expect(two({}, {}).values).toMatchObject({ storyOn: null, storyMin: null });
    const merged = two({}, {}, [comp({ id: 9, playthroughId: 2, playedMin: 50, storyOn: "2025-02-02", storyMin: 30 })]);
    expect(merged.completions[0]).toMatchObject({ playedMin: 150, storyOn: "2025-02-02", storyMin: 130 });
  });
});
