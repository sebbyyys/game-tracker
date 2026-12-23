import { describe, expect, it } from "vitest";
import { genreSentence, genreSpread, type Completion, type Game, type Playthrough } from "../src/index.ts";

let id = 0;
const game = (over: Partial<Game> = {}) => ({ id: ++id, status: "backlog", owned: true, genre: null, genres: null, ...over }) as Game;
const run = (g: Game) => ({ gameId: g.id }) as Playthrough;
const completion = (g: Game) => ({ gameId: g.id }) as Completion;
const spread = (games: Game[], playthroughs: Playthrough[] = [], completions: Completion[] = []) => genreSpread({ games, playthroughs, completions });

describe("genreSpread", () => {
  it("is empty for an empty library", () => {
    expect(spread([])).toEqual({ rows: [], known: 0, unknown: 0 });
  });

  it("counts a game once under each genre, from the store list and your own, ignoring case", () => {
    const a = game({ genre: "action", genres: ["Action", "RPG"] });
    const b = game({ genre: "Cozy", genres: ["RPG"] });
    const c = game({ genre: "RPG" }); // never looked up
    const d = game({ genre: " ", genres: [] });
    expect(spread([a, b, c, d])).toEqual({
      rows: [
        { name: "RPG", owned: 3, started: 0, finished: 0 },
        { name: "Action", owned: 1, started: 0, finished: 0 },
        { name: "Cozy", owned: 1, started: 0, finished: 0 },
      ],
      known: 3,
      unknown: 1,
    });
  });

  it("leaves out labels that are not genres, unless that is all a game has", () => {
    const rows = spread([game({ genres: ["Indie", "Free To Play", "Early Access", "Puzzle"] }), game({ genre: "Indie", genres: ["Early Access"] }), game({ genre: "Indie", genres: ["Puzzle"] })]).rows;
    expect(rows.map((r) => [r.name, r.owned])).toEqual([["Puzzle", 2], ["Early Access", 1], ["Indie", 1]]);
  });

  it("counts started and finished, and leaves the wishlist out", () => {
    const g = (over: Partial<Game> = {}) => game({ genre: "Action", ...over });
    const untouched = g();
    const playing = g({ status: "playing" });
    const shelved = g(); // back in the backlog, with a run behind it
    const finished = g({ status: "completed", owned: false }); // finished without owning it: still in the library
    const replaying = g({ status: "playing" });
    const wished = g({ owned: false });
    const r = spread([untouched, playing, shelved, finished, replaying, wished], [run(playing), run(shelved), run(replaying), run(replaying), run(wished)], [completion(finished), completion(replaying), completion(replaying)]);
    expect(r).toEqual({ rows: [{ name: "Action", owned: 5, started: 4, finished: 2 }], known: 5, unknown: 0 });
  });
});

describe("genreSentence", () => {
  const say = (...rows: [name: string, owned: number, finished: number][]) => genreSentence({ rows: rows.map(([name, owned, finished]) => ({ name, owned, started: finished, finished })) });

  it("names the genre finished most often and the one that waits the most", () => {
    expect(say(["Action", 20, 5], ["Adventure", 14, 6], ["Strategy", 12, 1])).toBe("You finish Adventure games most often: 6 of 14. Strategy games wait the most: 1 of 12 finished.");
  });

  it("reads naturally for names that aren't plain nouns", () => {
    expect(say(["RPG", 8, 4], ["Massively Multiplayer", 6, 0])).toBe("You finish RPG games most often: 4 of 8. Massively Multiplayer games wait the most: 0 of 6 finished.");
    expect(say(["Card & Board Game", 5, 2])).toBe("You finish Card & Board games most often: 2 of 5.");
  });

  it("uses only genres with five or more games", () => {
    expect(say(["Puzzle", 4, 4], ["Action", 10, 2], ["Racing", 3, 0])).toBe("You finish Action games most often: 2 of 10.");
    expect(say(["Puzzle", 4, 4])).toBeNull();
  });

  it("drops the second half when the shares are equal", () => {
    expect(say(["Action", 10, 5], ["RPG", 6, 3])).toBe("You finish Action games most often: 5 of 10.");
  });

  it("gives a tie to the genre with more games", () => {
    expect(say(["Action", 12, 6], ["RPG", 10, 5], ["Puzzle", 9, 0], ["Racing", 5, 0])).toBe("You finish Action games most often: 6 of 12. Puzzle games wait the most: 0 of 9 finished.");
  });

  it("says nothing while nothing is finished", () => {
    expect(say(["Action", 10, 0], ["RPG", 6, 0], ["Puzzle", 2, 2])).toBeNull();
    expect(say()).toBeNull();
  });
});
