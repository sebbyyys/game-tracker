import { readdir, readFile, stat, unlink } from "node:fs/promises";
import { basename, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { planSeedImport, type ImportPlan } from "@gt/core/server";
import { exportZip } from "../backup/export.ts";
import { exportBackup, restoreBackup } from "../backup/json.ts";
import { restoreZip } from "../backup/pictures.ts";
import { looksLikeZip, MAX_BACKUP_JSON_BYTES } from "../backup/unzip.ts";
import { latestBackupFile, listBackupChecks, runBackupCheck } from "../backup/verify.ts";
import { backupFileDate, BACKUP_FILE_RE, RESET_BACKUP_RE, resetBackupFileName, writeBackupAs } from "../backup/scheduler.ts";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { apiError } from "../http/errors.ts";
import { errorResponses, json, mutation } from "../http/schemas.ts";
import { parseSheetExport, SheetImportError, type SheetExportFile, type SheetParseResult } from "../import/sheet.ts";
import { applyImportPlan, type ImportMode } from "../import/write.ts";
import { resetAllData, resetCounts, ValidationError } from "../services/index.ts";

const TAG = "Data";

// ---------------------------------------------------------------------------------------------------------------
// Schemas

const RestoreCountsModel = z
  .object({
    games: z.number().int(),
    playthroughs: z.number().int(),
    playSessions: z.number().int(),
    completions: z.number().int(),
    achievements: z.number().int(),
    lookupItems: z.number().int(),
    gamePrices: z.number().int(),
    pricePoints: z.number().int(),
    runNotes: z.number().int(),
    lists: z.number().int(),
    listItems: z.number().int(),
    pictures: z
      .object({ restored: z.number().int(), skipped: z.number().int() })
      .openapi({ description: "Your own pictures from an export ZIP: written, and left out (missing, not a picture, or not writable). Both 0 for a .json backup." }),
  })
  .openapi("RestoreCounts");

const Rows = z.array(z.record(z.string(), z.unknown()));
const BackupFileModel = z
  .object({
    format: z.literal("game-tracker-backup"),
    version: z.literal(1),
    exportedAt: z.string(),
    settings: z.unknown().openapi({ description: "The settings object (see GET /api/settings)." }),
    games: Rows,
    playthroughs: Rows,
    playSessions: Rows,
    completions: Rows,
    achievements: Rows,
    lookupItems: Rows,
    gamePrices: Rows.optional().openapi({ description: "Wishlist prices (absent in older backups)." }),
    pricePoints: Rows.optional().openapi({ description: "Price history (absent in older backups)." }),
    runNotes: Rows.optional().openapi({ description: "Run notes and Area history (absent in older backups)." }),
    lists: Rows.optional().openapi({ description: "Your own lists (absent in older backups)." }),
    listItems: Rows.optional().openapi({ description: "The games on them (absent in older backups)." }),
  })
  .openapi("BackupFile", { description: "Full export. Ids are kept; dates are yyyy-mm-dd, timestamps ISO strings." });

const ResetBody = z.object({ confirm: z.literal("DELETE") }).openapi("ResetBody", { description: 'Must be exactly {"confirm":"DELETE"}.' });
const ResetDeletedModel = z
  .object({
    games: z.number().int(),
    completions: z.number().int(),
    achievements: z.number().int(),
    lookupItems: z.number().int(),
    playthroughs: z.number().int(),
    playSessions: z.number().int(),
    runNotes: z.number().int(),
    lists: z.number().int(),
    listItems: z.number().int(),
    suggestions: z.number().int(),
    notifications: z.number().int(),
    gamePrices: z.number().int(),
    pricePoints: z.number().int(),
    activity: z.number().int(),
  })
  .openapi("ResetDeleted");

const NearDuplicate = z.object({ a: z.string(), b: z.string() });

const ImportPlanSummaryModel = z
  .object({
    dryRun: z.literal(true),
    counts: z.object({
      backlog: z.number().int(),
      playing: z.number().int(),
      completed: z.number().int(),
      achievements: z.number().int(),
      lookup: z.number().int(),
    }),
    hasSettings: z.boolean().openapi({ description: "The file carries settings (imported only with settings=true)." }),
    warnings: z.array(z.string()),
    nearDuplicates: z.array(NearDuplicate).openapi({ description: "Titles that look like the same game but are kept separate." }),
  })
  .openapi("ImportPlanSummary", { description: "What an import would do (dryRun=true); nothing is written." });

const ImportResultModel = z
  .object({
    dryRun: z.literal(false),
    mode: z.enum(["merge", "replace"]),
    created: z.object({
      games: z.number().int(),
      playthroughs: z.number().int(),
      completions: z.number().int(),
      achievements: z.number().int(),
      lookup: z.number().int(),
    }),
    updated: z.object({ games: z.number().int() }),
    skipped: z.array(z.string()),
    warnings: z.array(z.string()),
    nearDuplicates: z.array(NearDuplicate),
    counts: z
      .object({ backlog: z.number().int(), playing: z.number().int(), completed: z.number().int() })
      .openapi({ description: "Games per status in the library after the import." }),
    settingsWritten: z.boolean(),
  })
  .openapi("ImportResult");

const SheetNotes = {
  tabs: z.array(z.string()).openapi({ description: "Tabs that were found and read." }),
  ignoredColumns: z.record(z.string(), z.array(z.string())).openapi({ description: "Per tab: columns the importer doesn't use (computed or unknown)." }),
  rowWarnings: z.array(z.string()).openapi({ description: "Skipped rows and unreadable values." }),
};

const SheetImportResponse = z.union([
  ImportPlanSummaryModel.extend(SheetNotes).openapi("SheetImportPlanSummary"),
  ImportResultModel.extend(SheetNotes).openapi("SheetImportResult"),
]);

const BackupFileInfo = z
  .object({
    name: z.string().openapi({ example: "game-tracker-2026-12-12.json.gz" }),
    date: z.string().openapi({ example: "2026-12-12", format: "date" }),
    size: z.number().int().openapi({ description: "Bytes" }),
  })
  .openapi("BackupFileInfo");

const BackupCheckModel = z
  .object({
    id: z.number().int(),
    file: z.string().openapi({ example: "game-tracker-2026-12-12.json.gz" }),
    checkedAt: z.string(),
    ok: z.boolean(),
    status: z.enum(["passed", "failed", "skipped"]),
    detail: z.string(),
  })
  .openapi("BackupCheck");

const boolParam = (name: string, description: string) =>
  z
    .enum(["true", "false"])
    .optional()
    .openapi({ param: { name, in: "query" }, description: `${description} Default false.` });

const modeParam = z
  .enum(["merge", "replace"])
  .default("merge")
  .openapi({
    param: { name: "mode", in: "query" },
    description: "merge (default): add what's missing and fill empty fields, never overwrite. replace: delete all games and lookup items first.",
  });

const fileSchema = { type: "string", format: "binary" } as const;
const JSON_OR_FILE = (description: string, field = "file") => ({
  required: true,
  description,
  content: {
    "application/json": { schema: { type: "object" as const, additionalProperties: true } },
    "multipart/form-data": { schema: { type: "object" as const, properties: { [field]: fileSchema }, required: [field] } },
  },
});

// ---------------------------------------------------------------------------------------------------------------
// Upload helpers

const isMultipart = (c: Context) => (c.req.header("content-type") ?? "").toLowerCase().startsWith("multipart/form-data");

/** All uploaded files in the given multipart fields. */
async function uploadedFiles(c: Context, fields: string[]): Promise<SheetExportFile[]> {
  const body = await c.req.parseBody({ all: true });
  const out: SheetExportFile[] = [];
  for (const field of fields) {
    const v = body[field];
    for (const item of Array.isArray(v) ? v : v === undefined ? [] : [v]) {
      if (typeof item === "string") continue;
      out.push({ name: item.name || field, data: new Uint8Array(await item.arrayBuffer()) });
    }
  }
  return out;
}

/** The file in multipart field `file`. */
async function namedUpload(c: Context): Promise<SheetExportFile> {
  const [file] = await uploadedFiles(c, ["file"]);
  if (!file) throw new ValidationError('Attach the file in a form field named "file".');
  return file;
}

/** The JSON in an uploaded file, which may be gzipped. */
function parseUpload(file: SheetExportFile): { json: unknown; label: string } {
  let bytes = file.data;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      bytes = new Uint8Array(gunzipSync(bytes, { maxOutputLength: MAX_BACKUP_JSON_BYTES }));
    } catch {
      throw new ValidationError(`"${file.name}" looks gzipped but couldn't be unpacked, or it unpacks to more than 256 MB.`);
    }
  }
  try {
    return { json: JSON.parse(new TextDecoder().decode(bytes)), label: file.name };
  } catch {
    throw new ValidationError(`"${file.name}" isn't a valid JSON file.`);
  }
}

/** JSON body, or the JSON (optionally gzipped) file in multipart field `file`. */
async function jsonUpload(c: Context): Promise<{ json: unknown; label: string }> {
  if (!isMultipart(c)) {
    if (!(c.req.header("content-type") ?? "").toLowerCase().startsWith("application/json")) {
      throw new HTTPException(415);
    }
    return { json: await c.req.json(), label: "uploaded data" };
  }
  return parseUpload(await namedUpload(c));
}

const planSummary = (plan: ImportPlan) => ({
  dryRun: true as const,
  counts: plan.counts,
  hasSettings: plan.settings !== null,
  warnings: plan.warnings,
  nearDuplicates: plan.nearDuplicates,
});

const sheetNotes = (p: SheetParseResult) => ({
  tabs: p.tabs,
  ignoredColumns: Object.fromEntries(Object.entries(p.ignoredColumns).filter(([, cols]) => cols && cols.length > 0)) as Record<string, string[]>,
  rowWarnings: p.rowWarnings,
});

const backupDir = (c: Context<AppEnv>) => join(c.get("deps").env.DATA_DIR, "backups");

// ---------------------------------------------------------------------------------------------------------------

export function registerDataRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/backup",
      tags: [TAG],
      summary: "Download a full backup",
      description:
        "Everything (games, playthroughs, sessions, run notes, completions, achievements, lookup items, settings) as one JSON file, " +
        "served as a download named `game-tracker-backup-YYYY-MM-DD.json`. Restore it with POST /api/restore.",
      responses: {
        200: json(BackupFileModel, "Backup file (sent as a download)"),
        401: errorResponses[401],
      },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const data = await exportBackup(db);
      return c.json(data, 200, { "content-disposition": `attachment; filename="game-tracker-backup-${today()}.json"` });
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/export.zip",
      tags: [TAG],
      summary: "Back up everything",
      description:
        "A ZIP with one CSV file per section (games, runs, play sessions, completions, achievements, wishlist, run notes, lists), " +
        "the full JSON backup, your own pictures (covers, banners, list covers and platform icons, in `pictures/`) and a README, " +
        "served as a download named `game-tracker-export-YYYY-MM-DD.zip`. Restore it as it is with POST /api/restore. " +
        "Accounts, profile pictures, sign-ins, API keys, tokens, notification addresses and fetched art are never included.",
      responses: {
        200: { description: "ZIP file (sent as a download)", content: { "application/zip": { schema: fileSchema } } },
        400: errorResponses[400],
        401: errorResponses[401],
      },
    }),
    async (c) => {
      const { db, env, today } = c.get("deps");
      const day = today();
      return new Response(await exportZip(db, { today: day, timeZone: env.TZ, dataDir: env.DATA_DIR }), {
        status: 200,
        headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="game-tracker-export-${day}.zip"` },
      });
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/restore",
      tags: [TAG],
      summary: "Restore a backup (replaces all data)",
      description:
        "Replaces all games, lookup items, settings and the activity log with the backup's contents. Send the backup as the JSON body, " +
        "or upload it as multipart field `file` (`.json`, a daily `.json.gz` backup, or the ZIP from GET /api/export.zip). Returns how many rows of each kind were restored. " +
        "A ZIP also brings back your own pictures, written after the data is restored; `pictures` counts those restored and those left out. " +
        "Uploads here can be up to 300 MB. " +
        "Accounts are never touched: a backup lists them (username, display name) for reference only, without passwords, avatars or sessions. A restore can't be undone, so download a backup first.",
      request: { body: JSON_OR_FILE("A backup from GET /api/backup, a daily backup file or an export ZIP.") },
      responses: { 200: json(mutation(RestoreCountsModel)), 400: errorResponses[400], 401: errorResponses[401] },
    }),
    async (c) => {
      const { db, env } = c.get("deps");
      const source = sourceOf(c.get("auth"));
      let data: unknown;
      if (isMultipart(c)) {
        const file = await namedUpload(c);
        if (looksLikeZip(file.data)) return c.json(await restoreZip(db, env.DATA_DIR, file.data, file.name, source), 200);
        data = parseUpload(file).json;
      } else data = (await jsonUpload(c)).json;
      const restored = await restoreBackup(db, data, source);
      return c.json({ ...restored, result: { ...restored.result, pictures: { restored: 0, skipped: 0 } } }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/import/seed",
      tags: [TAG],
      summary: "Import a seed-data.json export",
      description:
        "Imports the spreadsheet export format (seed-data.json) sent as the JSON body or as multipart field `file`. " +
        "With `dryRun=true` nothing is written; the response lists what would be imported, warnings and possible duplicates.",
      request: {
        query: z.object({
          mode: modeParam,
          settings: boolParam("settings", "Also import the settings stored in the file."),
          dryRun: boolParam("dryRun", "Only report what would be imported."),
        }),
        body: JSON_OR_FILE("The seed-data.json content."),
      },
      responses: {
        200: json(z.union([ImportPlanSummaryModel, ImportResultModel])),
        400: errorResponses[400],
        401: errorResponses[401],
      },
    }),
    async (c) => {
      const q = c.req.valid("query");
      const { json: data, label } = await jsonUpload(c);
      const plan = planSeedImport(data);
      if (q.dryRun === "true") return c.json(planSummary(plan), 200);
      const result = await applyImportPlan(c.get("deps").db, plan, {
        mode: q.mode as ImportMode,
        includeSettings: q.settings === "true",
        source: sourceOf(c.get("auth")),
        label,
      });
      return c.json({ dryRun: false as const, ...result }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/import/sheet",
      tags: [TAG],
      summary: "Import a Google Sheets export (.xlsx or .csv)",
      description:
        "Upload one `.xlsx` (all tabs) or one `.csv` per tab (named after the tab, e.g. `Game Tracker - Backlog.csv`) in multipart field `files`. " +
        "Columns are matched by header name; unused columns are listed in `ignoredColumns`, unreadable cells in `rowWarnings`. " +
        "With `dryRun=true` nothing is written.",
      request: {
        query: z.object({ mode: modeParam, dryRun: boolParam("dryRun", "Only report what would be imported.") }),
        body: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: { type: "object", properties: { files: { type: "array", items: fileSchema } }, required: ["files"] },
            },
          },
        },
      },
      responses: { 200: json(SheetImportResponse), 400: errorResponses[400], 401: errorResponses[401] },
    }),
    async (c) => {
      const q = c.req.valid("query");
      if (!isMultipart(c)) return c.json(apiError("validation", 'Upload the spreadsheet as multipart/form-data in a field named "files".'), 400);
      const files = await uploadedFiles(c, ["files", "file"]);
      if (files.length === 0) return c.json(apiError("validation", 'Attach one .xlsx file or the .csv files in a form field named "files".'), 400);
      let parsed: SheetParseResult;
      try {
        parsed = await parseSheetExport(files);
      } catch (e) {
        if (e instanceof SheetImportError) throw new ValidationError(e.message);
        throw new ValidationError(`The spreadsheet couldn't be read: ${(e as Error).message}`);
      }
      const plan = planSeedImport(parsed.seed);
      const notes = sheetNotes(parsed);
      if (q.dryRun === "true") return c.json({ ...planSummary(plan), ...notes }, 200);
      const result = await applyImportPlan(c.get("deps").db, plan, {
        mode: q.mode as ImportMode,
        source: sourceOf(c.get("auth")),
        label: files.length === 1 ? files[0]!.name : `${files.length} CSV files`,
      });
      return c.json({ dryRun: false as const, ...result, ...notes }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/backups",
      tags: [TAG],
      summary: "List the backup files",
      description: "Gzipped daily backups and the safety backups saved by Start fresh, in the data folder (`DATA_DIR/backups`), newest first.",
      responses: { 200: json(z.object({ items: z.array(BackupFileInfo) })), 401: errorResponses[401] },
    }),
    async (c) => {
      const dir = backupDir(c);
      let names: string[];
      try {
        names = await readdir(dir);
      } catch {
        return c.json({ items: [] }, 200);
      }
      const items = [];
      for (const name of names.filter((n) => backupFileDate(n) !== null).sort().reverse()) {
        const s = await stat(join(dir, name)).catch(() => null);
        if (s?.isFile()) items.push({ name, date: backupFileDate(name)!, size: s.size });
      }
      return c.json({ items }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/backups/run",
      tags: [TAG],
      summary: "Write today's backup file now",
      description: "Writes (or overwrites) today's gzipped backup in the data folder and prunes old ones, like the nightly job.",
      responses: { 200: json(z.object({ file: z.string().nullable() })), 401: errorResponses[401], 409: errorResponses[409] },
    }),
    async (c) => {
      const { backupNow } = c.get("deps");
      if (!backupNow) return c.json(apiError("conflict", "Backup files aren't set up on this server, so there's nothing to run."), 409);
      const file = await backupNow();
      return c.json({ file: file ? basename(file) : null }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/backup/checks",
      tags: [TAG],
      summary: "Restore test results",
      description: "The last 30 restore tests of backup files (nightly after the backup is written, or on request), newest first.",
      responses: { 200: json(z.object({ items: z.array(BackupCheckModel) })), 401: errorResponses[401] },
    }),
    async (c) => c.json({ items: await listBackupChecks(c.get("deps").db) }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/backup/test",
      tags: [TAG],
      summary: "Test the latest backup file",
      description:
        "Unpacks the newest daily backup, validates it like a restore does and runs the restore inside a transaction that is always rolled back, so nothing changes. " +
        "The result is kept with the other restore tests; a failure also sends a notification. A busy database gives status `skipped`.",
      responses: { 200: json(BackupCheckModel), 401: errorResponses[401], 409: errorResponses[409] },
    }),
    async (c) => {
      const { db, notifier } = c.get("deps");
      const file = await latestBackupFile(backupDir(c));
      if (!file) return c.json(apiError("conflict", "There's no backup file to test yet. Use Back up now first."), 409);
      return c.json(await runBackupCheck(db, file, { notifier }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/backups/{name}",
      tags: [TAG],
      summary: "Download a backup file",
      description: "Downloads one file listed by GET /api/backups. Restore it by uploading it to POST /api/restore.",
      request: {
        params: z.object({
          name: z.string().openapi({ param: { name: "name", in: "path" }, example: "game-tracker-2026-12-12.json.gz" }),
        }),
      },
      responses: {
        200: { description: "Gzipped backup", content: { "application/gzip": { schema: fileSchema } } },
        400: errorResponses[400],
        401: errorResponses[401],
        404: errorResponses[404],
      },
    }),
    async (c) => {
      const { name } = c.req.valid("param");
      if (backupFileDate(name) === null) {
        return c.json(apiError("validation", "That isn't a backup file name (expected game-tracker-YYYY-MM-DD.json.gz)."), 400);
      }
      let data: Buffer;
      try {
        data = await readFile(join(backupDir(c), name));
      } catch {
        return c.json(apiError("not_found", `There's no backup file named ${name}.`), 404);
      }
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: { "content-type": "application/gzip", "content-disposition": `attachment; filename="${name}"` },
      });
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/data/reset",
      tags: [TAG],
      summary: "What Start fresh would delete",
      description: "Row counts of everything POST /api/data/reset removes. Nothing is changed.",
      responses: { 200: json(ResetDeletedModel), 401: errorResponses[401] },
    }),
    async (c) => c.json(await resetCounts(c.get("deps").db), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/data/reset",
      tags: [TAG],
      summary: "Start fresh: delete every game and lookup item",
      description:
        "Send `{ \"confirm\": \"DELETE\" }`. First writes a full backup to `DATA_DIR/backups/game-tracker-before-reset-YYYYMMDD-HHMMSS.json.gz` " +
        "and checks it; if that fails nothing is deleted (500). Then, in one transaction, deletes all games and everything attached to them " +
        "(playthroughs, sessions, run notes, completions, achievements, wishlist prices, suggestions, notifications, lookup items) and the activity log. " +
        "Settings and sign-in sessions stay. This can't be undone from the activity log; restore the backup file via POST /api/restore. " +
        "Download the file with GET /api/backups/{name}.",
      request: { body: { content: { "application/json": { schema: ResetBody } }, required: true } },
      responses: {
        200: json(z.object({ result: z.object({ backupFile: z.string(), deleted: ResetDeletedModel }) })),
        400: errorResponses[400],
        401: errorResponses[401],
        500: { description: "The safety backup couldn't be saved; nothing was deleted", content: { "application/json": { schema: errorResponses[400].content["application/json"].schema } } },
      },
    }),
    async (c) => {
      const deps = c.get("deps");
      const dir = backupDir(c);
      const name = resetBackupFileName(new Date(), deps.env.TZ);
      let file: string;
      try {
        file = await (deps.resetBackupWriter ?? ((d, n) => writeBackupAs(deps.db, d, n)))(dir, name);
        const st = await stat(file);
        if (!st.isFile() || st.size === 0) throw new Error("backup file is empty");
      } catch (e) {
        await unlink(join(dir, name)).catch(() => {});
        console.error("[reset] backup failed, nothing deleted:", e);
        return c.json(apiError("internal", "The safety backup couldn't be saved, so nothing was deleted."), 500);
      }
      const deleted = await resetAllData(deps.db, sourceOf(c.get("auth")));
      return c.json({ result: { backupFile: basename(file), deleted } }, 200);
    },
  );
}
