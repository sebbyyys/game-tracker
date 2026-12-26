import { describe, expect, it } from "vitest";
import { hintText, isClosed, parseClosed, sinceText, type PlayHint } from "./play-hints.ts";

const hint = { title: "Quiet Orchard", minutes: 180, source: "Steam", days: [{ date: "2026-12-10", minutes: 180 }] } as PlayHint;

describe("play hints", () => {
  it("says since when in words a person would use", () => {
    expect(sinceText("2026-12-12", "2026-12-12")).toBe("today");
    expect(sinceText("2026-12-11", "2026-12-12")).toBe("since yesterday");
    expect(sinceText("2026-12-10", "2026-12-12")).toBe("since Thursday");
    expect(sinceText("2026-12-05", "2026-12-12")).toBe("since 5 Dec");
  });

  it("names the game, the time and where it was seen, and asks or says it isn't tracked", () => {
    expect(hintText(hint, "2026-12-12")).toBe("You played 3h 00m of Quiet Orchard on Steam since Thursday. Add it to Now playing?");
    expect(hintText(hint, "2026-12-12", false)).toBe("You played 3h 00m on Steam since Thursday. Add it to Now playing?");
    expect(hintText({ ...hint, suggestion: undefined, appId: 30, minutes: 80 }, "2026-12-12")).toBe("You played 1h 20m of Quiet Orchard on Steam. It isn't in your tracker yet.");
  });

  it("stays closed until 30 more minutes were played", () => {
    const closed = { s1: 60 };
    expect(isClosed(closed, { key: "s1", minutes: 60 })).toBe(true);
    expect(isClosed(closed, { key: "s1", minutes: 89 })).toBe(true);
    expect(isClosed(closed, { key: "s1", minutes: 90 })).toBe(false);
    expect(isClosed(closed, { key: "s2", minutes: 5 })).toBe(false);
  });

  it("treats a damaged note of closed hints as empty", () => {
    for (const raw of ["", "{", "null", "[1]", "3"]) expect(parseClosed(raw)).toEqual({});
    expect(parseClosed('{"s1":60,"s2":"x"}')).toEqual({ s1: 60 });
  });
});
