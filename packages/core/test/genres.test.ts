import { describe, expect, it } from "vitest";
import { genreSpread, type Completion, type Game, type Playthrough } from "../src/index.ts";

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
