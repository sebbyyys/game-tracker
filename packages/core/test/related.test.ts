import { describe, expect, it } from "vitest";
import { relatedGames, seriesKey, studioName, type RelatedCandidate } from "../src/index.ts";

let nextId = 0;
const game = (title: string, over: Partial<RelatedCandidate> = {}): RelatedCandidate => ({ id: ++nextId, title, status: "backlog", owned: true, releaseYear: null, developers: null, series: null, ...over });
const sameSeries = (a: string, b: string) => relatedGames(game(a), [game(b)]).series.games.length === 1;

describe("series from titles", () => {
  it.each([
    ["Hades", "Hades II"],
    ["Dark Souls III", "Dark Souls: Remastered"],
    ["The Witcher 2: Assassins of Kings", "The Witcher 3: Wild Hunt"],
    ["Portal", "Portal 2"],
    ["Civilization VI", "Civilization V"],
    ["Left 4 Dead", "Left 4 Dead 2"],
    ["Half-Life", "Half-Life 2: Episode One"],
    ["Marvel's Spider-Man Remastered", "Marvel’s Spider-Man: Miles Morales"],
    ["Borderlands 2 Game of the Year Edition", "Borderlands 3"],
    ["DOOM (2016)", "Doom 3"],
    ["Disco Elysium - The Final Cut", "Disco Elysium"],
    ["Mass Effect™ Definitive Edition", "Mass Effect 2"],
  ])("%s and %s are one series", (a, b) => {
    expect(sameSeries(a, b)).toBe(true);
    expect(sameSeries(b, a)).toBe(true);
  });

  it.each([
    ["Inside", "Inside Out"],
    ["Mix", "MIX Up"],
    ["Mix", "Mix 2"], // three letters say too little
    ["Hogwarts Legacy", "Hogwarts"],
    ["Dead Space", "Dead Cells"],
    ["Star Wars Jedi: Fallen Order", "Star Wars: Squadrons"],
    ["Control", "Remote Control"],
    ["2064: Read Only Memories", "2064: Something Else"],
  ])("%s and %s are not", (a, b) => {
    expect(sameSeries(a, b)).toBe(false);
    expect(sameSeries(b, a)).toBe(false);
  });

  it("gives the key it compares, or none when too little is left", () => {
    expect(seriesKey("The Witcher 3: Wild Hunt")).toBe("witcher");
    expect(seriesKey("Final Fantasy XIV")).toBe("final fantasy");
    expect(seriesKey("Left 4 Dead 2")).toBe("left 4 dead");
    expect(seriesKey("Game of the Year Edition")).toBeNull();
    expect(seriesKey("VII")).toBeNull();
    expect(seriesKey("")).toBeNull();
  });
});

describe("relatedGames", () => {
  it("matches a series name ignoring case, whatever the titles say, and names it", () => {
    const me = game("Nightfall", { series: ["Zz Other", "Zz Saga"] });
    const r = relatedGames(me, [me, game("Daybreak", { series: ["zz saga"] }), game("Elsewhere", { series: ["Zz Else"] })]);
    expect(r.series.name).toBe("Zz Saga");
    expect(r.series.games.map((g) => g.title)).toEqual(["Daybreak"]);
  });

  it("has no series name when only the titles match", () => {
    const r = relatedGames(game("Portal"), [game("Portal 2")]);
    expect(r.series).toMatchObject({ name: null });
    expect(r.series.games).toHaveLength(1);
  });

  it("matches developers without company endings, and leaves series games out of that group", () => {
    const me = game("Sekiro", { developers: ["FromSoftware, Inc.", "Zz Helpers Ltd"] });
    const r = relatedGames(me, [game("Elden Ring", { developers: ["FromSoftware"] }), game("Sekiro 2", { developers: ["FROMSOFTWARE INC"] }), game("Other", { developers: ["Nobody"] }), game("No facts")]);
    expect(r.series.games.map((g) => g.title)).toEqual(["Sekiro 2"]);
    expect(r.developer.games.map((g) => g.title)).toEqual(["Elden Ring"]);
    expect(r.developer.name).toBe("FromSoftware");
  });

  it("names every shared developer", () => {
    const me = game("Together", { developers: ["Zz One", "Zz Two GmbH", "Zz Three"] });
    const r = relatedGames(me, [game("A", { developers: ["zz two"] }), game("B", { developers: ["Zz One"] })]);
    expect(r.developer.name).toBe("Zz One and Zz Two");
  });

  it("strips company endings and nothing else", () => {
    expect(studioName("CAPCOM Co., Ltd.")).toBe("CAPCOM");
    expect(studioName("CD PROJEKT S.A.")).toBe("CD PROJEKT");
    expect(studioName("Valve")).toBe("Valve");
    expect(studioName("Co")).toBe("Co");
    expect(studioName("Studio MDHR Entertainment Inc.")).toBe("Studio MDHR Entertainment");
  });

  it("orders backlog you own, wishlist, now playing, completed, then year and title", () => {
    const series = ["Zz Saga"];
    const list = [
      game("Done", { series, status: "completed" }),
      game("Playing", { series, status: "playing" }),
      game("Wanted", { series, owned: false }),
      game("Later", { series, releaseYear: 2020 }),
      game("Undated", { series }),
      game("B early", { series, releaseYear: 2010 }),
      game("A early", { series, releaseYear: 2010 }),
    ];
    expect(relatedGames(game("Me", { series }), list).series.games.map((g) => g.title)).toEqual(["A early", "B early", "Later", "Undated", "Wanted", "Playing", "Done"]);
  });

  it("is empty for a game with no facts and a title of its own", () => {
    const r = relatedGames(game("Zz Alone"), [game("Zz Somewhere", { developers: ["x"], series: ["y"] })]);
    expect(r).toEqual({ series: { name: null, games: [] }, developer: { name: null, games: [] } });
  });
});
