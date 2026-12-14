import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import writeXlsxFile from "write-excel-file/node";
import { planSeedImport } from "@gt/core/server";
import {
  normalizeHeader,
  parseSheetExport,
  SheetImportError,
  tabFromName,
  toBool,
  toDate,
  toDuration,
} from "../src/import/sheet.ts";
import { applyImportPlan } from "../src/import/write.ts";
import { testDb } from "./helpers.ts";

const csvDir = fileURLToPath(new URL("./fixtures/sheet-csv/", import.meta.url));
const csvFiles = () =>
  readdirSync(csvDir)
    .filter((f) => f.endsWith(".csv"))
    .map((name) => ({ name, data: new Uint8Array(readFileSync(join(csvDir, name))) }));

/** Day fraction for a duration cell, e.g. 23h 50m → 0.99305… */
const dayFraction = (minutes: number) => minutes / 1440;

async function buildXlsx(): Promise<Uint8Array> {
  const date = (y: number, m: number, d: number) => ({ value: new Date(Date.UTC(y, m - 1, d)), format: "yyyy-mm-dd" });
  const dur = (minutes: number) => ({ value: dayFraction(minutes), format: "[h]:mm" });
  const buf = await writeXlsxFile([
    {
      sheet: "Dashboard",
      data: [["Games completed this year", 32]],
    },
    {
      sheet: "Backlog",
      data: [
        ["Game Tracker backlog"], // a title row above the headers
        ["Title", "Year", "Played Before", "Owned", "Type", "Platform", "HLTB Main", "Main + Extra", "100%", "Priority", "Date Added", "Pick Score", "Done"],
        ["Half-Life 2", 2004, false, true, "Game", "Linux", dur(772), dur(941), dur(1198), null, date(2026, 12, 12), { type: "Formula", value: "=G3*2" }, false],
        ["Hades II", 2025, false, false, "Game", "Linux", 31.9667, "53h 56m", "105:40", "Low", date(2026, 12, 12), 12.5, null],
        // A duration over 59 days exercises the other branch of the serial conversion.
        ["Very Long Game", 2020, null, null, "DLC", null, dur(1500 * 60), null, null, "MEDIUM", 46368, 1, "y"],
        [null, null, null, null, null, null, null, null, null, null, null, null, null],
      ],
    },
    {
      sheet: "Now Playing",
      data: [
        ["Game", "Platform", "Target", "Started", "Hours Started At", "Hours Played", "Progress", "Progress %"],
        ["Enshrouded", "Linux", "main+extra", date(2026, 10, 16), dur(0), dur(750), "Revelwood", 0.42],
      ],
    },
    {
      sheet: "Completed",
      data: [
        ["Game", "Platform", "Completed On", "Hours", "HLTB Main", "Score", "100%", "Recommend", "Notes"],
        ["Celeste", null, date(2026, 10, 2), dur(720), dur(499), 10, false, "Yes", "B-sides done. C-sides are a different game."],
        ["Portal 2", null, "21/08/2026", 9.5, dur(515), 10, true, "yes", null],
      ],
    },
    {
      sheet: "Achievements",
      data: [
        ["Game", "Name", "Description", "Type", "Status", "Unlocked Date", "Rarity", "Notes"],
        ["Celeste", "Strawberry", "Collect a strawberry", "Base", "Unlocked", date(2026, 9, 20), { value: 0.784, format: "0.0%" }, null],
        ["Celeste", "Golden Strawberry", "Collect a golden strawberry", "Base", "Locked", null, { value: 0.019, format: "0.0%" }, null],
      ],
    },
    {
      sheet: "HLTB Lookup",
      data: [
        ["Game", "Status", "HLTB Main", "HLTB Extra", "HLTB 100%", "Matched As", "Match %", "Notes"],
        ["Hollow Knight: Silksong", "pending", null, null, null, null, null, "Example item."],
        ["Celeste", "duplicate", dur(499), dur(887), dur(2351), "Celeste", 1, null],
        ["Hades", "Filled", 22, 49, 95, "Hades", 0.97, null],
      ],
    },
    { sheet: "Settings", data: [["Yearly goal", 40]] },
  ]).toBuffer();
  return new Uint8Array(buf);
}

describe("value conversion", () => {
  it("reads durations in every shape the sheet produces", () => {
    expect(toDuration("23h 50m")).toEqual({ ok: true, value: 1430 });
    expect(toDuration("23:50")).toEqual({ ok: true, value: 1430 });
    expect(toDuration("23:50:00")).toEqual({ ok: true, value: 1430 });
    expect(toDuration("23.5")).toEqual({ ok: true, value: 1410 });
    expect(toDuration(23.5)).toEqual({ ok: true, value: 1410 }); // plain numbers are hours
    expect(toDuration("2,118h 52m")).toEqual({ ok: true, value: 2118 * 60 + 52 });
    // Date objects produced for [h]:mm cells (read-excel-file's 1899-12-31 base for small serials)
    expect(toDuration(new Date(Date.UTC(1899, 11, 31, 23, 50)))).toEqual({ ok: true, value: 1430 });
    // …and the plain 1899-12-30 epoch other readers use
    expect(toDuration(new Date(Date.UTC(1899, 11, 30, 23, 50)))).toEqual({ ok: true, value: 1430 });
    expect(toDuration("—")).toEqual({ ok: true, value: null });
    expect(toDuration("N/A")).toEqual({ ok: true, value: null });
    expect(toDuration("soon")).toEqual({ ok: false });
  });

  it("reads dates as ISO, including UK order and serial numbers", () => {
    expect(toDate("02/10/2026")).toEqual({ ok: true, value: "2026-10-02" });
    expect(toDate("2026-10-02")).toEqual({ ok: true, value: "2026-10-02" });
    expect(toDate(46297)).toEqual({ ok: true, value: "2026-10-02" });
    expect(toDate(new Date(Date.UTC(2026, 9, 2)))).toEqual({ ok: true, value: "2026-10-02" });
    expect(toDate("31/02/2026")).toEqual({ ok: false });
    expect(toDate("-")).toEqual({ ok: true, value: null });
  });

  it("reads checkbox-style booleans", () => {
    for (const t of [true, "TRUE", "yes", "Y", "✓", "✔", 1]) expect(toBool(t)).toEqual({ ok: true, value: true });
    for (const f of [false, "FALSE", "no", "n", 0]) expect(toBool(f)).toEqual({ ok: true, value: false });
    expect(toBool("")).toEqual({ ok: true, value: null });
    expect(toBool("maybe")).toEqual({ ok: false });
  });

  it("normalises headers and tab names", () => {
    expect(normalizeHeader("HLTB Main+Extra")).toBe(normalizeHeader("hltb main + extra"));
    expect(normalizeHeader("100%'d")).toBe("100pctd");
    expect(tabFromName("Game Tracker - Now Playing.csv")).toBe("Now Playing");
    expect(tabFromName("Game Tracker - Backlog.csv")).toBe("Backlog");
    expect(tabFromName("HLTB Lookup")).toBe("Lookup");
    expect(tabFromName("Game Tracker - Dashboard.csv")).toBe("ignored");
    expect(tabFromName("random.csv")).toBeNull();
  });
});

describe("parseSheetExport (CSV, one file per tab)", () => {
  it("maps columns by header and converts values", async () => {
    const r = await parseSheetExport(csvFiles());
    expect(r.tabs).toEqual(["Backlog", "Now Playing", "Completed", "Achievements"]);
    expect(r.ignoredColumns).toEqual({
      Backlog: ["Rank", "Pick Score"],
      "Now Playing": ["Progress %"],
      Completed: ["Score Band"],
    });

    expect(r.seed.backlog).toEqual([
      {
        title: "Half-Life 2",
        releaseYear: 2004,
        playedBefore: false,
        owned: true,
        type: "Game",
        platform: "Linux",
        hltbMainMin: 772,
        hltbExtraMin: 941,
        hltbCompletionistMin: 1198,
        added: "2026-12-12",
        finishedFlag: false,
      },
      {
        title: "Disco Elysium",
        releaseYear: 2019,
        playedBefore: false,
        owned: true,
        type: "Game",
        platform: "Linux",
        hltbMainMin: 1424,
        hltbExtraMin: 1998,
        hltbCompletionistMin: 2906,
        priority: "High",
        added: "2026-12-12",
      },
      {
        title: "Hades II",
        releaseYear: 2025,
        playedBefore: false,
        owned: false,
        type: "Game",
        platform: "Linux",
        hltbMainMin: 1918,
        hltbExtraMin: 3236,
        hltbCompletionistMin: 6340,
        added: "2026-12-12",
        notes: "Wishlist, waiting for a sale",
      },
      {
        title: "Papers, Please",
        releaseYear: 2013,
        playedBefore: true,
        owned: true,
        type: "Game",
        platform: "Linux",
        hltbMainMin: 301,
        hltbExtraMin: 490,
        hltbCompletionistMin: 972,
        added: "2026-12-12",
        finishedFlag: true,
      },
    ]);

    expect(r.seed.nowPlaying).toEqual([
      {
        title: "Enshrouded",
        platform: "Linux",
        target: "Main+Extra",
        started: "2026-10-16",
        hoursStartedAtMin: 0,
        hoursPlayedMin: 750,
        currentArea: "Revelwood",
        lastPlayed: "2026-12-05",
        backloggdUrl: "https://backloggd.com/games/enshrouded/",
      },
      {
        title: "Batman: Arkham Origins Blackgate",
        platform: "Linux",
        target: "100%",
        started: "2026-12-12",
        hoursStartedAtMin: 0,
        hoursPlayedMin: 0,
        backloggdUrl: "https://backloggd.com/games/batman-arkham-origins-blackgate/",
      },
    ]);

    expect(r.seed.completed).toEqual([
      {
        title: "Celeste",
        completedOn: "2026-10-02",
        hoursPlayedMin: 720,
        hltbMainMin: 499,
        hltbExtraMin: 887,
        hltbCompletionistMin: 2351,
        score: 10,
        hundredPercent: false,
        recommend: "Yes",
        notes: "B-sides done. C-sides are a different game.",
      },
      {
        title: "Portal 2",
        completedOn: "2026-08-21",
        hoursPlayedMin: 570,
        hltbMainMin: 515,
        hltbExtraMin: 826,
        hltbCompletionistMin: 1378,
        score: 10,
        hundredPercent: true,
        recommend: "Yes",
        notes: "Co-op with a friend. Still the best pacing in any puzzle game.",
      },
      { title: "Papers, Please", platform: "Linux", completedOn: "2026-08-02" },
    ]);

    expect(r.seed.achievements).toHaveLength(5);
    expect(r.seed.achievements![0]).toEqual({
      game: "Celeste",
      name: "Strawberry",
      description: "Collect a strawberry",
      type: "Base",
      status: "Unlocked",
      unlockedOn: "2026-09-20",
      rarityPct: 78.4,
    });
    expect(r.seed.achievements![1]).toMatchObject({ type: "Base", status: "Unlocked", unlockedOn: "2026-09-26", rarityPct: 41.2 });
    expect(r.seed.achievements![2]).toMatchObject({ status: "Locked", rarityPct: 1.9, notes: "One per chapter, no deaths. Not happening." });

    expect(r.rowWarnings).toEqual([
      "Backlog row 6: no Title, so the row was skipped.",
      'Completed row 5 ("Mystery Game"): no completion date, so the row was skipped.',
    ]);
  });

  it("produces a plan that merges backlog, now playing and completed", async () => {
    const r = await parseSheetExport(csvFiles());
    const plan = planSeedImport(r.seed);
    expect(plan.counts).toEqual({ backlog: 3, playing: 1 + 1, completed: 3, achievements: 4, lookup: 0 });
    const papers = plan.games.find((g) => g.game.title === "Papers, Please")!;
    expect(papers.game).toMatchObject({ status: "completed", origin: "backlog" });
    const enshrouded = plan.games.find((g) => g.game.title === "Enshrouded")!;
    expect(enshrouded.game).toMatchObject({ status: "playing", origin: "direct" });
    expect(enshrouded.playthrough).toMatchObject({ active: true, target: "Main+Extra", playedMin: 750 });
    expect(plan.warnings).toEqual([expect.stringContaining('"Hollow Knight"')]);
  });

  it("rejects ambiguous or unusable input", async () => {
    await expect(parseSheetExport([])).rejects.toThrow(SheetImportError);
    const dash = csvFiles().filter((f) => f.name.includes("Dashboard"));
    await expect(parseSheetExport(dash)).rejects.toThrow(/None of the files/);
    const backlog = csvFiles().find((f) => f.name.includes("Backlog"))!;
    await expect(parseSheetExport([backlog, { ...backlog, name: "Backlog.csv" }])).rejects.toThrow(/look like the Backlog tab/);
    const r = await parseSheetExport([backlog, { name: "notes.csv", data: new TextEncoder().encode("a,b\n1,2\n") }]);
    expect(r.rowWarnings[0]).toContain('Skipped "notes.csv"');
  });

  it("reports unreadable values and leaves them blank", async () => {
    const csv = "Title,HLTB Main,Added,Owned,Priority\nCeleste,soon,yesterday,perhaps,urgent\n";
    const r = await parseSheetExport([{ name: "Backlog.csv", data: new TextEncoder().encode(csv) }]);
    expect(r.seed.backlog).toEqual([{ title: "Celeste" }]);
    expect(r.rowWarnings).toEqual([
      'Backlog row 2 ("Celeste"): couldn\'t read HLTB Main "soon"; left it blank.',
      'Backlog row 2 ("Celeste"): couldn\'t read Added "yesterday"; left it blank.',
      'Backlog row 2 ("Celeste"): couldn\'t read Owned "perhaps"; left it blank.',
      'Backlog row 2 ("Celeste"): couldn\'t read Priority "urgent"; left it blank.',
    ]);
    expect(() => planSeedImport(r.seed)).not.toThrow();
  });
});

describe("parseSheetExport (.xlsx, all tabs)", () => {
  it("reads every tab, converting duration cells, dates and percentages", async () => {
    const r = await parseSheetExport([{ name: "Game Tracker.xlsx", data: await buildXlsx() }]);
    expect(r.tabs).toEqual(["Backlog", "Now Playing", "Completed", "Achievements", "Lookup"]);
    expect(r.ignoredColumns).toEqual({ Backlog: ["Pick Score"], "Now Playing": ["Progress %"] });
    expect(r.rowWarnings).toEqual([]);

    expect(r.seed.backlog).toEqual([
      {
        title: "Half-Life 2",
        releaseYear: 2004,
        playedBefore: false,
        owned: true,
        type: "Game",
        platform: "Linux",
        hltbMainMin: 772,
        hltbExtraMin: 941,
        hltbCompletionistMin: 1198,
        added: "2026-12-12",
        finishedFlag: false,
      },
      {
        title: "Hades II",
        releaseYear: 2025,
        playedBefore: false,
        owned: false,
        type: "Game",
        platform: "Linux",
        hltbMainMin: 1918,
        hltbExtraMin: 3236,
        hltbCompletionistMin: 6340,
        priority: "Low",
        added: "2026-12-12",
      },
      {
        title: "Very Long Game",
        releaseYear: 2020,
        type: "DLC",
        hltbMainMin: 90_000,
        priority: "Medium",
        added: "2026-12-12",
        finishedFlag: true,
      },
    ]);
    expect(r.seed.nowPlaying).toEqual([
      {
        title: "Enshrouded",
        platform: "Linux",
        target: "Main+Extra",
        started: "2026-10-16",
        hoursStartedAtMin: 0,
        hoursPlayedMin: 750,
        currentArea: "Revelwood",
      },
    ]);
    expect(r.seed.completed).toEqual([
      {
        title: "Celeste",
        completedOn: "2026-10-02",
        hoursPlayedMin: 720,
        hltbMainMin: 499,
        score: 10,
        hundredPercent: false,
        recommend: "Yes",
        notes: "B-sides done. C-sides are a different game.",
      },
      { title: "Portal 2", completedOn: "2026-08-21", hoursPlayedMin: 570, hltbMainMin: 515, score: 10, hundredPercent: true, recommend: "Yes" },
    ]);
    expect(r.seed.achievements).toEqual([
      { game: "Celeste", name: "Strawberry", description: "Collect a strawberry", type: "Base", status: "Unlocked", unlockedOn: "2026-09-20", rarityPct: 78.4 },
      { game: "Celeste", name: "Golden Strawberry", description: "Collect a golden strawberry", type: "Base", status: "Locked", rarityPct: 1.9 },
    ]);
    expect(r.seed.lookup).toEqual([
      { name: "Hollow Knight: Silksong", status: "Pending", notes: "Example item." },
      { name: "Celeste", status: "Duplicate", hltbMainMin: 499, hltbExtraMin: 887, hltbCompletionistMin: 2351, matchedAs: "Celeste", matchPct: 100 },
      { name: "Hades", status: "Filled", hltbMainMin: 22 * 60, hltbExtraMin: 49 * 60, hltbCompletionistMin: 95 * 60, matchedAs: "Hades", matchPct: 97 },
    ]);
  });

  it("imports into the database and is re-runnable", async () => {
    const { db, close } = await testDb();
    try {
      const r = await parseSheetExport([{ name: "Game Tracker.xlsx", data: await buildXlsx() }]);
      const plan = planSeedImport(r.seed);
      expect(plan.counts).toEqual({ backlog: 2, playing: 1, completed: 3, achievements: 2, lookup: 3 });
      const first = await applyImportPlan(db, plan, { mode: "merge", source: "cli", label: "Game Tracker.xlsx" });
      expect(first.counts).toEqual({ backlog: 2, playing: 1, completed: 3 });
      expect(first.created.lookup).toBe(3);
      const again = await applyImportPlan(db, planSeedImport((await parseSheetExport([{ name: "x.xlsx", data: await buildXlsx() }])).seed), {
        mode: "merge",
      });
      expect(again.created).toEqual({ games: 0, playthroughs: 0, completions: 0, achievements: 0, lookup: 0 });
    } finally {
      await close();
    }
  });
});
