import { describe, expect, it } from "vitest";
import { didYouMean, startsFirst } from "./search.ts";

const titles = ["Shadow of the Tomb Raider", "Hades II", "Hades", "Hollow Knight: Silksong", "Baldur's Gate 3", "Celeste", "Pokémon Violet", "Portal 2"];
const mean = (q: string) => didYouMean(q, titles, (t) => t);

describe("startsFirst", () => {
  it("puts names that start with the text before those that only contain it", () => {
    expect(startsFirst(["The Portal", "Portal 2", "Celeste", "A portal story", "Portal"], (t) => t, "portal")).toEqual(["Portal 2", "Portal", "The Portal", "A portal story"]);
  });
});

describe("didYouMean", () => {
  it("forgives swapped, missing and wrong letters", () => {
    expect(mean("hadse")).toEqual(["Hades", "Hades II"]);
    expect(mean("celste")[0]).toBe("Celeste");
    expect(mean("portel")[0]).toBe("Portal 2");
  });

  it("matches one word of a longer name, and ignores punctuation and accents", () => {
    expect(mean("silksnog")).toEqual(["Hollow Knight: Silksong"]);
    expect(mean("holow knight")).toEqual(["Hollow Knight: Silksong"]);
    expect(mean("baldurs gate")).toEqual(["Baldur's Gate 3"]);
    expect(mean("pokemon violet")).toEqual(["Pokémon Violet"]);
  });

  it("offers at most three, closest first", () => {
    const list = ["Zelda IV", "Zelda III", "Zelda II", "Zelda", "Zelta"];
    expect(didYouMean("zelad", list, (t) => t)).toEqual(["Zelda", "Zelda II", "Zelda IV"]);
  });

  it("says nothing for text that is too short or nothing alike", () => {
    expect(mean("hds")).toEqual([]);
    expect(mean("zzzzzz")).toEqual([]);
    expect(mean("   ")).toEqual([]);
  });
});
