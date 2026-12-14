import { describe, expect, it } from "vitest";
import { bezierAt, buildReel, chanceText, REEL_LENGTH, weightedIndex, WIN_INDEX, type CaseGame } from "./case-logic.ts";

const g = (gameId: number, weight: number): CaseGame => ({ gameId, title: `G${gameId}`, weight, bucket: null, owned: true, hltbMainMin: null });

function lcg(seed: number) {
  let s = seed;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

describe("weightedIndex", () => {
  it("follows the weights", () => {
    const rnd = lcg(1);
    const counts = [0, 0, 0];
    for (let i = 0; i < 20000; i++) counts[weightedIndex([1, 3, 6], rnd)]!++;
    expect(counts[0]! / 20000).toBeCloseTo(0.1, 1);
    expect(counts[1]! / 20000).toBeCloseTo(0.3, 1);
    expect(counts[2]! / 20000).toBeCloseTo(0.6, 1);
  });
  it("handles edges", () => {
    expect(weightedIndex([5], () => 0.99)).toBe(0);
    expect(weightedIndex([1, 1], () => 0)).toBe(0);
    expect(weightedIndex([1, 1], () => 0.999999)).toBe(1);
    expect(weightedIndex([0, 0], () => 0.9)).toBe(1);
  });
});

describe("buildReel", () => {
  const pool = [g(1, 40), g(2, 10), g(3, 15)];
  it("is 50 long with the winner at 42 and no twin next to it", () => {
    for (let s = 1; s < 40; s++) {
      const reel = buildReel(pool, pool[1]!, lcg(s));
      expect(reel).toHaveLength(REEL_LENGTH);
      expect(reel[WIN_INDEX]).toBe(pool[1]);
      expect(reel[WIN_INDEX - 1]!.gameId).not.toBe(2);
      expect(reel[WIN_INDEX + 1]!.gameId).not.toBe(2);
    }
  });
  it("keeps a wishlist winner (owned: false) at the stop, ready for Mark as bought", () => {
    const wish = { ...g(5, 26), owned: false };
    const reel = buildReel([...pool, wish], wish, lcg(3));
    expect(reel[WIN_INDEX]).toBe(wish);
    expect(reel[WIN_INDEX]!.owned).toBe(false);
  });
  it("works for a single game", () => {
    const reel = buildReel([g(9, 3)], g(9, 3), lcg(2));
    expect(reel.every((x) => x.gameId === 9)).toBe(true);
  });
});

describe("chanceText", () => {
  it("rounds sensibly", () => {
    expect(chanceText(40, 100)).toBe("40%");
    expect(chanceText(5, 100)).toBe("5%");
    expect(chanceText(1.25, 100)).toBe("1.3%");
    expect(chanceText(0.01, 100)).toBe("under 0.1%");
    expect(chanceText(1, 0)).toBe("0%");
  });
});

describe("bezierAt", () => {
  it("runs from 0 to 1 and eases out", () => {
    expect(bezierAt(0.08, 0.75, 0.12, 1, 0)).toBeCloseTo(0, 3);
    expect(bezierAt(0.08, 0.75, 0.12, 1, 1)).toBeCloseTo(1, 3);
    expect(bezierAt(0.08, 0.75, 0.12, 1, 0.5)).toBeGreaterThan(0.9);
    expect(bezierAt(0.25, 0.25, 0.75, 0.75, 0.3)).toBeCloseTo(0.3, 2);
  });
});
