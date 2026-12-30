/**
 * The two picture slots of a game on the server side: which file a picture address serves (your own cover or banner,
 * or the fetched art), and sorting single custom covers from before the slots into one of them.
 */
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { artOrder, shapeOf, slotForShape, ART_KINDS, type ArtKind, type ArtShape } from "@gt/core";
import type { Db } from "../db/client.ts";
import { games } from "../db/schema.ts";
import { customFile, legacyCustomArt } from "./custom-art.ts";
import { artFile } from "./enricher.ts";
import { igdbArtFile } from "./igdb-art.ts";
import { imageSize } from "./image-size.ts";
import { sgdbArtFile } from "./steamgriddb.ts";
import { wikiArtFile } from "./wikipedia.ts";

export interface ArtGameRow {
  id: number;
  steamAppId: number | null;
  customCover: string | null;
  customBanner: string | null;
}
type ArtFile = { file: string; type: string };

const previousFile = (dataDir: string) => path.join(dataDir, "art", "previous.json");

/**
 * The Steam app each game had before another was chosen, kept until the new one's art has arrived, so a download that
 * fails leaves the old pictures in place. DATA_DIR/art/previous.json, game id to app id.
 */
export async function previousApps(dataDir: string): Promise<Record<string, number>> {
  try {
    const raw = JSON.parse(await readFile(previousFile(dataDir), "utf8")) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "number")) as Record<string, number>;
  } catch {
    return {};
  }
}

export async function setPreviousApp(dataDir: string, gameId: number, appId: number | null): Promise<void> {
  const all = await previousApps(dataDir);
  if (appId == null) {
    if (!(String(gameId) in all)) return;
    delete all[String(gameId)];
  } else all[String(gameId)] = appId;
  await mkdir(path.dirname(previousFile(dataDir)), { recursive: true });
  const tmp = `${previousFile(dataDir)}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(all));
  await rename(tmp, previousFile(dataDir));
}

/**
 * Fetched art of one kind: the Steam app's, or else SteamGridDB's, IGDB's or Wikipedia's, or else what the previously
 * chosen app had (only while the new one's hasn't arrived). Works with ENRICH=off too.
 */
export async function fetchedArtFile(dataDir: string, g: Pick<ArtGameRow, "id" | "steamAppId">, kind: ArtKind): Promise<ArtFile | null> {
  if (g.steamAppId != null) {
    const f = await artFile(dataDir, g.steamAppId, kind);
    if (f) return f;
  }
  const other = (await sgdbArtFile(dataDir, g.id, kind)) ?? (await igdbArtFile(dataDir, g.id, kind)) ?? (await wikiArtFile(dataDir, g.id, kind));
  if (other) return other;
  const before = (await previousApps(dataDir))[String(g.id)];
  return before == null ? null : artFile(dataDir, before, kind);
}

export async function fetchedKinds(dataDir: string, g: Pick<ArtGameRow, "id" | "steamAppId">): Promise<ArtKind[]> {
  const out: ArtKind[] = [];
  for (const k of ART_KINDS) if (await fetchedArtFile(dataDir, g, k)) out.push(k);
  return out;
}

/** The fetched banner-shaped and cover-shaped art. A header whose size can't be read counts as neither. */
async function fetchedByShape(dataDir: string, g: Pick<ArtGameRow, "id" | "steamAppId">, first: ArtKind = "header") {
  const out: Partial<Record<ArtShape, ArtFile>> = {};
  for (const kind of first === "hero" ? (["hero", "header"] as const) : (["header", "hero"] as const)) {
    const f = await fetchedArtFile(dataDir, g, kind);
    if (!f) continue;
    // Heroes are wide by definition; headers are wide from Steam and tall from IGDB or Wikipedia.
    const size = kind === "header" ? imageSize(await readFile(f.file)) : null;
    const shape = kind === "hero" ? "wide" : size ? shapeOf(size.width, size.height) : null;
    if (shape) out[shape] ??= f;
  }
  return out;
}

export const fetchedShapes = async (dataDir: string, g: Pick<ArtGameRow, "id" | "steamAppId">) => Object.keys(await fetchedByShape(dataDir, g)).sort() as ArtShape[];

/** Your own pictures that are really on disk, and a not yet sorted single cover. */
export async function ownArt(dataDir: string, g: Omit<ArtGameRow, "steamAppId">) {
  const cover = await customFile(dataDir, g.id, g.customCover);
  const banner = await customFile(dataDir, g.id, g.customBanner);
  const legacy = g.customCover || g.customBanner ? null : await legacyCustomArt(dataDir, g.id);
  return { cover, banner, legacy, any: !!(cover || banner || legacy) };
}

/** The kinds a game offers: with a picture of your own there is always a hero and a header. */
export const kindsWithOwn = (fetched: readonly ArtKind[]): ArtKind[] => ART_KINDS.filter((k) => k !== "logo" || fetched.includes("logo"));

/**
 * The file behind GET /api/games/{id}/art/{kind}. Header and hero are wide spots: your banner, then fetched wide art,
 * then your cover. `fetched` leaves your own pictures out and asks for fetched art of that shape (else the other).
 */
export async function artFileForGame(dataDir: string, g: ArtGameRow, kind: ArtKind, fetched?: ArtShape): Promise<ArtFile | null> {
  const own = await ownArt(dataDir, g);
  if (kind === "logo" || !own.any) return fetchedArtFile(dataDir, g, kind);
  if (fetched) {
    const shapes = await fetchedByShape(dataDir, g, kind);
    return shapes[fetched] ?? shapes[fetched === "wide" ? "tall" : "wide"] ?? fetchedArtFile(dataDir, g, kind);
  }
  if (own.legacy) return own.legacy;
  const shapes = await fetchedByShape(dataDir, g, kind);
  const files = { cover: own.cover, banner: own.banner, "fetched-wide": shapes.wide, "fetched-tall": shapes.tall };
  const [best] = artOrder("wide", { cover: !!own.cover, banner: !!own.banner, fetchedWide: !!shapes.wide, fetchedTall: !!shapes.tall });
  return best ? files[best]! : null;
}

/**
 * Put one single custom cover into the slot its shape fits (wider than 1.2:1 is a banner). Only the database changes: the
 * file stays where it is. A file that is missing or can't be read leaves the game as it was.
 */
export async function sortOne(db: Db, dataDir: string, g: ArtGameRow): Promise<boolean> {
  if (g.customCover || g.customBanner) return false;
  const legacy = await legacyCustomArt(dataDir, g.id);
  if (!legacy) return false;
  const size = imageSize(await readFile(legacy.file).catch(() => new Uint8Array()));
  if (!size) return false;
  const slot = slotForShape(shapeOf(size.width, size.height));
  await db
    .update(games)
    .set({
      ...(slot === "cover" ? { customCover: legacy.name } : { customBanner: legacy.name }),
      artFetched: await fetchedShapes(dataDir, g),
      artVersion: sql`${games.artVersion} + 1`,
    })
    .where(eq(games.id, g.id));
  return true;
}

/** Sort every not yet sorted custom cover. Safe to run at each start: sorted games are left alone. Returns how many. */
export async function sortCustomArt(db: Db, dataDir: string): Promise<number> {
  const dirs = await readdir(path.join(dataDir, "art", "custom")).catch(() => [] as string[]);
  let n = 0;
  for (const name of dirs) {
    const id = /^\d{1,9}$/.test(name) ? Number(name) : 0;
    if (!id) continue;
    const [g] = await db
      .select({ id: games.id, steamAppId: games.steamAppId, customCover: games.customCover, customBanner: games.customBanner })
      .from(games)
      .where(eq(games.id, id));
    if (g && (await sortOne(db, dataDir, g).catch(() => false))) n++;
  }
  return n;
}
