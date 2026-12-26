/**
 * Your own pictures in an export ZIP: pictures/games/<game id>/<file>, pictures/lists/<list id>/<file> and
 * pictures/platforms/<platform id>.png with an index.json. Only files the database refers to go in. Profile pictures and
 * fetched art don't: accounts are never in a backup, and fetched art is a cache.
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { asc } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { platforms } from "../db/schema.ts";
import { CUSTOM_NAME, customDir, LIST_COVER_NAME, listCoverDir } from "../enrich/custom-art.ts";
import { platformIconDir } from "../routes/platforms.ts";
import type { BackupFile } from "./json.ts";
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
