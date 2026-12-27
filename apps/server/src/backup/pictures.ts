/**
 * Your own pictures in an export ZIP, and back again: pictures/games/<game id>/<file>, pictures/lists/<list id>/<file> and
 * pictures/platforms/<platform id>.png with an index.json. Only files the database refers to go in, and only pictures the
 * restored backup's own rows refer to come out. Profile pictures and fetched art aren't part of it: accounts are never in
 * a backup, and fetched art is a cache.
 */
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { asc, eq, sql } from "drizzle-orm";
import type { ActivitySource } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { games, platforms } from "../db/schema.ts";
import { fetchedKinds, fetchedShapes, kindsWithOwn } from "../enrich/art-slots.ts";
import { CUSTOM_NAME, customDir, LIST_COVER_NAME, listCoverDir, MAX_CUSTOM_BYTES, sniffCustom } from "../enrich/custom-art.ts";
import { checkPlatformPng, MAX_PLATFORM_ICON_BYTES, platformIconDir, writePlatformIcon } from "../routes/platforms.ts";
import { parseBackup, restoreBackup, type BackupFile, type ParsedBackup } from "./json.ts";
import { readBackupZip, type Zip } from "./unzip.ts";
import type { ZipEntry } from "./zip.ts";

const gameEntry = (gameId: number, name: string) => `pictures/games/${gameId}/${name}`;
const listEntry = (listId: number, name: string) => `pictures/lists/${listId}/${name}`;
const platformEntry = (file: string) => `pictures/platforms/${file}`;

export interface ExportPictures {
  entries: ZipEntry[];
  /** Pictures that go into the ZIP, and ones the database names whose file isn't on this server. */
  count: number;
  missing: number;
}

export async function exportPictures(db: Db, backup: BackupFile, dataDir: string): Promise<ExportPictures> {
  const out: ExportPictures = { entries: [], count: 0, missing: 0 };
  const add = async (name: string, file: string): Promise<boolean> => {
    const info = await stat(file).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT" || e.code === "ENOTDIR") return null;
      throw e;
    });
    if (!info?.isFile()) {
      out.missing++;
      return false;
    }
    out.entries.push({ name, size: info.size, read: () => readFile(file) });
    out.count++;
    return true;
  };

  for (const g of backup.games) {
    const id = Number(g.id);
    for (const name of new Set([g.customCover, g.customBanner])) {
      if (typeof name === "string" && CUSTOM_NAME.test(name)) await add(gameEntry(id, name), path.join(customDir(dataDir, id), name));
    }
  }
  for (const l of backup.lists) {
    const id = Number(l.id);
    const name = l.coverPath;
    if (typeof name === "string" && LIST_COVER_NAME.test(name)) await add(listEntry(id, name), path.join(listCoverDir(dataDir, id), name));
  }
  const index: Record<string, { name: string; key: string }> = {};
  for (const p of await db.select().from(platforms).orderBy(asc(platforms.id))) {
    if (!p.iconPath) continue;
    const file = `${p.id}.png`;
    if (await add(platformEntry(file), path.join(platformIconDir(dataDir), path.basename(p.iconPath)))) index[file] = { name: p.name, key: p.nameKey };
  }
  if (Object.keys(index).length > 0) out.entries.push({ name: platformEntry("index.json"), bytes: new TextEncoder().encode(JSON.stringify(index, null, 2)) });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Restore

interface Wanted {
  files: { entry: string; dir: string; name: string; gameId: number | null }[];
  /** `entry` is null when the ZIP has no good icon for that platform. */
  icons: { name: string; key: string; entry: string | null }[];
  /** Pictures the backup names that the ZIP doesn't have, or has as something else. */
  skipped: number;
}

/** Which file in the ZIP's icon folder belongs to which platform. */
function iconIndex(zip: Zip, prefix: string): Map<string, string> {
  const out = new Map<string, string>();
  const bytes = zip.read(prefix + platformEntry("index.json"), 1024 * 1024);
  if (!bytes) return out;
  let index: unknown;
  try {
    index = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return out;
  }
  for (const [file, row] of Object.entries(Object(index) as Record<string, unknown>)) {
    const key = (row as { key?: unknown } | null)?.key;
    if (/^\d{1,9}\.png$/.test(file) && typeof key === "string" && !out.has(key)) out.set(key, file);
  }
  return out;
}

/** Reads and checks every picture the backup's rows ask for, so damage in the ZIP shows before anything is changed. */
function checkPictures(zip: Zip, prefix: string, backup: ParsedBackup, dataDir: string): Wanted {
  const wanted: Wanted = { files: [], icons: [], skipped: 0 };
  const picture = (entry: string, dir: string, name: string, gameId: number | null) => {
    const bytes = zip.read(entry, MAX_CUSTOM_BYTES);
    if (bytes && sniffCustom(bytes) === name.slice(name.lastIndexOf(".") + 1)) wanted.files.push({ entry, dir, name, gameId });
    else wanted.skipped++;
  };
  for (const g of backup.games) {
    for (const name of new Set([g.customCover, g.customBanner])) {
      if (name) picture(prefix + gameEntry(g.id, name), customDir(dataDir, g.id), name, g.id);
    }
  }
  for (const l of backup.lists) if (l.coverPath) picture(prefix + listEntry(l.id, l.coverPath), listCoverDir(dataDir, l.id), l.coverPath, null);

  const index = iconIndex(zip, prefix);
  const seen = new Set<string>();
  for (const p of backup.platforms) {
    if (!p.hasIcon || seen.has(p.key) || !p.key || !p.name.trim() || p.key.length > 80 || p.name.length > 80) continue;
    seen.add(p.key);
    const file = index.get(p.key);
    let entry: string | null = null;
    const bytes = file ? zip.read(prefix + platformEntry(file), MAX_PLATFORM_ICON_BYTES) : null;
    if (bytes) {
      try {
        checkPlatformPng(bytes);
        entry = prefix + platformEntry(file!);
      } catch {
        // Not an icon this app can show: left out.
      }
    }
    wanted.icons.push({ name: p.name, key: p.key, entry });
  }
  return wanted;
}

/** A temporary file, then a rename, like the other picture writers. */
async function writePicture(dir: string, name: string, bytes: Uint8Array): Promise<void> {
  await mkdir(dir, { recursive: true });
  const final = path.join(dir, name);
  const tmp = `${final}.${process.pid}.tmp`;
  try {
    await writeFile(tmp, bytes);
    await rename(tmp, final);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

/** Writes the checked pictures. Never throws: the data is restored by now, so a picture that fails is only counted. */
async function writePictures(db: Db, dataDir: string, zip: Zip, wanted: Wanted, versions: (gameId: number) => number) {
  const count = { restored: 0, skipped: wanted.skipped };
  const failed = (e: unknown) => {
    count.skipped++;
    console.error(`restore: a picture couldn't be written: ${(e as Error).message}`);
  };
  const changed = new Set<number>();
  for (const f of wanted.files) {
    try {
      await writePicture(f.dir, f.name, zip.read(f.entry, MAX_CUSTOM_BYTES)!);
      count.restored++;
      if (f.gameId != null) changed.add(f.gameId);
    } catch (e) {
      failed(e);
    }
  }

  // Icons only fill gaps: a platform that has one on this server keeps it.
  for (const icon of wanted.icons) {
    try {
      const [row] = await db.select().from(platforms).where(eq(platforms.nameKey, icon.key));
      const has = row?.iconPath && (await stat(path.join(platformIconDir(dataDir), path.basename(row.iconPath))).then((s) => s.isFile(), () => false));
      if (has) continue;
      if (!icon.entry) {
        count.skipped++;
        continue;
      }
      const { id, file } = await writePlatformIcon(db, dataDir, icon.name, icon.key, zip.read(icon.entry, MAX_PLATFORM_ICON_BYTES)!);
      await db.update(platforms).set({ iconPath: file, updatedAt: new Date() }).where(eq(platforms.id, id));
      count.restored++;
    } catch (e) {
      failed(e);
    }
  }

  // Offer the pictures right away (also with ENRICH=off), under an address the browser hasn't cached another picture for.
  for (const id of changed) {
    try {
      const [g] = await db.select({ id: games.id, steamAppId: games.steamAppId }).from(games).where(eq(games.id, id));
      if (!g) continue;
      await db
        .update(games)
        .set({
          // Back in the art lookup's queue, which drops the result of a lookup that started before the files were there.
          artStatus: null,
          artKinds: kindsWithOwn(await fetchedKinds(dataDir, g).catch(() => [])),
          artFetched: await fetchedShapes(dataDir, g).catch(() => []),
          artVersion: versions(id) + 1,
          updatedAt: sql`${games.updatedAt}`,
        })
        .where(eq(games.id, id));
    } catch (e) {
      console.error(`restore: game ${id}'s pictures may only show after Fetch art: ${(e as Error).message}`);
    }
  }
  return count;
}

/**
 * Restores an export ZIP: the whole ZIP is read and checked, then the backup inside is restored like a .json, and only
 * once that has committed are the pictures written.
 */
export async function restoreZip(db: Db, dataDir: string, bytes: Uint8Array, label: string, source: ActivitySource) {
  const { zip, prefix, json } = readBackupZip(bytes, label);
  const backup = parseBackup(json);
  // An export from before it held pictures has no folder, and nothing is expected from it.
  const wanted = zip.names().some((n) => n.startsWith(`${prefix}pictures/`)) ? checkPictures(zip, prefix, backup, dataDir) : { files: [], icons: [], skipped: 0 };

  // Each game's art version, the higher of the one in the backup and the one this server had under that id.
  const versions = new Map<number, number>();
  const seen = (id: unknown, v: unknown) => {
    if (typeof id === "number" && Number.isInteger(v)) versions.set(id, Math.max(versions.get(id) ?? 0, Math.min(v as number, 2_000_000_000)));
  };
  for (const g of (json as { games: { id?: unknown; artVersion?: unknown }[] }).games) seen(g.id, g.artVersion);
  for (const g of await db.select({ id: games.id, artVersion: games.artVersion }).from(games)) seen(g.id, g.artVersion);

  const restored = await restoreBackup(db, json, source);
  const pictures = await writePictures(db, dataDir, zip, wanted, (id) => versions.get(id) ?? 0);
  return { ...restored, result: { ...restored.result, pictures } };
}
