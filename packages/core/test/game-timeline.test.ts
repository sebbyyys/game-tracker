import { describe, expect, it } from "vitest";
import { buildGameTimeline, filterGameTimeline, gameTimelineCounts, type Completion, type GameTimelineDay, type Playthrough, type RunNote } from "../src/index.ts";

type Pt = Playthrough & { sessions: { playedOn: string; minutes: number }[]; journal: RunNote[] };

const game = { status: "backlog" as const, steamPlaytimeMin: null, addedOn: "2026-01-01", releaseDate: null };

const pt = (id: number, over: Partial<Pt> = {}): Pt => ({
  id,
  gameId: 1,
  active: false,
  target: "Main",
  startedOn: null,
  onHold: false,
  clockStartMin: 0,
  playedMin: 0,
  currentArea: null,
  lastPlayedOn: null,
  notes: null,
  hltbMainMin: null,
  hltbExtraMin: null,
  hltb100Min: null,
  name: null,
  result: null,
  endedOn: null,
  review: null,
  sessions: [],
  journal: [],
  ...over,
});

const completion = (id: number, completedOn: string, over: Partial<Completion> = {}): Completion => ({
  id,
  gameId: 1,
  playthroughId: null,
  startedOn: null,
  completedOn,
  playedMin: null,
  score: null,
  hundredPercent: null,
  recommend: null,
  notes: null,
  hltbMainMin: null,
  ...over,
});

const build = (over: Partial<Parameters<typeof buildGameTimeline>[0]> = {}) => buildGameTimeline({ game, playthroughs: [], completions: [], achievements: [], today: "2026-12-12", ...over });

/** "date kind kind" per day, newest first. */
const shape = (days: GameTimelineDay[]) => days.map((d) => `${d.date} ${d.items.map((i) => i.kind).join(" ")}`);

describe("buildGameTimeline", () => {
  it("has only the added day for a brand new game, and nothing without any date", () => {
    expect(shape(build().days)).toEqual(["2026-01-01 added"]);
    expect(build({ game: { ...game, addedOn: null } })).toEqual({ days: [], undated: { achievements: 0, endings: 0 } });
  });

  it("shows a completed game with no tracked run as added, started and completed, newest first", () => {
    const t = build({ completions: [completion(5, "2026-04-02", { startedOn: "2026-03-01", score: 8 })] });
    expect(shape(t.days)).toEqual(["2026-04-02 completed", "2026-03-01 started", "2026-01-01 added"]);
    expect(t.days[0]!.items[0]).toEqual({ kind: "completed", run: null, score: 8, mastered: false });
  });

  it("leaves a release date in the future out", () => {
    expect(shape(build({ game: { ...game, releaseDate: "2027-02-01" } }).days)).toEqual(["2026-01-01 added"]);
    expect(shape(build({ game: { ...game, releaseDate: "2026-05-01" } }).days)).toEqual(["2026-05-01 released", "2026-01-01 added"]);
  });

  it("sums a day's minutes, groups its achievements, and orders the day", () => {
    const t = build({
      game: { ...game, status: "playing", addedOn: "2026-02-02" },
      playthroughs: [
        pt(1, {
          active: true,
          startedOn: "2026-02-02",
          sessions: [{ playedOn: "2026-02-02", minutes: 30 }, { playedOn: "2026-02-02", minutes: 45 }],
          journal: [
            { id: 1, playthroughId: 1, notedOn: "2026-02-02", kind: "note", text: "first" },
            { id: 2, playthroughId: 1, notedOn: "2026-02-02", kind: "area", text: "Harbour" },
          ],
        }),
      ],
      achievements: [
        { name: "A", status: "Unlocked", unlockedOn: "2026-02-02" },
        { name: "B", status: "Unlocked", unlockedOn: "2026-02-02" },
        { name: "Undated", status: "Unlocked", unlockedOn: null },
        { name: "Locked", status: "Locked", unlockedOn: null },
      ],
    });
    expect(shape(t.days)).toEqual(["2026-02-02 achievement area note played started added"]);
    expect(t.days[0]!.items[0]).toEqual({ kind: "achievement", names: ["A", "B"] });
    expect(t.days[0]!.items[3]).toEqual({ kind: "played", minutes: 75 });
    expect(t.undated).toEqual({ achievements: 1, endings: 0 });
  });

  it("names the run only when there are two or more", () => {
    const t = build({
      playthroughs: [pt(1, { startedOn: "2026-02-01", result: "dropped", endedOn: "2026-02-10" }), pt(2, { startedOn: "2026-03-01", name: "Again" })],
      completions: [completion(9, "2026-03-20", { playthroughId: 2, score: 9, hundredPercent: true })],
    });
    expect(shape(t.days)).toEqual(["2026-03-20 completed", "2026-03-01 started", "2026-02-10 dropped", "2026-02-01 started", "2026-01-01 added"]);
    expect(t.days[0]!.items[0]).toEqual({ kind: "completed", run: "Again", score: 9, mastered: true });
    expect(t.days[2]!.items[0]).toEqual({ kind: "dropped", run: "Run 1" });
  });

  it("lists a recorded shelve that is also the run's end once, on the run's own date", () => {
    const t = build({
      playthroughs: [pt(1, { startedOn: "2026-02-01", result: "shelved", endedOn: "2026-02-10" })],
      // Backdated: recorded on the day it was entered.
      events: [{ playthroughId: 1, kind: "shelve", date: "2026-02-12", label: "Shelved" }],
    });
    expect(shape(t.days)).toEqual(["2026-02-10 shelved", "2026-02-01 started", "2026-01-01 added"]);
  });

  it("keeps earlier shelves and resumes of a run that was carried on", () => {
    const t = build({
      game: { ...game, status: "playing" },
      playthroughs: [pt(1, { active: true, startedOn: "2026-02-01" })],
      events: [
        { playthroughId: 1, kind: "shelve", date: "2026-02-10", label: "Shelved" },
        { playthroughId: 1, kind: "resume", date: "2026-04-01", label: "Resumed" },
        { playthroughId: 99, kind: "shelve", date: "2026-05-01", label: "Shelved" },
      ],
    });
    expect(shape(t.days)).toEqual(["2026-04-01 resumed", "2026-02-10 shelved", "2026-02-01 started", "2026-01-01 added"]);
  });

  it("uses the recorded day for a move back to the backlog, which keeps no end date", () => {
    const playthroughs = [pt(1, { startedOn: "2026-02-01", lastPlayedOn: "2026-02-03" })];
    const t = build({ playthroughs, events: [{ playthroughId: 1, kind: "shelve", date: "2026-02-20", label: "Back to backlog" }] });
    expect(shape(t.days)).toEqual(["2026-02-20 shelved", "2026-02-01 started", "2026-01-01 added"]);
    expect(t.days[0]!.items[0]).toEqual({ kind: "shelved", run: null, label: "Back to backlog" });
    // Without a record the last played day is all there is.
    expect(shape(build({ playthroughs }).days)[0]).toBe("2026-02-03 stopped");
  });

  it("counts an ended run with no date instead of inventing one", () => {
    const t = build({ playthroughs: [pt(1, { result: "dropped" })] });
    expect(shape(t.days)).toEqual(["2026-01-01 added"]);
    expect(t.undated).toEqual({ achievements: 0, endings: 1 });
  });

  it("lists every completion once, also the earlier one of a run that was carried on", () => {
    const completions = [completion(1, "2026-03-01", { playthroughId: 1, startedOn: "2026-02-01", score: 7 }), completion(2, "2026-06-01", { playthroughId: 1, startedOn: "2026-02-01", score: 9 })];
    const t = build({ playthroughs: [pt(1, { startedOn: "2026-02-01" })], completions });
    expect(shape(t.days)).toEqual(["2026-06-01 completed", "2026-03-01 completed", "2026-02-01 started", "2026-01-01 added"]);
    // Carried on and still playing: the finish stays.
    const again = build({ game: { ...game, status: "playing" }, playthroughs: [pt(1, { active: true, startedOn: "2026-02-01" })], completions: completions.slice(0, 1) });
    expect(shape(again.days)).toEqual(["2026-03-01 completed", "2026-02-01 started", "2026-01-01 added"]);
  });

  it("says the lowest shop price first, then only when it changes, ignoring key shops", () => {
    const at = (day: string) => `${day}T12:00:00.000Z`;
    const t = build({
      game: { ...game, addedOn: null },
      prices: [
        { store: "Steam", kind: "retail", points: [{ at: at("2026-05-01"), priceMinor: 3999 }, { at: at("2026-05-02"), priceMinor: 3999 }, { at: at("2026-07-01"), priceMinor: 1999 }, { at: at("2026-07-08"), priceMinor: 3999 }] },
        { store: "GOG", kind: "retail", points: [{ at: at("2026-06-01"), priceMinor: 4499 }, { at: at("2026-08-01"), priceMinor: 2999 }] },
        { store: "Keys", kind: "keyshop", points: [{ at: at("2026-05-01"), priceMinor: 100 }] },
      ],
    });
    expect(t.days.map((d) => [d.date, d.items[0]])).toEqual([
      ["2026-08-01", { kind: "price", priceMinor: 2999, fromMinor: 3999, store: "GOG" }],
      ["2026-07-08", { kind: "price", priceMinor: 3999, fromMinor: 1999, store: "Steam" }],
      ["2026-07-01", { kind: "price", priceMinor: 1999, fromMinor: 3999, store: "Steam" }],
      ["2026-05-01", { kind: "price", priceMinor: 3999, fromMinor: null, store: "Steam" }],
    ]);
  });

  it("counts and filters, with every achievement counted", () => {
    const t = build({
      completions: [completion(1, "2026-03-01")],
      achievements: [
        { name: "A", status: "Unlocked", unlockedOn: "2026-03-01" },
        { name: "B", status: "Unlocked", unlockedOn: "2026-03-01" },
      ],
    });
    expect(gameTimelineCounts(t.days)).toEqual({ all: 4, play: 1, achievements: 2, notes: 0, prices: 0 });
    expect(shape(filterGameTimeline(t.days, "achievements"))).toEqual(["2026-03-01 achievement"]);
    expect(shape(filterGameTimeline(t.days, "all"))).toHaveLength(2);
  });
});
