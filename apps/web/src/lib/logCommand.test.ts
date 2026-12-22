import { describe, expect, test } from "vitest";
import { logOffers, parseLog, titleMatches } from "./logCommand.ts";

const g = (title: string, synced = false) => ({ title, synced });
const SILK = g("Hollow Knight: Silksong");
const BG3 = g("Baldur's Gate 3");
const FO4 = g("Fallout 4");
const HADES = g("Hades II", true);
const PLAYING = [SILK, BG3, FO4, HADES];
const TITLES = [...PLAYING.map((p) => p.title), "Cyberpunk 2077", "FIFA 23", "Portal 2", "Persona 5 Royal", "7 Days to Die", "Final Fantasy VII"];
const offers = (q: string) => logOffers(q, PLAYING, TITLES);
const names = (q: string) => offers(q)?.targets.map((t) => t.title) ?? null;

describe("parseLog", () => {
  test.each([
    ["45m", 45, ""],
    ["log 45m", 45, ""],
    ["silksong 45m", 45, "silksong"],
    ["45 min silksong", 45, "silksong"],
    ["bg3 1h 20", 80, "bg3"],
    ["bg3 1h 20m", 80, "bg3"],
    ["bg3 1h20", 80, "bg3"],
    ["bg3 1 h 20 m", 80, "bg3"],
    ["hollow knight 2 hours", 120, "hollow knight"],
    ["1.5h", 90, ""],
    ["1:20 silksong", 80, "silksong"],
    ["+30m", 30, ""],
    ["bg3 2h", 120, "bg3"],
  ])("%s", (q, minutes, rest) => expect(parseLog(q)).toEqual({ minutes, rest, bare: false }));

  test("a plain number needs a name beside it", () => {
    expect(parseLog("silksong 45")).toEqual({ minutes: 45, rest: "silksong", bare: true });
    expect(parseLog("45 silksong")).toEqual({ minutes: 45, rest: "silksong", bare: true });
    for (const q of ["2077", "45", "portal 2", "cyberpunk 2077", "half life"]) expect(parseLog(q)).toBeNull();
  });

  test("nothing, zero and more than a day are not times", () => {
    for (const q of ["", "log", "log silksong", "silksong 0m", "25h", "silksong 2000m", "1:75"]) expect(parseLog(q)).toBeNull();
  });
});

test("titleMatches reads initials, word starts and Roman numerals", () => {
  expect(titleMatches("Baldur's Gate 3", "bg3")).toBe(true);
  expect(titleMatches("Baldur's Gate III", "bg3")).toBe(true);
  expect(titleMatches("Baldur's Gate 3", "baldurs")).toBe(true);
  expect(titleMatches("Hollow Knight: Silksong", "hk")).toBe(true);
  expect(titleMatches("Elden Ring", "eldenring")).toBe(true);
  expect(titleMatches("X-COM 2", "xcom")).toBe(true);
  expect(titleMatches("Hollow Knight", "celeste")).toBe(false);
  expect(titleMatches("Hollow Knight", " ")).toBe(false);
});

describe("logOffers", () => {
  test("a name picks the game; a time alone offers everything on the go", () => {
    expect(offers("silksong 45m")).toEqual({ minutes: 45, bare: false, targets: [SILK], first: true });
    expect(names("bg3 1h 20")).toEqual(["Baldur's Gate 3"]);
    expect(names("45m")).toEqual(["Hollow Knight: Silksong", "Baldur's Gate 3", "Fallout 4", "Hades II"]);
    expect(names("silksong 45")).toEqual(["Hollow Knight: Silksong"]);
    expect(offers("silksong 45")?.bare).toBe(true); // the palette still offers to add it as a game
    expect(names("bg3 45")).toEqual(["Baldur's Gate 3"]);
  });

  test("Steam-synced games come last", () => {
    expect(logOffers("45m", [HADES, SILK], TITLES)?.targets).toEqual([SILK, HADES]);
  });

  test("a number in a title never turns into a time entry ahead of the game", () => {
    for (const q of ["2077", "cyberpunk 2077", "fifa 23", "portal 2", "persona 5", "7 days to die", "final fantasy 7", "fallout 76", "fallout 4", "baldurs gate 3"]) expect(offers(q), q).toBeNull();
  });

  test("a title hit puts a time with a unit below the games", () => {
    expect(logOffers("45m", PLAYING, [...TITLES, "45m"])?.first).toBe(false);
  });

  test("nothing on the go, or no such game, offers nothing", () => {
    expect(logOffers("45m", [], TITLES)).toBeNull();
    expect(offers("celeste 45m")).toBeNull();
  });
});
