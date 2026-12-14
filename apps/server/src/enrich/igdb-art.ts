/**
 * IGDB fallback for games neither Steam nor SteamGridDB has (GTA VI, old or console-only games).
 * The IgdbClient (shared with the wishlist) does the API calls; only a title or an IGDB id leaves the server.
 * Pictures are downloaded server-side from images.igdb.com into DATA_DIR/art/igdb/<igdbId>/{hero,header}.* and a
 * game is linked to its IGDB game through art/igdb/index.json (no database column, same as SteamGridDB).
 * hero = the largest artwork (else screenshot) at t_1080p; header = the cover at t_720p (t_cover_big if that is missing).
 */
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ArtKind } from "@gt/core";
import { isDlcType, type IgdbClient, type IgdbImage } from "../wishlist/igdb.ts";
import { expandAbbreviations, pickBest, plainQuery, type Candidate } from "./match.ts";
import { fetchImage, type ArtImage, type HttpClient } from "./sources.ts";

const IMAGES = "https://images.igdb.com/igdb/image/upload";
const EXTS = ["jpg", "png", "webp"] as const;
const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

export interface IgdbMatch {
  igdbId: number;
  title: string;
  coverImageId: string | null;
}

/**
 * The IGDB game for a title, or null. Same title rules as Steam (exact, edition, lone subtitle), "GTA" expanded, DLC
 * only for DLC rows, and a release year more than one year off is never accepted. A near miss gives null.
 */
export async function findIgdbGame(igdb: IgdbClient, title: string, year: number | null, opts: { isDlc?: boolean } = {}): Promise<IgdbMatch | null> {
  const wanted = expandAbbreviations(title);
  const queries = [...new Set([wanted, plainQuery(wanted)].filter((q): q is string => !!q))];
  for (const q of queries) {
    const found = await igdb.search(q, 10);
    const candidates: Candidate<IgdbMatch>[] = found
      .filter((g) => opts.isDlc || !isDlcType(g.gameType))
      .map((g) => ({ item: { igdbId: g.igdbId, title: g.title, coverImageId: g.coverImageId }, title: g.title, year: g.year }));
    const best = pickBest(wanted, year, candidates, { baseEdition: !opts.isDlc });
    if (!best) continue;
    if (year != null && best.year != null && Math.abs(best.year - year) > 1) continue;
    return best.item;
  }
  return null;
}

const safeId = (id: string | null | undefined): id is string => !!id && /^[A-Za-z0-9_-]+$/.test(id);

function largest(list: IgdbImage[]): string | null {
  const best = [...list].filter((i) => safeId(i.imageId)).sort((a, b) => b.width * b.height - a.width * a.height)[0];
  return best?.imageId ?? null;
}

/** Download art of one kind for an IGDB game; null when it has none. coverImageId is looked up when not given. */
export async function downloadIgdbArt(http: HttpClient, igdb: IgdbClient, igdbId: number, kind: ArtKind, coverImageId?: string | null): Promise<ArtImage | null> {
  if (kind === "hero") {
    const id = largest(await igdb.artworkInfo(igdbId)) ?? largest(await igdb.screenshotInfo(igdbId));
    return id ? fetchImage(http, `${IMAGES}/t_1080p/${id}.jpg`) : null;
  }
  if (kind === "header") {
    const id = coverImageId !== undefined ? coverImageId : ((await igdb.byId(igdbId))?.coverImageId ?? null);
    if (!safeId(id)) return null;
    return (await fetchImage(http, `${IMAGES}/t_720p/${id}.jpg`)) ?? fetchImage(http, `${IMAGES}/t_cover_big/${id}.jpg`);
  }
  return null; // IGDB has no logos
}

// --- storage ----------------------------------------------------------------------------------------------------

export function igdbRoot(dataDir: string): string {
  return path.join(dataDir, "art", "igdb");
}

async function readIndex(dataDir: string): Promise<Record<string, number>> {
  try {
    const raw = JSON.parse(await readFile(path.join(igdbRoot(dataDir), "index.json"), "utf8")) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "number")) as Record<string, number>;
  } catch {
    return {};
  }
}

/** Link a game to its IGDB game (null removes the link). */
export async function setIgdbLink(dataDir: string, gameId: number, igdbId: number | null): Promise<void> {
  const idx = await readIndex(dataDir);
  if (igdbId == null) {
    if (!(String(gameId) in idx)) return; // nothing to change, and no folder created when IGDB is never used
    delete idx[String(gameId)];
  } else idx[String(gameId)] = igdbId;
  await mkdir(igdbRoot(dataDir), { recursive: true });
  const final = path.join(igdbRoot(dataDir), "index.json");
  const tmp = `${final}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(idx));
  await rename(tmp, final);
}

export async function igdbIdFor(dataDir: string, gameId: number): Promise<number | null> {
  return (await readIndex(dataDir))[String(gameId)] ?? null;
}

export async function writeIgdbArt(dataDir: string, igdbId: number, kind: ArtKind, img: ArtImage): Promise<void> {
  const dir = path.join(igdbRoot(dataDir), String(igdbId));
  await mkdir(dir, { recursive: true });
  for (const ext of EXTS) if (ext !== img.ext) await rm(path.join(dir, `${kind}.${ext}`), { force: true });
  const final = path.join(dir, `${kind}.${img.ext}`);
  const tmp = `${final}.${process.pid}.tmp`;
  await writeFile(tmp, img.bytes);
  await rename(tmp, final);
}

/** Path and content type of cached IGDB art for a game, or null. */
export async function igdbArtFile(dataDir: string, gameId: number, kind: ArtKind): Promise<{ file: string; type: string } | null> {
  const igdbId = await igdbIdFor(dataDir, gameId);
  if (igdbId == null) return null;
  for (const ext of EXTS) {
    const file = path.join(igdbRoot(dataDir), String(igdbId), `${kind}.${ext}`);
    try {
      await access(file);
      return { file, type: TYPES[ext]! };
    } catch {
      /* next */
    }
  }
  return null;
}
