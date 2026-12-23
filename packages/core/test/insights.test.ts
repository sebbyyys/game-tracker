import { describe, expect, it } from "vitest";
import { backlogAge, lookBack, monthsBefore, monthsBetween, type AgedGame, type Completion, type Playthrough } from "../src/index.ts";

const game = (id: number, over: Partial<AgedGame> = {}) => ({ id, title: `Game ${id}`, status: "backlog", owned: true, addedOn: null, ...over }) as AgedGame;
const done = (gameId: number, completedOn: string, over: Partial<Completion> = {}) => ({ id: gameId, gameId, completedOn, startedOn: null, score: null, ...over }) as Completion;
const run = (gameId: number, startedOn: string | null) => ({ id: gameId, gameId, startedOn }) as Playthrough;
const s = (gameId: number, playedOn: string, minutes = 60) => ({ gameId, playedOn, minutes });
const games = (...ids: number[]) => ids.map((id) => game(id));

describe("monthsBefore and monthsBetween", () => {
  it("clamps to the end of a shorter month", () => {
    expect(monthsBefore("2026-05-31", 3)).toBe("2026-02-28");
    expect(monthsBefore("2028-05-31", 3)).toBe("2028-02-29");
    expect(monthsBefore("2028-02-29", 12)).toBe("2027-02-28");
    expect(monthsBefore("2027-01-15", 1)).toBe("2026-12-15");
  });
  it("counts whole months", () => {
    expect(monthsBetween("2026-02-28", "2026-05-31")).toBe(3);
    expect(monthsBetween("2026-03-16", "2026-06-15")).toBe(2);
    expect(monthsBetween("2026-03-15", "2026-06-15")).toBe(3);
    expect(monthsBetween("2027-01-01", "2026-06-15")).toBe(0);
  });
});

describe("lookBack", () => {
  const today = "2026-12-23";
  const look = (d: { games?: AgedGame[]; playthroughs?: Playthrough[]; completions?: Completion[] }, sessions: ReturnType<typeof s>[] = [], day = today) =>
    lookBack({ games: d.games ?? games(1, 2, 3, 4, 5, 6), playthroughs: d.playthroughs ?? [], completions: d.completions ?? [] }, sessions, day);

  it("is empty with nothing near a mark", () => {
    expect(look({})).toEqual([]);
    expect(look({ completions: [done(1, "2026-12-20"), done(2, "2026-10-01")] })).toEqual([]);
  });
  it("counts 3 days either side, and says when the day is exact", () => {
    expect(look({ completions: [done(1, "2026-06-23", { score: 9 })] })).toEqual([
      { gameId: 1, title: "Game 1", kind: "finished", date: "2026-06-23", monthsAgo: 6, exact: true, score: 9 },
    ]);
    expect(look({ completions: [done(1, "2026-06-20")] })[0]).toMatchObject({ monthsAgo: 6, exact: false });
    expect(look({ completions: [done(1, "2026-06-26")] })[0]).toMatchObject({ monthsAgo: 6, exact: false });
    expect(look({ completions: [done(1, "2026-06-19")] })).toEqual([]);
    expect(look({ completions: [done(1, "2026-06-27")] })).toEqual([]);
  });
  it("prefers a finish over a start over play time", () => {
    const d = { completions: [done(1, "2026-11-25")], playthroughs: [run(2, "2026-11-23")] };
    const sessions = [s(3, "2026-11-23", 500)];
    expect(look(d, sessions)).toMatchObject([{ gameId: 1, kind: "finished" }]);
    expect(look({ playthroughs: d.playthroughs }, sessions)).toMatchObject([{ gameId: 2, kind: "started", score: null }]);
    expect(look({}, sessions)).toMatchObject([{ gameId: 3, kind: "played" }]);
  });
  it("picks the game with the most minutes in the window, on its day nearest the mark", () => {
    const rows = look({}, [s(1, "2026-11-23", 100), s(2, "2026-11-20", 60), s(2, "2026-11-24", 60)]);
    expect(rows).toEqual([{ gameId: 2, title: "Game 2", kind: "played", date: "2026-11-24", monthsAgo: 1, exact: false, score: null }]);
  });
  it("lists three at most, years before months and the longest ago first", () => {
    const completions = [done(1, "2026-11-23"), done(2, "2026-09-23"), done(3, "2026-06-23"), done(4, "2025-12-23"), done(5, "2023-12-23")];
    expect(look({ completions }).map((r) => [r.monthsAgo, r.gameId])).toEqual([[36, 5], [12, 4], [6, 3]]);
  });
  it("gives one row per mark and shows a game once, under its oldest mark", () => {
    const both = [done(1, "2025-12-22"), done(2, "2025-12-24")];
    expect(look({ completions: both }).map((r) => [r.monthsAgo, r.gameId])).toEqual([[12, 2]]);
    const again = [run(1, "2026-06-23"), run(1, "2026-11-23")];
    expect(look({ completions: [done(1, "2025-12-22")], playthroughs: again }).map((r) => [r.monthsAgo, r.gameId])).toEqual([[12, 1]]);
  });
  it("skips deleted games, missing dates and empty sessions", () => {
    expect(look({ games: games(2), completions: [done(1, "2026-11-23")], playthroughs: [run(2, null)] }, [s(1, "2026-11-23"), s(2, "2026-11-23", 0)])).toEqual([]);
  });
  it("clamps month ends", () => {
    expect(look({ completions: [done(1, "2026-02-28")] }, [], "2026-05-31")).toMatchObject([{ monthsAgo: 3, exact: true }]);
  });
});

describe("backlogAge", () => {
  const today = "2026-12-23";
  const age = (list: AgedGame[], completions: Completion[] = []) => backlogAge({ games: list, completions }, today);

  it("leaves the wishlist out", () => {
    expect(age([game(1, { addedOn: "2020-01-01", owned: false }), game(2, { addedOn: "2026-06-01" })])).toMatchObject({ total: 1, known: 1, oldest: [{ gameId: 2 }] });
  });

  it("is all zero for an empty backlog", () => {
    expect(age([game(1, { status: "completed", addedOn: "2020-01-01" })])).toMatchObject({ total: 0, known: 0, unknownImport: 0, unknownNoDate: 0, median: null, oldest: [] });
  });
  it("counts the wait from the later of the added day and the last finish", () => {
    const a = age([game(1, { addedOn: "2024-01-01" }), game(2, { addedOn: "2024-01-01" }), game(3)], [done(1, "2025-06-01"), done(1, "2026-01-01"), done(3, "2026-12-01")]);
    expect(a.oldest.map((w) => [w.gameId, w.since])).toEqual([[2, "2024-01-01"], [1, "2026-01-01"], [3, "2026-12-01"]]);
    expect(a.oldest[0]).toMatchObject({ months: 35, days: 1087 });
    expect(a.median).toBeNull();
  });
  it("gives the median and buckets once four games are known", () => {
    const added = ["2026-12-01", "2026-09-23", "2026-06-23", "2025-12-23", "2024-12-23", "2021-12-23", "2019-01-01"];
    const a = age(added.map((addedOn, i) => game(i + 1, { addedOn })));
    expect(a.buckets.map((b) => b.count)).toEqual([1, 1, 1, 1, 1, 2]);
    expect(a.buckets.map((b) => b.label)).toEqual(["Under 3 months", "3\u20136 months", "6\u201312 months", "1\u20132 years", "2\u20135 years", "Over 5 years"]);
    expect(a.median).toEqual({ days: 365, months: 12 });
    expect(a.oldest.map((w) => w.gameId)).toEqual([7, 6, 5, 4, 3]);
    // An even number takes the middle of the two.
    expect(age([1, 2, 3, 4].map((id) => game(id, { addedOn: `2026-12-${String(23 - id * 2).padStart(2, "0")}` }))).median).toEqual({ days: 5, months: 0 });
  });
  const imported = (n: number, from = 1, day = "2026-03-01", createdOn = day) => Array.from({ length: n }, (_, i) => game(from + i, { addedOn: day, createdOn }));
  const own = (n: number, from: number) => Array.from({ length: n }, (_, i) => game(from + i, { addedOn: "2025-01-01", createdOn: "2026-03-01" }));

  it("leaves out an import day: 20 or more, a quarter of the dated games, made that day", () => {
    expect(age(imported(20))).toMatchObject({ total: 20, known: 0, unknownImport: 20, unknownNoDate: 0 });
    expect(age([...imported(20), ...own(60, 100)])).toMatchObject({ known: 60, unknownImport: 20 });
  });
  it("keeps the day when there are too few, too small a share, or the games were made on another day", () => {
    expect(age(imported(19))).toMatchObject({ known: 19, unknownImport: 0 });
    expect(age([...imported(20), ...own(61, 100)])).toMatchObject({ known: 81, unknownImport: 0 });
    expect(age(imported(30, 1, "2026-03-01", "2026-03-02"))).toMatchObject({ known: 30, unknownImport: 0 });
  });
  it("counts games with no date apart, and keeps a finish after the import day", () => {
    const list = [...imported(22), game(90), game(91)];
    const a = age(list, [done(1, "2026-05-01"), done(2, "2025-05-01"), done(90, "2026-05-02")]);
    expect(a).toMatchObject({ total: 24, known: 2, unknownImport: 21, unknownNoDate: 1 });
    expect(a.oldest.map((w) => [w.gameId, w.since])).toEqual([[1, "2026-05-01"], [90, "2026-05-02"]]);
  });
});
