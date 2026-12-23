import { describe, expect, it } from "vitest";
import { cardFilename, clampLines, cutOnWord, ellipsize, fitText, slug, wrapFacts, wrapText } from "./text.ts";

// Every character is half the font size wide.
const at = (size: number) => (s: string) => (s.length * size) / 2;
const m = at(20);

describe("wrap", () => {
  it("wraps on words and breaks only a word that is wider than the box", () => {
    expect(wrapText(m, "one two three", 70)).toEqual({ lines: ["one two", "three"], broke: false });
    const long = wrapText(m, "Antidisestablishment now", 100);
    expect(long.broke).toBe(true);
    expect(long.lines.every((l) => m(l) <= 100)).toBe(true);
    expect(long.lines.join("")).toContain("Antidisest");
  });

  it("breaks a list of facts between facts", () => {
    expect(wrapFacts(m, ["Finished March", "41h played", "9 out of 10"], 300)).toEqual(["Finished March, 41h played,", "9 out of 10"]);
    expect(wrapFacts(m, [], 300)).toEqual([]);
  });

  it("cuts with an ellipsis", () => {
    expect(ellipsize(m, "short", 100)).toBe("short");
    expect(ellipsize(m, "a much longer title", 100)).toBe("a much lo…");
    expect(clampLines(m, "one two three four five six", 70, 2)).toEqual(["one two", "three…"]);
  });
});

describe("fit a title", () => {
  const fit = (text: string, maxHeight?: number) => fitText(text, { maxWidth: 400, maxLines: 3, maxHeight, from: 100, to: 40, lineHeight: 1, measureAt: at });

  it("keeps the biggest size for a short title", () => {
    expect(fit("Short")).toEqual({ size: 100, lines: ["Short"] });
  });

  it("shrinks a long title before cutting it", () => {
    const r = fit("The Legend of the Seven Very Long Kingdoms");
    expect(r.size).toBeLessThan(100);
    expect(r.size).toBeGreaterThanOrEqual(40);
    expect(r.lines.length).toBeLessThanOrEqual(3);
    expect(r.lines.join(" ")).toBe("The Legend of the Seven Very Long Kingdoms");
  });

  it("cuts only when the smallest size can't hold it", () => {
    const r = fit("word ".repeat(40));
    expect(r.size).toBe(40);
    expect(r.lines).toHaveLength(3);
    expect(r.lines[2]!.endsWith("…")).toBe(true);
  });

  it("stays inside the height it is given", () => {
    const r = fit("One two three four five six seven eight nine", 90);
    expect(r.lines.length * r.size).toBeLessThanOrEqual(90);
  });
});

describe("review line", () => {
  it("leaves a short line alone and takes only the first", () => {
    expect(cutOnWord("Loved it.\nMore later")).toBe("Loved it.");
  });

  it("cuts a long one at about 120 characters on a word", () => {
    const text = "This game took me a while to get into, but once the second act opened up I could not put it down, and the ending, well, the ending stayed with me for days.";
    const cut = cutOnWord(text);
    expect(cut.length).toBeLessThanOrEqual(121);
    expect(cut.endsWith("…")).toBe(true);
    expect(text.startsWith(cut.slice(0, -1))).toBe(true);
    expect(text[cut.length - 1]).toMatch(/[\s,;.]/);
  });
});

describe("file names", () => {
  it("makes a plain name from a title", () => {
    expect(slug("Baldur's Gate 3")).toBe("baldurs-gate-3");
    expect(slug("Pokémon: Éditions")).toBe("pokemon-editions");
    expect(slug("../../etc/passwd")).toBe("etc-passwd");
    expect(slug("!!!")).toBe("game");
    expect(slug("x".repeat(200)).length).toBe(60);
  });

  it("names the card, its kind and size", () => {
    expect(cardFilename("Hades", "finished", "post")).toBe("hades-finished-post.png");
    expect(cardFilename(2026, "wall", "story")).toBe("2026-wall-story.png");
  });
});
