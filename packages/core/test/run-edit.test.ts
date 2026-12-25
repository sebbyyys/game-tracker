import { describe, expect, it } from "vitest";
import { completedBefore, mergeTarget, planMerge, planSplit, splitRange, buildRuns, type Completion, type EditSession, type Playthrough, type RunEditData, type SplitChoice } from "../src/index.ts";

const pt = (over: Partial<Playthrough> & Pick<Playthrough, "id">): Playthrough => ({
  gameId: 1, active: false, target: "Main", startedOn: "2025-01-01", onHold: false, clockStartMin: 0, playedMin: 0, currentArea: null, lastPlayedOn: null, notes: null,
  hltbMainMin: null, hltbExtraMin: null, hltb100Min: null, name: null, result: null, endedOn: null, review: null, ...over,
});
const comp = (over: Partial<Completion> & Pick<Completion, "id">): Completion => ({
  gameId: 1, playthroughId: null, startedOn: null, completedOn: "2025-02-01", playedMin: null, score: null, hundredPercent: false, recommend: null, notes: null, hltbMainMin: null, ...over,
});
let nextSession = 1;
const session = (playthroughId: number, playedOn: string, minutes: number, source: EditSession["source"] = "manual", note: string | null = null): EditSession => ({ id: nextSession++, playthroughId, playedOn, minutes, source, note });
const data = (over: Partial<RunEditData> = {}): RunEditData => ({
  game: { steamPlaytimeMin: null, status: "playing" },
  playthroughs: [],
  completions: [],
  sessions: [],
  notes: [],
  today: "2026-01-15",
  ...over,
});
const at = (date: string, ended: SplitChoice["earlier"]["ended"] = "stopped", more: Partial<SplitChoice> = {}): SplitChoice => ({ date, earlier: { ended }, ...more });

/** A run being played: 100m with no session behind it, then 60m in January and 120m in March. */
const playing = () => {
  const run = pt({ id: 4, active: true, playedMin: 280, lastPlayedOn: "2025-03-05", currentArea: "Bog", review: "Good", notes: "n", name: "Blind", hltbMainMin: 600 });
  return data({
    playthroughs: [run],
    sessions: [session(4, "2025-01-02", 60), session(4, "2025-03-01", 100), session(4, "2025-03-05", 20)],
    notes: [{ id: 1, playthroughId: 4, notedOn: "2025-01-02" }, { id: 2, playthroughId: 4, notedOn: "2025-03-01" }],
  });
};

function ok<T extends { ok: boolean }>(plan: T): Extract<T, { ok: true }> {
  expect(plan).toMatchObject({ ok: true });
  return plan as Extract<T, { ok: true }>;
}
const reason = (plan: { ok: boolean; reason?: string }) => (plan.ok ? null : plan.reason);

describe("split a run at a day", () => {
  it("keeps the earlier part in the row and gives the new one what the run is now", () => {
    const d = playing();
    const p = ok(planSplit(d, 4, at("2025-03-01", "shelved", { name: " Second " })));
    expect(p.earlier).toMatchObject({ active: false, playedMin: 160, clockStartMin: 0, startedOn: "2025-01-01", endedOn: "2025-01-02", lastPlayedOn: "2025-01-02", result: "shelved", name: "Blind", currentArea: null, review: null, notes: null, hltbMainMin: null });
    expect(p.later).toMatchObject({ active: true, playedMin: 280, clockStartMin: 160, startedOn: "2025-03-01", lastPlayedOn: "2025-03-05", endedOn: null, result: null, name: "Second", currentArea: "Bog", review: "Good", notes: "n", hltbMainMin: 600 });
    expect(p.sessionIds).toEqual(d.sessions.slice(1).map((s) => s.id));
    expect(p.noteIds).toEqual([2]);
    expect(p.untrackedMin).toBe(100);
    expect([p.totalBefore, p.totalAfter]).toEqual([280, 280]);
    expect(p.preview.map((x) => [x.run.label, x.run.status, x.run.runMin, x.sessions, x.notes])).toEqual([["Blind", "shelved", 160, 1, 1], ["Second", "playing", 120, 2, 1]]);
  });

  it("keeps the total when Steam lifts the run, with the extra time on the first part", () => {
    const d = playing();
    d.game.steamPlaytimeMin = 400;
    const p = ok(planSplit(d, 4, at("2025-03-01")));
    expect(p.earlier).toMatchObject({ clockStartMin: 0, playedMin: 280 });
    expect(p.later).toMatchObject({ clockStartMin: 280, playedMin: 400 });
    expect([p.totalBefore, p.totalAfter]).toEqual([400, 400]);
    expect(p.untrackedMin).toBe(220);
  });

  it("counts both parts from 0 for a later run Steam can't lift", () => {
    const d = data({
      game: { steamPlaytimeMin: 5000, status: "playing" },
      playthroughs: [pt({ id: 1, playedMin: 600 }), pt({ id: 2, active: true, startedOn: "2025-06-01", playedMin: 90 })],
      sessions: [session(2, "2025-06-01", 30), session(2, "2025-07-01", 60)],
    });
    const p = ok(planSplit(d, 2, at("2025-07-01")));
    expect(p.earlier).toMatchObject({ clockStartMin: 0, playedMin: 30 });
    expect(p.later).toMatchObject({ clockStartMin: 0, playedMin: 60 });
    expect(p.totalAfter).toBe(p.totalBefore);
  });

  it("moves completions from the day on: filled-in hours follow, typed ones stay", () => {
    const run = pt({ id: 4, playedMin: 180, endedOn: null });
    const sessions = [session(4, "2025-01-02", 60), session(4, "2025-03-01", 120)];
    const base = data({ game: { steamPlaytimeMin: null, status: "completed" }, playthroughs: [run], sessions });
    const filled = ok(planSplit({ ...base, completions: [comp({ id: 9, playthroughId: 4, playedMin: 180, startedOn: "2025-01-01", completedOn: "2025-03-01", score: 8 })] }, 4, at("2025-03-01")));
    expect(filled.moved).toEqual([{ id: 9, playedMin: 120, startedOn: "2025-03-01", notes: null, storyOn: null, storyMin: null }]);
    expect(filled.preview.map((x) => [x.run.status, x.run.runMin])).toEqual([["stopped", 60], ["completed", 120]]);
    expect(filled.totalAfter).toBe(180);

    const typed = ok(planSplit({ ...base, completions: [comp({ id: 9, playthroughId: 4, playedMin: 999, startedOn: "2024-12-30", completedOn: "2025-03-01" })] }, 4, at("2025-03-01")));
    expect(typed.moved).toEqual([{ id: 9, playedMin: 999, startedOn: "2024-12-30", notes: null, storyOn: null, storyMin: null }]);
    expect([typed.totalBefore, typed.totalAfter]).toEqual([999, 1059]);
  });

  it("asks nothing when a completion stays with the first part", () => {
    const d = data({
      playthroughs: [pt({ id: 4, active: true, playedMin: 180 })],
      completions: [comp({ id: 9, playthroughId: 4, playedMin: 60, completedOn: "2025-01-02" })],
      sessions: [session(4, "2025-01-02", 60), session(4, "2025-03-01", 120)],
    });
    expect(completedBefore(d.completions, 4, "2025-03-01")).toBe(true);
    const p = ok(planSplit(d, 4, at("2025-03-01", "dropped")));
    expect(p.earlier.result).toBeNull();
    expect(p.newCompletion).toBeNull();
    expect(p.kept).toEqual([]);
    expect(p.preview.map((x) => [x.run.status, x.run.runMin])).toEqual([["completed", 60], ["playing", 120]]);
  });

  it("makes a completion with the first part's time and no score when it ended completed", () => {
    const p = ok(planSplit(playing(), 4, at("2025-03-01", "completed")));
    expect(p.newCompletion).toMatchObject({ completedOn: "2025-01-02", startedOn: "2025-01-01", playedMin: 160, score: null });
    expect(p.preview[0].run).toMatchObject({ status: "completed", runMin: 160, endedOn: "2025-01-02" });
    expect(p.totalAfter).toBe(280);
    const given = ok(planSplit(playing(), 4, { date: "2025-03-01", earlier: { ended: "completed", completedOn: "2025-02-20" } }));
    expect(given.newCompletion!.completedOn).toBe("2025-02-20");
  });

  it("refuses in plain words", () => {
    const d = playing();
    expect(reason(planSplit(d, 4, at("")))).toBe("Pick the day the second run starts.");
    expect(reason(planSplit(d, 4, at("2027-01-01")))).toBe("The second run can't start in the future.");
    expect(reason(planSplit(d, 4, at("2025-04-01")))).toBe("There is no session on or after that day for the second run.");
    const noTime = data({ playthroughs: [pt({ id: 4, active: true, playedMin: 60 })], sessions: [session(4, "2025-01-02", 60)] });
    expect(reason(planSplit(noTime, 4, at("2025-01-02")))).toBe("There is no time before that day, so there is nothing to split off.");
    expect(reason(planSplit(d, 4, { date: "2025-03-01", earlier: { ended: "completed", completedOn: "2025-03-02" } }))).toBe("The first run has to be completed by the day the second one starts.");
    expect(reason(planSplit(d, 4, { date: "2025-03-01", earlier: { ended: "completed", completedOn: "2024-03-02" } }))).toBe("The completion date can't be before the start date.");
    expect(splitRange(d.sessions, d.today)).toEqual({ min: "2025-01-02", max: "2025-03-05" });
    expect(splitRange([], d.today)).toBeNull();
  });
});

describe("merge a run with the one before it", () => {
  const two = () => {
    const first = pt({ id: 1, playedMin: 100, startedOn: "2025-01-01", lastPlayedOn: "2025-01-05", endedOn: "2025-02-01", result: "shelved", review: "Slow start", notes: "a", name: "Blind" });
    const second = pt({ id: 2, active: true, onHold: true, target: "100%", startedOn: "2025-03-01", lastPlayedOn: "2025-03-02", clockStartMin: 100, playedMin: 160, currentArea: "Peak", review: "Better", notes: "b", name: "Again" });
    return data({
      playthroughs: [first, second],
      sessions: [session(1, "2025-01-05", 100), session(2, "2025-03-01", 40), session(2, "2025-03-02", 20)],
      notes: [{ id: 1, playthroughId: 1, notedOn: "2025-01-05" }, { id: 2, playthroughId: 2, notedOn: "2025-03-01" }],
    });
  };

  it("keeps the older row and takes where the run stands from the later one", () => {
    const d = two();
    const p = ok(planMerge(d, 2));
    expect([p.keepId, p.dropId]).toEqual([1, 2]);
    expect(p.values).toMatchObject({ active: true, onHold: true, target: "100%", result: null, endedOn: null, currentArea: "Peak", startedOn: "2025-01-01", lastPlayedOn: "2025-03-02", clockStartMin: 0, playedMin: 160, name: "Blind", review: "Slow start\n\nBetter", notes: "a\n\nb" });
    expect(p.sessionIds).toHaveLength(2);
    expect(p.noteIds).toEqual([2]);
    expect(p.preview).toMatchObject({ sessions: 3, notes: 2 });
    expect(p.preview.run).toMatchObject({ label: "Blind", status: "playing", runMin: 160 });
    expect([p.totalBefore, p.totalAfter]).toEqual([160, 160]);
  });

  it("never invents Steam time: the clock's start moves instead", () => {
    const d = two();
    d.game.steamPlaytimeMin = 500;
    d.playthroughs = [d.playthroughs[0]!, { ...d.playthroughs[1]!, clockStartMin: 400, playedMin: 460 }];
    // Before: the shelved first run shows its logged 100, the open replay Steam's 500 - 400.
    expect(buildRuns(d.game, d.playthroughs, []).map((r) => r.runMin)).toEqual([100, 100]);
    const p = ok(planMerge(d, 2));
    expect(p.values).toMatchObject({ clockStartMin: 300, playedMin: 500 });
    expect([p.totalBefore, p.totalAfter]).toEqual([200, 200]);
  });

  it("adds up rows of one source on the same day, and leaves typed ones alone", () => {
    const d = data({
      playthroughs: [pt({ id: 1, playedMin: 40, result: "shelved", startedOn: "2025-01-01" }), pt({ id: 2, active: true, startedOn: "2025-01-05", playedMin: 90 })],
      sessions: [session(1, "2025-01-05", 30, "steam", "From Steam"), session(1, "2025-01-05", 10, "manual"), session(2, "2025-01-05", 50, "steam", "From Steam"), session(2, "2025-01-05", 40, "manual")],
    });
    const p = ok(planMerge(d, 2));
    expect(p.combined).toEqual([{ keepId: d.sessions[0]!.id, dropId: d.sessions[2]!.id, minutes: 80, note: "From Steam" }]);
    expect(p.sessionIds).toEqual([d.sessions[3]!.id]);
    expect(p.preview.sessions).toBe(3);
  });

  it("relinks the later run's completion: filled-in hours become the merged time, typed ones stay", () => {
    const d = two();
    d.game.status = "completed";
    d.playthroughs = [d.playthroughs[0]!, { ...d.playthroughs[1]!, active: false }];
    const done = comp({ id: 7, playthroughId: 2, startedOn: "2025-03-01", completedOn: "2025-03-02", playedMin: 60, notes: "Finished it" });
    const filled = ok(planMerge({ ...d, completions: [done] }, 2));
    expect(filled.completions).toEqual([{ id: 7, startedOn: "2025-01-01", playedMin: 160, notes: "Slow start\n\nFinished it", storyOn: null, storyMin: null }]);
    expect(filled.preview.run).toMatchObject({ status: "completed", runMin: 160, startedOn: "2025-01-01" });
    expect(filled.totalAfter).toBe(filled.totalBefore);
    const typed = ok(planMerge({ ...d, completions: [{ ...done, playedMin: 999, startedOn: "2025-02-27" }] }, 2));
    expect(typed.completions[0]).toMatchObject({ playedMin: 999, startedOn: "2025-02-27" });
    expect([typed.totalBefore, typed.totalAfter]).toEqual([1099, 999]);
  });

  it("refuses when the earlier run is finished, not tracked or not there", () => {
    const d = two();
    const finished = { ...d, completions: [comp({ id: 7, playthroughId: 1, completedOn: "2025-02-01" })] };
    expect(reason(planMerge(finished, 2))).toBe("Blind is finished, so it stays its own run.");
    expect(reason(planMerge(d, 1))).toBe("There is no run before this one.");
    const untracked = [comp({ id: 8, completedOn: "2025-02-01" })];
    expect(reason(mergeTarget(buildRuns(d.game, [d.playthroughs[1]!], untracked), untracked, 2))).toBe("Run 1 is finished, so it stays its own run.");
  });
});
