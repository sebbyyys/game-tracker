/**
 * Daily gzipped JSON backups: `game-tracker-YYYY-MM-DD.json.gz` in `dir`, newest `keep` kept.
 * Checks every 10 minutes (and once at start); writes when local time in `timeZone` is past `at`
 * and today's file doesn't exist yet. Never throws out of a timer.
 */
import { mkdir, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gzip as gzipCb } from "node:zlib";
import type { Db } from "../db/client.ts";
import { exportBackup, sectionCounts, type BackupFile, type SectionCounts } from "./json.ts";

const gzip = promisify(gzipCb);

export const BACKUP_FILE_RE = /^game-tracker-(\d{4}-\d{2}-\d{2})\.json\.gz$/;
/** Safety copy written by "Start fresh" just before everything is deleted: game-tracker-before-reset-YYYYMMDD-HHMMSS.json.gz. */
export const RESET_BACKUP_RE = /^game-tracker-before-reset-(\d{4})(\d{2})(\d{2})-(\d{6})\.json\.gz$/;
export const resetBackupFileName = (date: Date, timeZone: string) => {
  const c = localClock(date, timeZone);
  const hh = String(Math.floor(c.minutes / 60)).padStart(2, "0");
  const mm = String(c.minutes % 60).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  return `game-tracker-before-reset-${c.date.replaceAll("-", "")}-${hh}${mm}${ss}.json.gz`;
};
/** The yyyy-mm-dd of a daily or before-reset backup file name, or null if it isn't one. */
export function backupFileDate(name: string): string | null {
  const d = BACKUP_FILE_RE.exec(name);
  if (d) return d[1]!;
  const r = RESET_BACKUP_RE.exec(name);
  return r ? `${r[1]}-${r[2]}-${r[3]}` : null;
}
export const backupFileName = (date: string) => `game-tracker-${date}.json.gz`;
const CHECK_EVERY_MS = 10 * 60 * 1000;

export interface BackupLogger {
  info(msg: string): void;
  error(msg: string, err?: unknown): void;
}

export interface BackupSchedulerOptions {
  db: Db;
  dir: string;
  /** Number of daily files to keep. Default 14. */
  keep?: number;
  /** IANA zone used for "today" and `at`, e.g. "Europe/Warsaw". */
  timeZone: string;
  /** Local time of day (HH:MM) after which the daily backup is written. Default "03:30". */
  at?: string;
  now?: () => Date;
  log?: BackupLogger;
  /** Runs after each scheduled daily backup is written (not after "Back up now"), with the rows that went into it. Errors are logged. */
  afterBackup?: (file: string, counts: SectionCounts) => Promise<void>;
}

export interface BackupScheduler {
  stop(): void;
  /** Run the scheduled check now. Resolves to the written file path, or null if nothing was due. */
  runNow(): Promise<string | null>;
  /** Write today's backup now regardless of the time (overwrites today's file). */
  backupNow(): Promise<string>;
}

/** Local date (yyyy-mm-dd) and minutes since midnight in `timeZone`. */
export function localClock(date: Date, timeZone: string): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

function parseAt(at: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(at.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`Backup time must be HH:MM, got "${at}".`);
  return Number(m[1]) * 60 + Number(m[2]);
}

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

/** Write a gzipped backup atomically (tmp file + rename). Returns the path. */
export async function writeBackupFile(db: Db, dir: string, date: string): Promise<string> {
  return writeBackupAs(db, dir, backupFileName(date));
}

/** Same as {@link writeBackupFile} with an explicit file name. */
export async function writeBackupAs(db: Db, dir: string, fileName: string, onExport?: (b: BackupFile) => void): Promise<string> {
  await mkdir(dir, { recursive: true });
  const file = join(dir, fileName);
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  const exported = await exportBackup(db);
  onExport?.(exported);
  const data = await gzip(Buffer.from(JSON.stringify(exported)));
  try {
    await writeFile(tmp, data);
    await rename(tmp, file);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
  return file;
}

/** Delete all but the newest `keep` backup files. Returns the deleted file names. */
export async function pruneBackups(dir: string, keep: number): Promise<string[]> {
  const names = (await readdir(dir)).filter((n) => BACKUP_FILE_RE.test(n)).sort().reverse();
  const doomed = names.slice(Math.max(keep, 1));
  for (const n of doomed) await unlink(join(dir, n));
  return doomed;
}

export function startBackupScheduler(opts: BackupSchedulerOptions): BackupScheduler {
  const { db, dir, timeZone } = opts;
  const keep = opts.keep ?? 14;
  const atMin = parseAt(opts.at ?? "03:30");
  const now = opts.now ?? (() => new Date());
  const log: BackupLogger = opts.log ?? {
    info: (m) => console.log(`[backup] ${m}`),
    error: (m, e) => console.error(`[backup] ${m}`, e ?? ""),
  };
  let running: Promise<string | null> | null = null;
  let stopped = false;

  async function write(date: string, scheduled = false): Promise<string> {
    let counts: SectionCounts | null = null;
    const file = await writeBackupAs(db, dir, backupFileName(date), (b) => (counts = sectionCounts(b)));
    log.info(`Wrote ${file}`);
    const pruned = await pruneBackups(dir, keep);
    if (pruned.length) log.info(`Removed old backups: ${pruned.join(", ")}`);
    if (scheduled && counts && opts.afterBackup) {
      await opts.afterBackup(file, counts).catch((e) => log.error("The backup restore test couldn't run.", e));
    }
    return file;
  }

  async function check(): Promise<string | null> {
    const clock = localClock(now(), timeZone);
    if (clock.minutes < atMin) return null;
    if (await exists(join(dir, backupFileName(clock.date)))) return null;
    return write(clock.date, true);
  }

  /** Serialise runs so two ticks never write at once. */
  function serial(fn: () => Promise<string | null>): Promise<string | null> {
    const next = (running ?? Promise.resolve(null)).catch(() => null).then(fn);
    running = next;
    return next;
  }

  const tick = () => {
    if (stopped) return;
    serial(check).catch((e) => log.error("Daily backup failed.", e));
  };

  const first = setTimeout(tick, 0);
  first.unref();
  const interval = setInterval(tick, CHECK_EVERY_MS);
  interval.unref();

  return {
    stop() {
      stopped = true;
      clearTimeout(first);
      clearInterval(interval);
    },
    runNow: () => serial(check),
    backupNow: () => serial(() => write(localClock(now(), timeZone).date)) as Promise<string>,
  };
}
