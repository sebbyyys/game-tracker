import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { materializePlan, planSeedImport, SeedParseError } from "../src/index.ts";

const seed = JSON.parse(readFileSync(fileURLToPath(new URL("../../../fixtures/seed-data.json", import.meta.url)), "utf8"));

describe("planSeedImport (seed-data.json)", () => {
  const plan = planSeedImport(seed);

  it("produces 111 backlog, 4 playing, 32 completed", () => {
    expect(plan.counts).toMatchObject({ backlog: 111, playing: 4, completed: 32 });
  });

  it("merges the 4 completed games that were also in the backlog", () => {
    const fromBacklog = plan.games.filter((g) => g.game.status === "completed" && g.game.origin === "backlog");
    expect(fromBacklog.map((g) => g.game.title).sort()).toEqual([
      "Grand Theft Auto IV",
      "Grand Theft Auto IV: The Ballad of Gay Tony",
      "Grand Theft Auto IV: The Lost and Damned",
      "Papers, Please",
    ]);
    expect(plan.games).toHaveLength(111 + 4 + 32);
  });

  it("never duplicates a title", () => {
    const keys = plan.games.map((g) => g.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("gives every playing game an active playthrough", () => {
    const playing = plan.games.filter((g) => g.game.status === "playing");
    expect(playing.every((g) => g.playthrough?.active)).toBe(true);
    const sm2 = playing.find((g) => g.game.title.startsWith("Warhammer 40,000: Space Marine II"))!;
    expect(sm2.playthrough).toMatchObject({ target: "Main+Extra", clockStartMin: 53, playedMin: 0 });
  });

  it("links all 7 achievements and reports the Ragnarök near-duplicate", () => {
    expect(plan.counts.achievements).toBe(7);
    expect(plan.warnings).toEqual([expect.stringContaining("Space Marine II")]);
    expect(plan.nearDuplicates).toEqual([{ a: "God of War: Ragnarök", b: "God of War Ragnarok" }]);
  });

  it("keeps a completion's own HLTB only when it differs from the game's", () => {
    const gta = plan.games.find((g) => g.game.title === "Grand Theft Auto IV")!;
    expect(gta.game.hltbMainMin).toBe(1622);
    expect(gta.completions[0]!.hltbMainMin).toBeNull();
  });

  it("materializes to TrackerData with consistent ids", () => {
    const data = materializePlan(plan);
    expect(data.games).toHaveLength(147);
    expect(data.playthroughs).toHaveLength(4);
    expect(data.completions).toHaveLength(32);
    expect(data.completions.every((c) => data.games.some((g) => g.id === c.gameId))).toBe(true);
  });

  it("skips achievements for unknown games with a warning", () => {
    const p = planSeedImport({ backlog: [], achievements: [{ game: "Nope", name: "A" }] });
    expect(p.counts.achievements).toBe(0);
    expect(p.warnings[0]).toContain('"Nope"');
  });

  it("rejects files that aren't an export", () => {
    expect(() => planSeedImport({ backlog: [{ nope: 1 }] })).toThrow(SeedParseError);
  });
});
