/**
 * Per-game "where did the art come from" report: what each source said the last time the enricher looked.
 * One small JSON file per game under DATA_DIR/art/reports/<gameId>.json (no database column).
 * Holds short fixed phrases only; never a key or an upstream URL.
 */
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export const REPORT_SOURCES = ["steam", "steamgriddb", "igdb", "wikipedia"] as const;
export type ReportSource = (typeof REPORT_SOURCES)[number];

export interface ArtReport {
  steam: string;
  steamgriddb: string;
  igdb: string;
  wikipedia: string;
  /** ISO time of the lookup. */
  checkedAt: string;
}

const dir = (dataDir: string) => path.join(dataDir, "art", "reports");

/** "blocked (HTTP 403)" style text from an error message like "en.wikipedia.org answered 403.", else "error". */
export function httpFailure(e: unknown): string {
  const m = /answered (\d{3})/.exec((e as Error)?.message ?? "");
  return m ? (m[1] === "403" || m[1] === "401" ? `blocked (HTTP ${m[1]})` : `error (HTTP ${m[1]})`) : "error";
}

export async function writeArtReport(dataDir: string, gameId: number, r: ArtReport): Promise<void> {
  await mkdir(dir(dataDir), { recursive: true });
  const final = path.join(dir(dataDir), `${gameId}.json`);
  const tmp = `${final}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(r));
  await rename(tmp, final);
}

export async function readArtReport(dataDir: string, gameId: number): Promise<ArtReport | null> {
  try {
    const raw = JSON.parse(await readFile(path.join(dir(dataDir), `${gameId}.json`), "utf8")) as Record<string, unknown>;
    const s = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string).slice(0, 80) : "not checked");
    return { steam: s("steam"), steamgriddb: s("steamgriddb"), igdb: s("igdb"), wikipedia: s("wikipedia"), checkedAt: s("checkedAt") };
  } catch {
    return null;
  }
}

export async function removeArtReport(dataDir: string, gameId: number): Promise<void> {
  await rm(path.join(dir(dataDir), `${gameId}.json`), { force: true });
}
