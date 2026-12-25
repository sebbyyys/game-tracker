import { describe, expect, it } from "vitest";
import { arrange, countOn, statusKey, type StatusFilter } from "./listViews.ts";

const entry = (title: string, o: { score?: number | null; releaseYear?: number | null; status?: "backlog" | "playing" | "completed"; owned?: boolean } = {}) => ({
  game: { title, score: null, releaseYear: null, status: "backlog" as const, owned: true, ...o },
});
const list = [entry("Cedar", { score: 7, releaseYear: 2001, status: "completed" }), entry("amber", { releaseYear: 2010, owned: false }), entry("Basil", { score: 9, status: "playing" }), entry("Dune", { score: 7, releaseYear: 1999 })];
const titles = (filter: StatusFilter, sort?: { id: string; desc: boolean }) => arrange(list, filter, sort).map((e) => e.game.title);

describe("lists", () => {
  it("counts how many of the chosen games a list has", () => {
    expect(countOn([1, 2, 3], [3, 4, 1])).toBe(2);
    expect(countOn([], [1])).toBe(0);
    expect(countOn([1], [])).toBe(0);
  });

  it("keeps your order and each game's place in it", () => {
    expect(titles("all")).toEqual(["Cedar", "amber", "Basil", "Dune"]);
    expect(arrange(list, "playing").map((e) => e.n)).toEqual([3]);
    expect(arrange(list, "all", { id: "title", desc: false }).map((e) => e.n)).toEqual([2, 3, 1, 4]);
  });

  it("filters by status, with the wishlist apart from the backlog", () => {
    expect(titles("wishlist")).toEqual(["amber"]);
    expect(titles("backlog")).toEqual(["Dune"]);
    expect(titles("completed")).toEqual(["Cedar"]);
    expect(statusKey({ status: "completed", owned: false })).toBe("completed");
  });

  it("sorts by title, score and year, with no value last and ties in your order", () => {
    expect(titles("all", { id: "title", desc: false })).toEqual(["amber", "Basil", "Cedar", "Dune"]);
    expect(titles("all", { id: "title", desc: true })).toEqual(["Dune", "Cedar", "Basil", "amber"]);
    expect(titles("all", { id: "score", desc: true })).toEqual(["Basil", "Cedar", "Dune", "amber"]);
    expect(titles("all", { id: "score", desc: false })).toEqual(["Cedar", "Dune", "Basil", "amber"]);
    expect(titles("all", { id: "year", desc: true })).toEqual(["amber", "Cedar", "Dune", "Basil"]);
    expect(titles("all", { id: "year", desc: false })).toEqual(["Dune", "Cedar", "amber", "Basil"]);
  });
});
