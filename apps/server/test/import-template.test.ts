import { afterEach, describe, expect, it } from "vitest";
import { planSeedImport } from "@gt/core/server";
import { parseSheetExport, SHEET_TABS, SPECS } from "../src/import/sheet.ts";
import { templateCsv, templateXlsx } from "../src/import/template.ts";
import { applyImportPlan } from "../src/import/write.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";

const open: Awaited<ReturnType<typeof testApp>>[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

describe("import template", () => {
  it("imports back through the sheet importer, one example per tab", async () => {
    const parsed = await parseSheetExport([{ name: "game-tracker-import-template.xlsx", data: await templateXlsx() }]);
    expect(parsed.tabs).toEqual([...SHEET_TABS]);
    expect(parsed.rowWarnings).toEqual([]);
    expect(parsed.ignoredColumns).toEqual({});

    const plan = planSeedImport(parsed.seed);
    const h = await testDb();
    try {
      const r = await applyImportPlan(h.db, plan, { mode: "merge", source: "test", label: "template" });
      expect(r.counts).toEqual({ backlog: 1, playing: 1, completed: 1 });
      expect(r.created).toMatchObject({ games: 3, achievements: 1, lookup: 1 });
    } finally {
      await h.close();
    }
  });

  it("keeps the example values readable (durations, dates, enums)", async () => {
    const { seed } = await parseSheetExport([{ name: "t.xlsx", data: await templateXlsx() }]);
    expect(JSON.stringify(seed)).toContain("Example Quest");
    expect(JSON.stringify(seed)).toContain("1430"); // 23h 50m
    expect(JSON.stringify(seed)).toContain("2026-10-02");
  });

  it("each CSV imports on its own and starts with the canonical headers", async () => {
    for (const [name, tab] of [["game-tracker-template-now-playing.csv", "Now Playing"], ["game-tracker-template-backlog.csv", "Backlog"], ["game-tracker-template-lookup.csv", "Lookup"]] as const) {
      const csv = templateCsv(tab);
      expect(csv.startsWith("﻿" + SPECS[tab][0]!.headers[0])).toBe(true);
      const p = await parseSheetExport([{ name, data: new TextEncoder().encode(csv) }]);
      expect(p.tabs).toEqual([tab]);
      expect(p.rowWarnings).toEqual([]);
      expect(p.ignoredColumns[tab] ?? []).toEqual([]);
    }
  });

  it("serves the xlsx and the CSVs with download headers", async () => {
    const t = await testApp();
    open.push(t);
    const x = await t.api("/api/import/template.xlsx");
    expect(x.status).toBe(200);
    expect(x.headers.get("content-disposition")).toBe('attachment; filename="game-tracker-import-template.xlsx"');
    expect(x.headers.get("content-type")).toContain("spreadsheetml.sheet");
    const bytes = new Uint8Array(await x.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(1000);
    expect([...bytes.slice(0, 2)]).toEqual([0x50, 0x4b]); // zip

    const c = await t.api("/api/import/template/now-playing.csv");
    expect(c.status).toBe(200);
    expect(c.headers.get("content-type")).toContain("text/csv");
    expect(c.headers.get("content-disposition")).toBe('attachment; filename="game-tracker-template-now-playing.csv"');
    const buf = new Uint8Array(await c.arrayBuffer());
    expect([...buf.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(buf).split("\r\n")[0]).toContain("Game,Platform,Target,Started");

    expect((await t.api("/api/import/template/nope.csv")).status).toBe(400);
  });
});
