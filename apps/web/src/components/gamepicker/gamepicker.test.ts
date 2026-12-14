import { describe, expect, it } from "vitest";
import { loadPicks, toMeta } from "../lookup/picks.ts";
import { matchPlatform, platformKey } from "./platform.ts";
import { prefillFrom } from "./prefill.ts";
import type { Candidate } from "./types.ts";

const mine = ["Linux", "Windows", "Xbox Series X", "PS2", "Xbox 360", "Emulator", "Mobile"];
const cand = (o: Partial<Candidate> = {}): Candidate => ({
  igdbId: 2001,
  title: "Hollow Knight",
  year: 2017,
  platforms: ["PC (Microsoft Windows)", "Nintendo Switch"],
  genres: ["Platform", "Adventure"],
  isDlc: false,
  summary: "A bug story.",
  rating: 90,
  coverImageId: "co1rgi",
  steamAppId: 367520,
  times: { mainMin: 300, extraMin: 570, fullMin: 1860 },
  alreadyInTracker: null,
  ...o,
});

describe("platform matching", () => {
  it("normalises IGDB names", () => {
    expect(platformKey("PC (Microsoft Windows)")).toBe("windows");
    expect(platformKey("Xbox Series X|S")).toBe("xbox series");
    expect(platformKey("PlayStation 2")).toBe("ps2");
    expect(platformKey("Android")).toBe("mobile");
  });
  it("maps to the user's own platforms, in their order, or leaves it empty", () => {
    expect(matchPlatform(["PC (Microsoft Windows)", "Linux"], mine)).toBe("Linux");
    expect(matchPlatform(["PC (Microsoft Windows)"], mine)).toBe("Windows");
    expect(matchPlatform(["Xbox Series X|S"], mine)).toBe("Xbox Series X");
    expect(matchPlatform(["Nintendo Switch", "PlayStation 5"], mine)).toBe("");
    expect(matchPlatform([], mine)).toBe("");
  });
});

describe("prefillFrom", () => {
  it("fills the add-game form from a candidate", () => {
    expect(prefillFrom(cand(), mine)).toEqual({ title: "Hollow Knight", year: "2017", platform: "Windows", genre: "Platform", type: "Game", igdbId: 2001, steamAppId: 367520, mainMin: 300, extraMin: 570, fullMin: 1860 });
  });
  it("handles DLC, missing year and missing lengths", () => {
    const p = prefillFrom(cand({ isDlc: true, year: null, times: null, genres: [], igdbId: null }), mine);
    expect(p).toMatchObject({ type: "DLC", year: "", genre: "", mainMin: null, extraMin: null, fullMin: null, igdbId: null });
  });
});

describe("lookup picks", () => {
  it("keeps only the display fields and reads storage defensively", () => {
    expect(Object.keys(toMeta(cand())).sort()).toEqual(["coverImageId", "genres", "igdbId", "platforms", "rating", "steamAppId", "summary", "title", "year"]);
    expect(loadPicks({ getItem: () => "not json" })).toEqual({});
    expect(loadPicks({ getItem: () => "[1]" })).toEqual({});
    expect(loadPicks({ getItem: () => JSON.stringify({ "3": { title: "X" } }) })["3"]).toEqual({ title: "X" });
  });
});
