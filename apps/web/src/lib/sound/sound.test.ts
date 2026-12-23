/** The pure parts of the app's sounds: which one wins, goals, what is stored, the watcher's rule and the score's data. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOOKS } from "../looks.ts";
import { goalReached, momentsOf, pickMoment, watchRun } from "./cues.ts";
import { DEFAULT_SOUND, MOMENTS, parseSoundPrefs, readSoundPrefs, setSoundPrefs, SOUND_KEY, type Moment } from "./prefs.ts";
import { ECHO, SCORE, soundLength, TRIM } from "./score.ts";

const ALL = DEFAULT_SOUND.moments;
const without = (...off: Moment[]) => ({ ...ALL, ...Object.fromEntries(off.map((m) => [m, false])) }) as Record<Moment, boolean>;

describe("which sound an action gets", () => {
  it("is the most important ticked one: goal, finish, rare, achievement, start, log", () => {
    const every = new Set(MOMENTS);
    const order: Moment[] = ["goal", "finish", "rare", "ach", "start", "log"];
    order.forEach((m, i) => expect(pickMoment(every, without(...order.slice(0, i)))).toBe(m));
    expect(pickMoment(every, without(...order))).toBeNull();
  });

  it("falls to the next that applies when the top one is unticked", () => {
    expect(pickMoment(new Set(["goal", "finish"]), without("goal"))).toBe("finish");
    expect(pickMoment(new Set(["rare", "ach"]), without("rare"))).toBe("ach");
    expect(pickMoment(new Set(["start", "log"]), ALL)).toBe("start");
    expect(pickMoment(new Set(["start", "log"]), without("start"))).toBe("log");
    expect(pickMoment(new Set(["finish"]), without("finish"))).toBeNull();
  });

  it("counts an unlock under 5% as rare too, as the app's Rare mark does", () => {
    expect([...momentsOf({ unlocked: [4.9] })]).toEqual(["ach", "rare"]);
    expect([...momentsOf({ unlocked: [5, null, 62] })]).toEqual(["ach"]);
    expect([...momentsOf({ unlocked: [] })]).toEqual([]);
    expect([...momentsOf({ moments: ["finish"] })]).toEqual(["finish"]);
  });

  it("reads a sync's numbers, older ones without a rare count included", () => {
    expect([...momentsOf({ synced: { unlocked: 3, unlockedRare: 1 } })]).toEqual(["ach", "rare"]);
    expect([...momentsOf({ synced: { unlocked: 3 } })]).toEqual(["ach"]);
    expect([...momentsOf({ synced: { unlocked: 0, unlockedRare: 0 } })]).toEqual([]);
  });
});

describe("reaching a goal", () => {
  const week = (done: number, goal = 10, from = "2026-12-21") => ({ kind: "weekHours" as const, label: "Hours this week", done, goal, pct: done / goal, from });
  const stats = (done: number, goal = 10, extraGoals = [week(0)], statsYear = 2026) => ({ statsYear, goal: { done, goal, pct: done / goal, expectedByToday: 0, behind: 0 }, extraGoals });

  it("is the yearly one going from not reached to reached", () => {
    expect(goalReached(stats(9), stats(10))).toBe(true);
    expect(goalReached(stats(8), stats(12))).toBe(true);
    expect(goalReached(stats(8), stats(9))).toBe(false);
  });

  it("is also a week or month one", () => {
    expect(goalReached(stats(1, 10, [week(9.5)]), stats(1, 10, [week(10.5)]))).toBe(true);
    expect(goalReached({ ...stats(1), extraGoals: undefined }, stats(1))).toBe(false);
  });

  it("is not one already reached", () => {
    expect(goalReached(stats(10), stats(11))).toBe(false);
    expect(goalReached(stats(1, 10, [week(10)]), stats(1, 10, [week(12)]))).toBe(false);
  });

  it("is not a goal that was changed, added, switched off or moved to another period", () => {
    expect(goalReached(stats(9, 10), stats(9, 9))).toBe(false);
    expect(goalReached(stats(1, 10, [week(9, 10)]), stats(1, 10, [week(9, 8)]))).toBe(false);
    expect(goalReached(stats(1, 10, []), stats(1, 10, [week(12)]))).toBe(false);
    expect(goalReached(stats(1, 10, [week(9)]), stats(1, 10, []))).toBe(false);
    expect(goalReached(stats(1, 10, [week(9, 10, "2026-12-14")]), stats(1, 10, [week(11)]))).toBe(false);
    expect(goalReached(stats(9, 10, [], 2025), stats(10, 10, [], 2026))).toBe(false);
    expect(goalReached(stats(0, 0), stats(0, 0))).toBe(false);
  });
});

describe("the automatic sync watcher", () => {
  const run = (at: string, unlocked = 2, firstRead = false) => ({ at, unlocked, firstRead });
  const T1 = "2026-12-23T08:00:00.000Z";
  const T2 = "2026-12-23T14:00:00.000Z";

  it("only remembers the first one this device sees, and whatever is there on page load", () => {
    expect(watchRun(null, run(T1), false)).toEqual({ seen: T1, play: false });
    expect(watchRun(T1, run(T2), true)).toEqual({ seen: T2, play: false });
    expect(watchRun(null, null, true)).toEqual({ seen: "", play: false });
  });

  it("plays for a newer run that unlocked something, once", () => {
    expect(watchRun(T1, run(T2), false)).toEqual({ seen: T2, play: true });
    expect(watchRun("", run(T1), false)).toEqual({ seen: T1, play: true });
    expect(watchRun(T2, run(T2), false)).toEqual({ seen: T2, play: false });
    expect(watchRun(T1, run(T2, 0), false)).toEqual({ seen: T2, play: false });
  });

  it("stays quiet for the user's own sync, a first read of history, an older run and a server just restarted", () => {
    expect(watchRun(T2, run(T2), false).play).toBe(false); // "Sync all" remembered its own time first
    expect(watchRun(T1, run(T2, 40, true), false)).toEqual({ seen: T2, play: false });
    expect(watchRun(T2, run(T1), false)).toEqual({ seen: T2, play: false });
    expect(watchRun(T2, null, false)).toEqual({ seen: T2, play: false });
  });
});

describe("what is stored", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is off, at 60, with all six ticked until chosen otherwise", () => {
    expect(parseSoundPrefs(null)).toEqual(DEFAULT_SOUND);
    expect(DEFAULT_SOUND).toMatchObject({ on: false, volume: 60 });
    expect(MOMENTS.every((m) => DEFAULT_SOUND.moments[m])).toBe(true);
  });

  it("survives anything stored", () => {
    for (const raw of ["{oops", "7", "null", '"yes"', "[]", '{"on":"yes","volume":"loud","moments":null}']) expect(parseSoundPrefs(raw)).toEqual(DEFAULT_SOUND);
    expect(parseSoundPrefs('{"on":true,"volume":250,"moments":{"log":false}}')).toEqual({ on: true, volume: 100, moments: { ...ALL, log: false } });
    expect(parseSoundPrefs('{"volume":-3}').volume).toBe(0);
  });

  it("works where storage is blocked, for this visit", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(readSoundPrefs()).toEqual(DEFAULT_SOUND);
    setSoundPrefs({ on: true });
    expect(readSoundPrefs()).toMatchObject({ on: true, volume: 60 });
  });

  it("is kept in this browser and read back", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    setSoundPrefs({ on: true, volume: 30 });
    expect(JSON.parse(store.get(SOUND_KEY)!)).toMatchObject({ on: true, volume: 30 });
    expect(readSoundPrefs()).toBe(readSoundPrefs()); // the same object until it changes, as React needs
    store.set(SOUND_KEY, '{"on":false}');
    expect(readSoundPrefs().on).toBe(false);
  });
});

describe("the score", () => {
  it("has all six moments and a level for each, in every look", () => {
    for (const { id } of LOOKS) {
      for (const m of MOMENTS) {
        const notes = SCORE[id][m];
        expect(notes.length, `${id} ${m}`).toBeGreaterThan(0);
        expect(TRIM[id][m], `${id} ${m}`).toBeGreaterThan(0);
        for (const [at, midi, length, strength] of notes) {
          expect(at).toBeGreaterThanOrEqual(0);
          expect(midi).toBeGreaterThan(0);
          expect(length).toBeGreaterThan(0);
          expect(strength).toBeGreaterThan(0);
        }
        expect(soundLength(id, m)).toBeLessThan(3);
      }
    }
  });

  it("echoes in Midnight only", () => {
    expect(Object.keys(ECHO)).toEqual(["midnight"]);
    expect(soundLength("midnight", "ach")).toBeGreaterThan(1.5);
    expect(soundLength("midnight", "log")).toBeLessThan(0.3);
  });
});
