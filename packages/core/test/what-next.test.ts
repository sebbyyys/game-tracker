import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, nextOrder, nextPlaces, nextReason, rankWhatNext, whatNextScore, type WhatNextGame } from "../src/index.ts";

const today = "2026-12-21";
const g = (id: number, over: Partial<WhatNextGame> = {}): WhatNextGame => ({
  id,
  title: `Game ${id}`,
  owned: true,
  ongoing: false,
  priority: "Medium",
  hltbMainMin: 600,
  addedOn: "2026-12-01",
  playedBefore: false,
  ...over,
});
const s = DEFAULT_SETTINGS;

describe("what next", () => {
  it("ranks higher priority above lower, all else equal", () => {
    const r = rankWhatNext([g(1, { priority: "Low" }), g(2, { priority: "High" }), g(3, { priority: "Medium" })], s, today);
    expect(r.map((e) => e.gameId)).toEqual([2, 3, 1]);
    expect(r[0]!.reasons).toContain("High priority");
  });

  it("prefers shorter games and names the length", () => {
    const r = rankWhatNext([g(1, { hltbMainMin: 60 * 80 }), g(2, { hltbMainMin: 60 * 8 })], s, today);
    expect(r[0]!.gameId).toBe(2);
    expect(r[0]!.reasons).toContain("Short: 8h");
    expect(r[1]!.reasons.some((x) => x.startsWith("Short"))).toBe(false);
  });

  it("uses hoursPerWeek as the length target", () => {
    const game = g(1, { hltbMainMin: 60 * 30 });
    const slow = whatNextScore(game, { ...s, hoursPerWeek: 5 }, today)!.score;
    const fast = whatNextScore(game, { ...s, hoursPerWeek: 30 }, today)!.score;
    expect(fast).toBeGreaterThan(slow);
  });

  it("rewards time waiting", () => {
    const r = rankWhatNext([g(1, { addedOn: "2026-12-01" }), g(2, { addedOn: "2024-12-01" })], s, today);
    expect(r[0]!.gameId).toBe(2);
    expect(r[0]!.reasons).toContain("Waiting 2 years");
  });

  it("boosts owned games over wishlist, and wishlist sales over full price", () => {
    const owned = whatNextScore(g(1), s, today)!.score;
    const wish = whatNextScore(g(2, { owned: false }), s, today)!.score;
    const sale = whatNextScore(g(3, { owned: false }), s, today, { cutPct: 60, currentMinor: 1999 })!;
    expect(owned).toBeGreaterThan(wish);
    expect(sale.score).toBeGreaterThan(wish);
    expect(sale.reasons).toContain("On sale: 60% off");
  });

  it("takes a little off for games played before", () => {
    expect(whatNextScore(g(1, { playedBefore: true }), s, today)!.score).toBeLessThan(whatNextScore(g(1), s, today)!.score);
  });

  it("leaves ongoing games out and keeps at most three reasons", () => {
    const r = rankWhatNext([g(1, { ongoing: true }), g(2, { priority: "High", hltbMainMin: 60 * 5, addedOn: "2020-01-01" })], s, today);
    expect(r.map((e) => e.gameId)).toEqual([2]);
    expect(r[0]!.reasons.length).toBeLessThanOrEqual(3);
  });

  it("a weight of 0 switches a factor off", () => {
    const off = { ...s, backlog: { ...s.backlog, whatNext: { ...s.backlog.whatNext, priority: 0 } } };
    const r = rankWhatNext([g(1, { priority: "Low" }), g(2, { priority: "High" })], off, today);
    expect(r[0]!.score).toBe(r[1]!.score);
    expect(r[1]!.rank).toBe(1);
  });
});

describe("next order", () => {
  it("gives every game its own place, and leaves ongoing games out", () => {
    const r = nextOrder([g(2), g(1), g(3, { ongoing: true })], s, today);
    expect(r.map((e) => [e.gameId, e.place, e.rank])).toEqual([[1, 1, 1], [2, 2, 1]]);
  });

  it("places already scored rows the same way, unscored ones left out", () => {
    const rows = [{ id: 2, title: "B", score: 50 }, { id: 3, title: "A", score: 50 }, { id: 1, title: "C", score: 90 }, { id: 4, title: "D", score: null }];
    expect([...nextPlaces(rows)]).toEqual([[1, 1], [3, 2], [2, 3]]);
  });

  it("puts the reasons in one line, priority first", () => {
    expect(nextReason({ reasons: ["Short: 8h", "High priority", "Waiting a year"] })).toBe("High priority, short, waiting a year");
    expect(nextReason({ reasons: ["Short: 8h", "High priority", "Owned"] }, { priority: false })).toBe("Short");
    expect(nextReason({ reasons: ["Owned"] })).toBe("");
  });
});
