import { describe, expect, it } from "vitest";
import { autoSentence, firstAuto, held, nextChange, parseAuto, pickByHand, scheduled, slotAt, type AutoLook } from "./autoLook.ts";

const at = (h: number, m = 0, day = 10) => new Date(2026, 5, day, h, m);
/** Classic by day, Lamplight in the evening. */
const cfg = (day = "08:00", evening = "18:00"): AutoLook => ({
  on: true,
  day: { at: day, style: "classic", theme: "light" },
  evening: { at: evening, style: "lamplight", theme: "dark" },
});

describe("which time of day it is", () => {
  it("switches on the minute", () => {
    expect([at(7, 59), at(8), at(17, 59), at(18), at(0)].map((t) => slotAt(cfg(), t))).toEqual(["evening", "day", "day", "evening", "evening"]);
  });
  it("works when the day runs over midnight", () => {
    const night = cfg("22:00", "06:30");
    expect([at(21, 59), at(22), at(0), at(6, 29), at(6, 30), at(12)].map((t) => slotAt(night, t))).toEqual(["evening", "day", "day", "day", "evening", "evening"]);
  });
  it("keeps the first when both times are the same", () => {
    for (const h of [0, 8, 9, 23]) expect(slotAt(cfg("09:00", "09:00"), at(h))).toBe("day");
  });
  it("finds the next change, tomorrow if need be", () => {
    expect(nextChange(cfg(), at(12))).toEqual(at(18));
    expect(nextChange(cfg(), at(18))).toEqual(at(8, 0, 11));
    expect(nextChange(cfg(), at(23, 59))).toEqual(at(8, 0, 11));
    expect(nextChange(cfg("09:00", "09:00"), at(9))).toEqual(at(9, 0, 11));
  });
});

describe("a look picked by hand", () => {
  const picked = { style: "midnight", theme: "dark" } as const;

  it("lasts until the next change and no longer", () => {
    const after = pickByHand(cfg(), picked, at(12));
    expect(after.until).toBe(at(18).getTime());
    expect(scheduled(after, at(12))).toBeNull();
    expect(scheduled(after, at(17, 59))).toBeNull();
    expect(scheduled(after, at(18))?.style).toBe("lamplight");
    expect(scheduled(after, at(9, 0, 12))?.style).toBe("classic"); // the app was closed past the change
  });
  it("holds nothing when it is what was due anyway", () => {
    const after = pickByHand(pickByHand(cfg(), picked, at(12)), { style: "classic", theme: "light" }, at(13));
    expect(after).not.toHaveProperty("until");
  });
  it("is forgotten when the clock has been moved back", () => {
    const after = pickByHand(cfg(), picked, at(12));
    expect(held(after, at(12, 0, 8))).toBe(false);
  });
});

describe("the sentence", () => {
  const day = { style: "classic", theme: "light" } as const;

  it("says what is on and what comes next", () => {
    expect(autoSentence(cfg(), day, at(12))).toBe("Now: Classic, light. Changes to Lamplight, dark at 18:00.");
    expect(autoSentence(cfg(), { style: "lamplight", theme: "dark" }, at(20))).toBe("Now: Lamplight, dark. Changes to Classic, light at 08:00.");
  });
  it("says what you picked", () => {
    const after = pickByHand(cfg(), { style: "midnight", theme: "dark" }, at(20));
    expect(autoSentence(after, { style: "midnight", theme: "dark" }, at(21))).toBe("You picked Midnight. Changes to Classic, light at 08:00.");
    const theme = pickByHand(cfg(), { style: "classic", theme: "dark" }, at(12));
    expect(autoSentence(theme, { style: "classic", theme: "dark" }, at(12))).toBe("You picked the dark theme. Changes to Lamplight, dark at 18:00.");
  });
  it("names the whole pick when the next one is the same style", () => {
    const after = pickByHand(cfg(), { style: "classic", theme: "dark" }, at(20));
    expect(autoSentence(after, { style: "classic", theme: "dark" }, at(21))).toBe("You picked Classic, dark. Changes to Classic, light at 08:00.");
  });
  it("says so when the pick is just what comes next", () => {
    const after = pickByHand(cfg(), { style: "classic", theme: "light" }, at(20));
    expect(autoSentence(after, { style: "classic", theme: "light" }, at(21))).toBe("You picked Classic, light. It is due at 08:00 anyway.");
    // The usual first setup, one style by day and by evening: the other theme is always the next one.
    const one = firstAuto("midnight");
    const early = pickByHand(one, { style: "midnight", theme: "dark" }, at(12));
    expect(autoSentence(early, { style: "midnight", theme: "dark" }, at(12))).toBe("You picked Midnight, dark. It is due at 18:00 anyway.");
  });
  it("says when both times are the same", () => {
    expect(autoSentence(cfg("09:00", "09:00"), day, at(12))).toBe("Both times are the same, so it stays on the first: Classic, light.");
  });
});

describe("what is stored", () => {
  it("starts from the look you have, light by day", () => {
    expect(firstAuto("handheld")).toEqual({ on: true, day: { at: "08:00", style: "handheld", theme: "light" }, evening: { at: "18:00", style: "handheld", theme: "dark" } });
    expect(parseAuto(JSON.stringify(firstAuto("handheld")))).toEqual(firstAuto("handheld"));
  });
  it("ignores junk", () => {
    const good = firstAuto("classic");
    for (const bad of [null, "", "{", "null", "7", JSON.stringify({ on: true }), JSON.stringify({ ...good, day: { ...good.day, at: "25:00" } }), JSON.stringify({ ...good, evening: { ...good.evening, style: "neon" } })])
      expect(parseAuto(bad)).toBeNull();
  });
});
