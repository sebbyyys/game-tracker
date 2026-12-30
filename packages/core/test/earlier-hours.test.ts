/** Steam time from before a run: what a first run starts with on its clock, and what a run shows that no day explains. */
import { describe, expect, it } from "vitest";
import { earlierMin, firstRunClockMin, PLAYED_BEFORE_MIN } from "../src/index.ts";

const pt = (over: Partial<Parameters<typeof earlierMin>[0]> = {}) => ({ id: 1, gameId: 7, active: true, clockStartMin: 0, playedMin: 1005, ...over });
const game = (steamPlaytimeMin: number | null = 2132) => ({ steamPlaytimeMin });
const done = (playedMin: number | null, over: object = {}) => ({ id: 1, gameId: 7, playthroughId: 1, completedOn: "2026-12-09", playedMin, ...over });

describe("a first run's clock when none is given", () => {
  it.each([
    [true, 1127, 1127],
    [true, PLAYED_BEFORE_MIN, 30],
    [true, PLAYED_BEFORE_MIN - 1, 0],
    [true, null, 0],
    [false, 1127, 0],
  ])("played before %s with %s minutes on Steam: %i", (playedBefore, earlier, clock) => {
    expect(firstRunClockMin(playedBefore, earlier)).toBe(clock);
  });
});

describe("Steam time a run shows that no day explains", () => {
  const of = (p = pt(), g = game(), comps: ReturnType<typeof done>[] = [], others: { id: number; gameId: number }[] = []) => earlierMin(p, g, [p, ...others], comps);

  it("is Steam's total less what the run has logged", () => {
    expect(of()).toBe(1127);
    expect(of(pt({ clockStartMin: 600, playedMin: 1605 }), game(2732))).toBe(1127);
  });

  it("is nothing under half an hour, or when Steam doesn't lift the run", () => {
    expect(of(pt(), game(1005 + PLAYED_BEFORE_MIN - 1))).toBeNull();
    expect(of(pt(), game(1005 + PLAYED_BEFORE_MIN))).toBe(30);
    expect(of(pt(), game(900))).toBeNull();
    expect(of(pt(), game(null))).toBeNull();
    // A later run that started with 0 on the clock only counts its own time.
    expect(of(pt({ id: 2 }), game(), [], [{ id: 1, gameId: 7 }])).toBeNull();
  });

  it("counts a finished run whose hours the app filled in, not one with hours you typed", () => {
    const finished = pt({ active: false });
    expect(of(finished, game(), [done(2132)])).toBe(1127);
    expect(of(finished, game(), [done(null)])).toBe(1127);
    expect(of(finished, game(), [done(1005)])).toBeNull();
    expect(of(finished, game(), [done(1200)])).toBeNull();
    // Its latest completion is the one that shows.
    expect(of(finished, game(), [done(2132), done(1200, { id: 2, completedOn: "2026-12-10" })])).toBeNull();
  });

  it("is nothing on a run that was closed without a result: it shows its logged time", () => {
    expect(of(pt({ active: false }))).toBeNull();
  });
});
