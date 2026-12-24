/**
 * Restore test for backup files: unpack, validate with the same schema a restore uses, compare row counts, then run the
 * real restore inside a transaction that is always rolled back. Nothing is ever committed.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { desc, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { Db } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import type { Notifier } from "../notify/notifier.ts";
import { ValidationError } from "../services/errors.ts";
import { COUNTED_SECTIONS, parseBackup, restoreInto, sectionCounts, type SectionCounts } from "./json.ts";
import { BACKUP_FILE_RE } from "./scheduler.ts";

export const KEEP_CHECKS = 30;
export type CheckStatus = "passed" | "failed" | "skipped";
export interface CheckOutcome {
  status: CheckStatus;
  detail: string;
}
export interface BackupCheck extends CheckOutcome {
  id: number;
  file: string;
  checkedAt: string;
  ok: boolean;
}

/** Thrown on purpose at the end of the dry run so the transaction rolls back. Anything else is a real error. */
class DryRunDone extends Error {
  outcome: CheckOutcome;
  constructor(outcome: CheckOutcome) {
    super("dry run finished");
    this.outcome = outcome;
  }
}
class DryRunAbandoned extends Error {}

const SECTION_TABLES: Record<(typeof COUNTED_SECTIONS)[number], PgTable> = {
  games: schema.games,
  playthroughs: schema.playthroughs,
  playSessions: schema.playSessions,
  completions: schema.completions,
  achievements: schema.achievements,
  lookupItems: schema.lookupItems,
  gamePrices: schema.gamePrices,
  pricePoints: schema.pricePoints,
  steamWishlistItems: schema.steamWishlistItems,
  timeSources: schema.timeSources,
  timeLinks: schema.timeLinks,
  timeChoices: schema.timeChoices,
  runNotes: schema.runNotes,
  lists: schema.lists,
  listItems: schema.listItems,
};
const LABELS: Record<(typeof COUNTED_SECTIONS)[number], string> = {
  games: "games",
  playthroughs: "runs",
  playSessions: "sessions",
  completions: "completions",
  achievements: "achievements",
  lookupItems: "lookup items",
  gamePrices: "prices",
  pricePoints: "price points",
  steamWishlistItems: "Steam wishlist items",
  timeSources: "time sources",
  timeLinks: "time keys",
  timeChoices: "time source picks",
  runNotes: "run notes",
  lists: "lists",
  listItems: "list entries",
};

const failed = (detail: string): CheckOutcome => ({ status: "failed", detail });
const diff = (want: SectionCounts, got: Partial<SectionCounts>) =>
  COUNTED_SECTIONS.filter((k) => got[k] !== undefined && got[k] !== want[k]).map((k) => `${LABELS[k]}: expected ${want[k]}, found ${got[k]}`);

export interface VerifyOptions {
  /** Rows that went into the file when it was written (the live row counts at that moment). */
  expected?: SectionCounts;
  /** How long to wait for the database before skipping. Default 5000. */
  busyMs?: number;
}

/** Check one backup file. Never throws; the live data is never changed. */
export async function verifyBackupFile(db: Db, path: string, opts: VerifyOptions = {}): Promise<CheckOutcome> {
  let json: unknown;
  try {
    const raw = await readFile(path);
    let bytes: Uint8Array = raw;
    if (raw[0] === 0x1f && raw[1] === 0x8b) {
      try {
        bytes = gunzipSync(raw);
      } catch {
        return failed("The file couldn't be unpacked. It may be cut short or damaged.");
      }
    }
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return failed("The file is missing.");
    return failed("The file isn't valid JSON. It may be cut short or damaged.");
  }

  let parsed: ReturnType<typeof parseBackup>;
  try {
    parsed = parseBackup(json);
  } catch (e) {
    return failed(e instanceof ValidationError ? e.message : `The file couldn't be read: ${(e as Error).message}`);
  }

  const inFile = sectionCounts(json);
  if (opts.expected) {
    const off = diff(opts.expected, inFile);
    if (off.length) return failed(`The file doesn't hold what was backed up (${off.join("; ")}).`);
  }

  // Counts a restore of this file must produce (play sessions are counted after Steam-day merging; time sections only when present).
  const hasTime = Array.isArray((json as { timeSources?: unknown }).timeSources);
  const want: SectionCounts = { ...inFile, playSessions: parsed.playSessions.length };

  let started = false;
  let abandoned = false;
  const run = db
    .transaction(async (tx) => {
      if (abandoned) throw new DryRunAbandoned();
      started = true;
      await tx.execute(sql`set local lock_timeout = '5s'`);
      await restoreInto(tx, parsed, json, "system", false);
      const got: Partial<SectionCounts> = {};
      for (const k of COUNTED_SECTIONS) {
        if (!hasTime && (k === "timeSources" || k === "timeLinks" || k === "timeChoices")) continue;
        const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(SECTION_TABLES[k]);
        got[k] = r?.n ?? 0;
      }
      const off = diff(want, got);
      if (off.length) throw new DryRunDone(failed(`The restore produced different row counts (${off.join("; ")}).`));
      const first = parsed.games[0];
      if (first) {
        const [g] = await tx.select({ title: schema.games.title }).from(schema.games).where(sql`${schema.games.id} = ${first.id}`);
        if (g?.title !== first.title) throw new DryRunDone(failed(`After the restore, game ${first.id} didn't match the file.`));
      }
      const parts = ["games", "playthroughs", "achievements"].map((k) => `${want[k as keyof SectionCounts]} ${LABELS[k as keyof SectionCounts]}`);
      throw new DryRunDone({ status: "passed", detail: `Restored ${parts.join(", ")} in a trial run. Nothing was changed.` });
    })
    .then(
      () => failed("The trial restore didn't finish."),
      (e: unknown): CheckOutcome => {
        if (e instanceof DryRunDone) return e.outcome;
        if (e instanceof DryRunAbandoned) return { status: "skipped", detail: "Skipped: the database was busy." };
        if ((e as { code?: string; cause?: { code?: string } })?.code === "55P03" || (e as { cause?: { code?: string } })?.cause?.code === "55P03") {
          return { status: "skipped", detail: "Skipped: the database was busy." };
        }
        return failed(e instanceof ValidationError ? e.message : `The trial restore failed: ${(e as Error).message.split("\n")[0]}`);
      },
    );

  let timer: NodeJS.Timeout | undefined;
  const busy = new Promise<CheckOutcome>((resolve) => {
    timer = setTimeout(() => {
      if (started) return;
      abandoned = true;
      resolve({ status: "skipped", detail: "Skipped: the database was busy." });
    }, opts.busyMs ?? 5000);
  });
  try {
    return await Promise.race([run, busy]);
  } finally {
    clearTimeout(timer);
  }
}

const toCheck = (r: typeof schema.backupChecks.$inferSelect): BackupCheck => ({
  id: r.id,
  file: r.file,
  checkedAt: r.checkedAt.toISOString(),
  ok: r.ok,
  status: r.status as CheckStatus,
  detail: r.detail,
});

/** Newest first. */
export async function listBackupChecks(db: Db, limit = KEEP_CHECKS): Promise<BackupCheck[]> {
  const rows = await db.select().from(schema.backupChecks).orderBy(desc(schema.backupChecks.id)).limit(limit);
  return rows.map(toCheck);
}

async function recordCheck(db: Db, file: string, o: CheckOutcome): Promise<BackupCheck> {
  const [row] = await db.insert(schema.backupChecks).values({ file, ok: o.status === "passed", status: o.status, detail: o.detail }).returning();
  await db.execute(
    sql`delete from backup_checks where id not in (select id from backup_checks order by id desc limit ${KEEP_CHECKS})`,
  );
  return toCheck(row!);
}

/** Test a backup file, record the result and, when it failed, send the notification. Never throws. */
export async function runBackupCheck(db: Db, path: string, o: VerifyOptions & { notifier?: Notifier } = {}): Promise<BackupCheck> {
  const name = path.split(/[\\/]/).pop() ?? path;
  const outcome = await verifyBackupFile(db, path, o);
  const check = await recordCheck(db, name, outcome);
  if (outcome.status === "failed" && o.notifier) {
    await o.notifier.notify({ kind: "backup", title: "Backup restore test failed", body: `${name}: ${outcome.detail}`, url: "/settings#backup" });
  }
  return check;
}

/** The newest daily backup file in `dir`, or null. */
export async function latestBackupFile(dir: string): Promise<string | null> {
  const names = await readdir(dir).catch(() => [] as string[]);
  const latest = names.filter((n) => BACKUP_FILE_RE.test(n)).sort().pop();
  return latest ? join(dir, latest) : null;
}
