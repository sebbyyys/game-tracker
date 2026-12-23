import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, lengthText, runLengthText, showsProgress } from "../src/index.ts";

const game = { hltbMainMin: 865, hltbExtraMin: 1320, hltb100Min: 2400, ongoing: false };

describe("progress towards game length", () => {
  it("is off unless switched on, and while settings are still loading", () => {
    expect(showsProgress(undefined)).toBe(false);
    expect(showsProgress(null)).toBe(false);
    expect(showsProgress(DEFAULT_SETTINGS)).toBe(false);
    expect(showsProgress({ playing: { showProgress: true } })).toBe(true);
  });

  it("writes a game's length as plain text: main story, else with extras, else 100%", () => {
    expect(lengthText({ main: 865 })).toBe("About 14h 25m to beat");
    expect(lengthText({ main: null, extra: 1320, full: 2400 })).toBe("About 22h 00m with extras");
    expect(lengthText({ main: null, full: 2400 })).toBe("About 40h 00m for 100%");
    expect(lengthText({ main: null, extra: null, full: null })).toBeNull();
  });

  it("takes the run's own times first and says nothing about ongoing games", () => {
    expect(runLengthText({}, game)).toBe("About 14h 25m to beat");
    expect(runLengthText({ hltbMainMin: 600 }, game)).toBe("About 10h 00m to beat");
    expect(runLengthText({ hltbMainMin: 600 }, { ...game, ongoing: true })).toBeNull();
  });
});
