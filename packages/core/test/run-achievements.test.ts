import { describe, expect, it } from "vitest";
import { achievementsByRun, type AchievementRun, type RunUnlock } from "../src/index.ts";

const TODAY = "2026-12-20";
const run = (key: string, startedOn: string | null, endedOn: string | null, status: AchievementRun["status"] = "completed"): AchievementRun => ({ key, startedOn, endedOn, status });
const got = (id: number, unlockedOn: string | null, rarityPct: number | null = null): RunUnlock => ({ id, status: "Unlocked", unlockedOn, rarityPct });
const locked = (id: number): RunUnlock => ({ id, status: "Locked", unlockedOn: null, rarityPct: 1 });

const split = (runs: AchievementRun[], list: RunUnlock[], today = TODAY) => {
  const r = achievementsByRun(runs, list, today);
  return { ids: runs.map((x) => r.byRun.get(x.key)!.list.map((a) => a.id)), outside: r.outside, undated: r.undated, r };
};
const marks = (r: ReturnType<typeof split>["r"], key: string) => r.byRun.get(key)!.milestones.map((m) => `${m.kind}:${m.achievement.id}:${m.date}`);

describe("achievementsByRun", () => {
  it("gives each unlock to one run by date, both ends included, oldest first", () => {
    const { ids, outside } = split(
      [run("a", "2026-01-10", "2026-01-20"), run("b", "2026-03-01", "2026-03-05")],
      [got(1, "2026-01-20"), got(2, "2026-01-10"), got(3, "2026-03-01"), got(4, "2026-03-05"), got(5, "2026-02-01"), got(6, "2026-01-09"), got(7, "2026-03-06"), locked(8)],
    );
    expect(ids).toEqual([[2, 1], [3, 4]]);
    expect(outside).toBe(3);
  });

  it("gives a shared day to the earlier run", () => {
    expect(split([run("a", "2026-01-01", "2026-01-10"), run("b", "2026-01-10", "2026-01-20")], [got(1, "2026-01-10"), got(2, "2026-01-11")]).ids).toEqual([[1], [2]]);
  });

  it("runs an open run up to today", () => {
    const { ids, outside } = split([run("a", "2026-12-01", null, "playing")], [got(1, TODAY), got(2, "2026-12-21")]);
    expect(ids).toEqual([[1]]);
    expect(outside).toBe(1);
  });

  it("with no start date, counts everything up to the end for the first run and from the last run's end for a later one", () => {
    const { ids, outside } = split(
      [run("a", null, "2026-01-20"), run("b", null, "2026-03-05")],
      [got(1, "2019-05-05"), got(2, "2026-01-20"), got(3, "2026-01-21"), got(4, "2026-03-05"), got(5, "2026-03-06")],
    );
    expect(ids).toEqual([[1, 2], [3, 4]]);
    expect(outside).toBe(1);
  });

  it("ends a closed run with no end date the day before the next one starts", () => {
    const { ids, outside } = split(
      [run("a", "2026-01-01", null, "stopped"), run("b", "2026-02-01", "2026-02-10")],
      [got(1, "2026-01-31"), got(2, "2026-02-01")],
    );
    expect(ids).toEqual([[1], [2]]);
    expect(outside).toBe(0);
  });

  it("gives a run nothing when its days can't be told", () => {
    const { ids, outside, r } = split([run("a", "2026-01-01", null, "dropped")], [got(1, "2026-01-01")]);
    expect(ids).toEqual([[]]);
    expect(outside).toBe(1);
    expect(r.byRun.get("a")!.known).toBe(false);
    // Neither does the run after it, when that one has no start date either.
    expect(split([run("a", "2026-01-01", null, "stopped"), run("b", null, "2026-05-01")], [got(1, "2026-04-01")]).ids).toEqual([[], []]);
  });

  it("counts unlocks with no date on their own, and leaves milestones out since they can't be told", () => {
    const { outside, undated, r } = split([run("a", "2026-01-01", "2026-02-01")], [got(1, "2026-01-02"), got(2, null), got(3, "2025-12-31"), locked(4)]);
    expect({ outside, undated }).toEqual({ outside: 1, undated: 1 });
    expect(r.byRun.get("a")).toMatchObject({ count: 1, milestones: [], known: true });
    // Only undated ones: the count of a run is unknown, not zero.
    expect(split([run("a", "2026-01-01", "2026-02-01")], [got(1, null)]).r.byRun.get("a")!.known).toBe(false);
    expect(split([run("a", "2026-01-01", "2026-02-01")], []).r.byRun.get("a")!.known).toBe(false);
    expect(split([run("a", "2026-01-01", "2026-02-01")], [locked(1)]).r.byRun.get("a")).toMatchObject({ count: 0, known: true });
  });

  it("picks the rarest, ties to the earliest, and none without rarity", () => {
    const runs = [run("a", "2026-01-01", "2026-02-01")];
    expect(split(runs, [got(1, "2026-01-02", 20), got(2, "2026-01-05", 4.2), got(3, "2026-01-03", 4.2), got(4, "2026-01-01")]).r.byRun.get("a")!.rarest!.id).toBe(3);
    expect(split(runs, [got(1, "2026-01-02")]).r.byRun.get("a")!.rarest).toBeNull();
  });

  it("counts milestones over the whole game and shows each in its run", () => {
    const runs = [run("a", "2026-01-01", "2026-01-31"), run("b", "2026-02-01", "2026-02-28")];
    const { r } = split(runs, [got(1, "2026-01-02"), got(2, "2026-01-03"), got(3, "2026-02-04"), got(4, "2026-02-05"), got(5, "2026-02-06")]);
    expect(marks(r, "a")).toEqual(["first:1:2026-01-02"]);
    expect(marks(r, "b")).toEqual(["half:3:2026-02-04", "every:5:2026-02-06"]);
  });

  it("has no 'every' while something is locked, and no 'half' under four achievements", () => {
    const runs = [run("a", "2026-01-01", "2026-01-31")];
    expect(marks(split(runs, [got(1, "2026-01-02"), got(2, "2026-01-03"), locked(3), locked(4)]).r, "a")).toEqual(["first:1:2026-01-02", "half:2:2026-01-03"]);
    expect(marks(split(runs, [got(1, "2026-01-02"), got(2, "2026-01-03"), got(3, "2026-01-04")]).r, "a")).toEqual(["first:1:2026-01-02", "every:3:2026-01-04"]);
  });

  it("does not show a milestone reached outside every run", () => {
    const { r } = split([run("a", "2026-03-01", "2026-03-31")], [got(1, "2026-01-02"), got(2, "2026-03-03")]);
    expect(marks(r, "a")).toEqual(["every:2:2026-03-03"]);
  });
});
