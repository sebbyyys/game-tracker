import { describe as suite, expect, it } from "vitest";
import type { Achievement } from "../../lib/types.ts";
import { DEFAULT_ONE, bandCounts, bandOf, describe, filterOne, oneCounts, oneFacts, oneProgress, parseOne, SORTS, sortOne } from "./achOne.ts";

let n = 0;
const ach = (o: Partial<Achievement>): Achievement => ({ id: ++n, gameId: 1, name: `A${n}`, description: null, type: "Base", status: "Locked", unlockedOn: null, rarityPct: null, notes: null, steamApiName: null, hidden: false, target: false, targetedAt: null, ...o });

const list = [
  ach({ name: "Night", rarityPct: 2.1, status: "Unlocked", unlockedOn: "2026-12-12" }),
  ach({ name: "Endless", rarityPct: 1.4, target: true }),
  ach({ name: "Steps", rarityPct: 88, status: "Unlocked", unlockedOn: "2026-10-14" }),
  ach({ name: "Fishing", rarityPct: 61, target: true, description: "Catch a fish" }),
  ach({ name: "Mystery" }),
  ach({ name: "Bonds", rarityPct: 34, status: "Unlocked" }),
];
const names = (l: Achievement[]) => l.map((a) => a.name);

suite("bands", () => {
  it("cuts at 5, 20 and 50", () => {
    expect(["4.9", "5", "19.9", "20", "49.9", "50"].map((p) => bandOf(Number(p)))).toEqual(["ultra", "rare", "rare", "uncommon", "uncommon", "common"]);
    expect(bandOf(null)).toBe("unknown");
  });
  it("counts got and total per band", () => {
    const c = bandCounts(list);
    expect(c.find((b) => b.band === "ultra")).toEqual({ band: "ultra", got: 1, total: 2 });
    expect(c.find((b) => b.band === "unknown")).toEqual({ band: "unknown", got: 0, total: 1 });
    expect(bandCounts([]).map((b) => b.band)).toEqual(["ultra", "rare", "uncommon", "common"]);
  });
});

suite("filter and sort", () => {
  it("defaults to all, most common first", () => {
    expect(DEFAULT_ONE).toEqual({ filter: "all", sort: "common", band: null });
    expect(SORTS[0]!.id).toBe("common");
    expect(names(sortOne(filterOne(list, { ...DEFAULT_ONE, filter: "locked" }, ""), "common"))).toEqual(["Fishing", "Endless", "Mystery"]);
  });
  it("filters by chip, band and search over name and description", () => {
    expect(names(filterOne(list, { filter: "going", band: null }, ""))).toEqual(["Endless", "Fishing"]);
    expect(names(filterOne(list, { filter: "all", band: "ultra" }, ""))).toEqual(["Night", "Endless"]);
    expect(names(filterOne(list, { filter: "all", band: null }, "  CATCH "))).toEqual(["Fishing"]);
  });
  it("sorts, with missing rarity always last", () => {
    expect(names(sortOne(list, "rarest"))).toEqual(["Endless", "Night", "Bonds", "Fishing", "Steps", "Mystery"]);
    expect(names(sortOne(list, "common"))).toEqual(["Steps", "Fishing", "Bonds", "Night", "Endless", "Mystery"]);
    expect(names(sortOne(list, "az"))).toEqual(["Bonds", "Endless", "Fishing", "Mystery", "Night", "Steps"]);
    expect(names(sortOne(list, "recent")).slice(0, 3)).toEqual(["Night", "Steps", "Bonds"]);
    expect(names(sortOne(list, "going")).slice(0, 2)).toEqual(["Endless", "Fishing"]);
  });
});

suite("facts and progress", () => {
  it("finds rarest you have, easiest left and ultra count", () => {
    const f = oneFacts(list);
    expect([f.rarestHave?.name, f.easiestLeft?.name, f.ultraHave]).toEqual(["Night", "Fishing", 1]);
    expect(oneFacts([]).rarestHave).toBeNull();
  });
  it("words the progress", () => {
    expect(oneProgress(list).line).toBe("3 of 6 unlocked, 50%, 2 you're going for");
    expect(oneProgress([]).line).toBe("0 of 0 unlocked, 0%");
  });
  it("gives no total when only the unlocked ones are known", () => {
    expect(oneProgress(list.filter((a) => a.status === "Unlocked"), true).line).toBe("3 unlocked. Locked ones not loaded yet");
  });
});

suite("remembered state", () => {
  it("falls back to the default on bad data", () => {
    expect(parseOne(null)).toEqual(DEFAULT_ONE);
    expect(parseOne("nope")).toEqual(DEFAULT_ONE);
    expect(parseOne(JSON.stringify({ filter: "going", sort: "az", band: "rare" }))).toEqual({ filter: "going", sort: "az", band: "rare" });
    expect(parseOne(JSON.stringify({ filter: "x", sort: 3 }))).toEqual(DEFAULT_ONE);
  });
});

suite("hidden descriptions", () => {
  it("blurs hidden locked text unless the setting is on, never leaves a gap", () => {
    expect(describe({ hidden: true, status: "Locked", description: "Spoiler", steamApiName: "A" }, false)).toEqual({ kind: "spoiler", text: "Spoiler" });
    expect(describe({ hidden: true, status: "Locked", description: "Spoiler", steamApiName: "A" }, true)).toEqual({ kind: "text", text: "Spoiler" });
    expect(describe({ hidden: true, status: "Locked", description: null, steamApiName: "A" }, true)).toEqual({ kind: "steamhidden" });
    expect(describe({ hidden: true, status: "Unlocked", description: "", steamApiName: "A" }, true)).toEqual({ kind: "steamhidden" });
    expect(describe({ hidden: true, status: "Locked", description: null, steamApiName: null }, true)).toEqual({ kind: "none" });
    expect(describe({ hidden: true, status: "Unlocked", description: "Done", steamApiName: "A" }, false)).toEqual({ kind: "text", text: "Done" });
    expect(describe({ hidden: false, status: "Locked", description: null, steamApiName: "A" }, false)).toEqual({ kind: "none" });
  });
});

suite("oneCounts", () => {
  it("counts each chip with the rarity band and the search applied", () => {
    expect(oneCounts(list)).toEqual({ all: 6, locked: 3, unlocked: 3, going: 2 });
    expect(oneCounts(list, "ultra")).toEqual({ all: 2, locked: 1, unlocked: 1, going: 1 });
    expect(oneCounts(list, null, "fish")).toEqual({ all: 1, locked: 1, unlocked: 0, going: 1 });
  });
});
