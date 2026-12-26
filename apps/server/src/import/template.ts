/**
 * Import templates: an .xlsx with one sheet per tab plus an "Instructions" sheet, and one .csv per tab.
 * Column names, aliases and accepted values all come from the importer's SPECS, so the templates can't drift from it.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import Papa from "papaparse";
import writeXlsxFile from "write-excel-file/node";
import { ACHIEVEMENT_STATUSES, ACHIEVEMENT_TYPES, GAME_TYPES, LOOKUP_STATUSES, PRIORITIES, RECOMMEND, TARGETS } from "@gt/core/server";
import type { AppEnv } from "../http/context.ts";
import { errorResponses } from "../http/schemas.ts";
import { SHEET_TABS, SPECS, type FieldSpec, type SheetTab } from "./sheet.ts";

const TAG = "Data";

/** One realistic example row per tab, keyed by SPECS field name. */
const EXAMPLES: Record<SheetTab, Record<string, string | number>> = {
  Backlog: {
    title: "Example Quest", releaseYear: 2023, playedBefore: "No", owned: "Yes", type: "Game", platform: "PC", genre: "Action RPG",
    hltbMainMin: "23h 50m", hltbExtraMin: "35h 10m", hltbCompletionistMin: "60h", priority: "Medium", added: "2026-01-15",
    notes: "Example row. Delete it before importing.", finishedFlag: "No", backloggdUrl: "", hltbUrl: "", paid: "19.99", currency: "GBP",
  },
  "Now Playing": {
    title: "Example Racer", platform: "PC", target: "Main+Extra", started: "2026-11-02", hoursStartedAtMin: "0h", hoursPlayedMin: "12h 30m",
    hltbMainMin: "23h 50m", hltbExtraMin: "35h 10m", hltbCompletionistMin: "60h", currentArea: "Chapter 3", lastPlayed: "2026-12-10",
    notes: "Example row. Delete it before importing.", backloggdUrl: "", hltbUrl: "", paid: "", currency: "", playedWith: "Alex, Sam",
  },
  Completed: {
    title: "Sample Adventure", platform: "PC", completedOn: "2026-10-02", hoursPlayedMin: "24h 15m", hltbMainMin: "22h", hltbExtraMin: "30h",
    hltbCompletionistMin: "45h", score: 9, hundredPercent: "No", recommend: "Yes", notes: "Example row. Delete it before importing.", backloggdUrl: "", paid: "", currency: "", playedWith: "",
  },
  Achievements: {
    game: "Sample Adventure", name: "First Steps", description: "Finish the tutorial", type: "Base", status: "Unlocked",
    unlockedOn: "2026-09-20", rarityPct: "78.4%", notes: "Example row. Delete it before importing.",
  },
  Lookup: {
    name: "Example Quest 2", status: "Pending", hltbMainMin: "", hltbExtraMin: "", hltbCompletionistMin: "", matchedAs: "", matchPct: "",
    notes: "Example row. Delete it before importing.",
  },
};

/** Fixed values the importer accepts, per field (only where the field is an enum). */
const CHOICES: Record<SheetTab, Record<string, readonly string[]>> = {
  Backlog: { type: GAME_TYPES, priority: PRIORITIES },
  "Now Playing": { target: TARGETS },
  Completed: { recommend: RECOMMEND },
  Achievements: { type: ACHIEVEMENT_TYPES, status: ACHIEVEMENT_STATUSES },
  Lookup: { status: LOOKUP_STATUSES },
};

const FORMATS: Record<FieldSpec["kind"], string> = {
  title: "Text. Required, a row without it is skipped.",
  text: "Text.",
  duration: 'A time such as "23h 50m", "23:50" or a number of hours like 23.5.',
  date: "A date as yyyy-mm-dd (day/month/year also works).",
  bool: "Yes or No.",
  year: "A four-digit year.",
  int: "A whole number.",
  percent: 'A percentage such as "78.4%" or 78.4.',
  enum: "One of the listed values.",
  money: 'An amount such as 19.99 or 0 (free or a gift).',
  currency: "A three-letter code such as GBP, EUR or USD. Blank: the one you use.",
  names: "Names separated by commas.",
};

const header = (spec: FieldSpec) => spec.headers[0]!;
const REQUIRED = new Set(["title", "game", "name"]);
const isRequired = (tab: SheetTab, spec: FieldSpec) => spec.kind === "title" && REQUIRED.has(spec.field) && SPECS[tab][0] === spec;

export const TEMPLATE_CSV_FILES = {
  "backlog.csv": "Backlog",
  "now-playing.csv": "Now Playing",
  "completed.csv": "Completed",
  "achievements.csv": "Achievements",
  "lookup.csv": "Lookup",
} as const satisfies Record<string, SheetTab>;

function exampleRow(tab: SheetTab): (string | number)[] {
  return SPECS[tab].map((s) => EXAMPLES[tab][s.field] ?? "");
}

export function templateCsv(tab: SheetTab): string {
  return "﻿" + Papa.unparse([SPECS[tab].map(header), exampleRow(tab)], { newline: "\r\n" });
}

function formatNote(tab: SheetTab, spec: FieldSpec): string {
  const choices = CHOICES[tab][spec.field];
  if (spec.kind === "enum" && choices) return `One of: ${choices.join(", ")}.`;
  return FORMATS[spec.kind];
}

export async function templateXlsx(): Promise<Uint8Array> {
  const head = (v: string) => ({ value: v, fontWeight: "bold" as const, backgroundColor: "#e8eaf0" });
  const sheets = SHEET_TABS.map((tab) => ({
    sheet: tab,
    data: [SPECS[tab].map((s) => head(header(s))), exampleRow(tab).map((v) => (v === "" ? null : typeof v === "number" ? v : { value: v, type: String, format: "@" }))],
    columns: SPECS[tab].map((s) => ({ width: Math.max(14, header(s).length + 4, s.field === "notes" ? 36 : 0) })),
    stickyRowsCount: 1,
  }));

  const how: unknown[][] = [
    [{ value: "How to use this template", fontWeight: "bold", fontSize: 14 }],
    ["Fill in the sheets you need, delete the example rows, then import the file from Settings, Data, Import."],
    ["Sheets you leave empty or delete are skipped. Columns can be in any order, and extra columns are ignored."],
    ["Only the first column of each sheet (the game name) is required. Everything else can stay blank."],
  ];
  for (const tab of SHEET_TABS) {
    how.push([null], [{ value: tab, fontWeight: "bold", fontSize: 12 }]);
    how.push(["Column", "Required", "What to enter", "Other names it accepts"].map((v) => head(v)));
    for (const spec of SPECS[tab]) {
      how.push([header(spec), isRequired(tab, spec) ? "Yes" : "No", formatNote(tab, spec), spec.headers.slice(1).join(", ")].map((v) => (v === "" ? null : v)));
    }
  }

  const buf = await writeXlsxFile([{ sheet: "Instructions", data: how as never, columns: [{ width: 24 }, { width: 10 }, { width: 62 }, { width: 70 }] }, ...(sheets as never[])]).toBuffer();
  return new Uint8Array(buf);
}

export function registerImportTemplateRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/import/template.xlsx",
      tags: [TAG],
      summary: "Download the spreadsheet import template",
      description:
        "An .xlsx with an \"Instructions\" sheet and one sheet per importable tab (Backlog, Now Playing, Completed, Achievements, Lookup), " +
        "each with the column headers the importer expects and one example row. Import it with POST /api/import/sheet.",
      responses: {
        200: { description: "The template (sent as a download)", content: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { schema: { type: "string", format: "binary" } } } },
        401: errorResponses[401],
      },
    }),
    async (c) =>
      c.body((await templateXlsx()) as unknown as ArrayBuffer, 200, {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": 'attachment; filename="game-tracker-import-template.xlsx"',
      }) as never,
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/import/template/{file}",
      tags: [TAG],
      summary: "Download one tab's CSV import template",
      description: "The header row and one example row for a single tab, as UTF-8 CSV with a byte order mark. `file` is one of `backlog.csv`, `now-playing.csv`, `completed.csv`, `achievements.csv`, `lookup.csv`.",
      request: { params: z.object({ file: z.enum(Object.keys(TEMPLATE_CSV_FILES) as [keyof typeof TEMPLATE_CSV_FILES, ...(keyof typeof TEMPLATE_CSV_FILES)[]]) }) },
      responses: {
        200: { description: "CSV file (sent as a download)", content: { "text/csv": { schema: { type: "string" } } } },
        400: errorResponses[400],
        401: errorResponses[401],
      },
    }),
    (c) => {
      const file = c.req.valid("param").file;
      return c.body(templateCsv(TEMPLATE_CSV_FILES[file]), 200, {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="game-tracker-template-${file}"`,
      }) as never;
    },
  );
}
