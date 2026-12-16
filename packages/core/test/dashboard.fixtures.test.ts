import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  computeDashboard,
  DEFAULT_SETTINGS,
  formatDuration,
  formatNumber,
  formatYears,
  materializePlan,
  planSeedImport,
} from "../src/index.ts";

const seed = JSON.parse(readFileSync(fileURLToPath(new URL("../../../fixtures/seed-data.json", import.meta.url)), "utf8"));

function badNumbers(value: unknown, path = "$"): string[] {
  if (typeof value === "number") return Number.isFinite(value) ? [] : [path];
  if (Array.isArray(value)) return value.flatMap((v, i) => badNumbers(v, `${path}[${i}]`));
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => badNumbers(v, `${path}.${k}`));
  }
  return [];
}

describe("computeDashboard (seed-data.json, today 2026-12-12)", () => {
  const plan = planSeedImport(seed);
  const settings = { ...DEFAULT_SETTINGS, ...(plan.settings ?? {}) };
  const d = computeDashboard(materializePlan(plan), settings, "2026-12-12");
  const t = d.tiles;

  it("matches the spreadsheet's headline tiles", () => {
    expect(t.backlog).toEqual({ value: 111, owned: 97, wishlist: 14 });
    expect(t.nowPlaying.value).toBe(4);
    expect(t.completedAllTime.value).toBe(32);
    expect(t.completedAllTime.fromBacklog).toBe(4);
    expect(t.doneInStatsYear.value).toBe(32);
    expect(t.quickWins.value).toBe(28);
  });

  it("backlog size and time to clear", () => {
    expect(t.backlogMainMin.value).toBe(127133);
    expect(formatDuration(t.backlogMainMin.value)).toBe("2,118h 53m");
    expect(formatYears(t.timeToClearYears.value)).toBe("4.1 years");
  });

  it("scores and hours logged", () => {
    expect(formatNumber(t.avgScore.value, 1)).toBe("8.9");
    expect(t.avgScore.rated).toBe(7);
    expect(t.avgScore.nineOrMore).toBe(5);
    expect(t.hoursLogged.value).toBe(9018);
    expect(formatDuration(t.hoursLogged.value)).toBe("150h 18m");
  });

  it("platform breakdown", () => {
    expect(d.completedByPlatform.noPlatformCount).toBe(3);
  });

  it("contains no NaN or Infinity", () => {
    expect(badNumbers(d)).toEqual([]);
  });
});
