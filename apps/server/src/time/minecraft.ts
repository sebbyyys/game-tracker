/**
 * Minecraft server play time. Reads the server's per-player stats files (world/stats/<uuid>.json) from MC_STATS_DIR and
 * reports each player's lifetime play time as a total (the source "Minecraft server"). Players' names come from
 * usercache.json when it sits in the stats folder or two folders up (the server root).
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Db } from "../db/client.ts";
import { reportTime } from "./ingest.ts";

export const MC_SOURCE = "Minecraft server";
const UUID_FILE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}\.json$/i;

/** Play time in whole minutes from one stats file's text, or null when it has none. Ticks are 20 a second. */
export function parseStatsMinutes(text: string): number | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const custom = (json as { stats?: Record<string, Record<string, unknown>> } | null)?.stats?.["minecraft:custom"];
  const ticks = custom?.["minecraft:play_time"] ?? custom?.["minecraft:play_one_minute"];
  return typeof ticks === "number" && Number.isFinite(ticks) && ticks >= 0 ? Math.floor(ticks / 20 / 60) : null;
}

export interface McPlayer {
  uuid: string;
  name: string | undefined;
  totalMin: number;
}

async function readNames(dir: string): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const p of [join(dir, "usercache.json"), join(dir, "..", "..", "usercache.json")]) {
    try {
      const list = JSON.parse(await readFile(p, "utf8")) as { uuid?: string; name?: string }[];
      for (const e of list) if (e.uuid && e.name) names.set(e.uuid.toLowerCase(), e.name);
      break;
    } catch {
      // not there: try the next place
    }
  }
  return names;
}

export async function readMinecraftStats(dir: string): Promise<McPlayer[]> {
  const names = await readNames(dir);
  const out: McPlayer[] = [];
  for (const f of await readdir(dir)) {
    if (!UUID_FILE.test(f)) continue;
    const totalMin = parseStatsMinutes(await readFile(join(dir, f), "utf8").catch(() => ""));
    if (totalMin === null) continue;
    const uuid = f.slice(0, -5).toLowerCase();
    const dashed = uuid.includes("-") ? uuid : uuid.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
    out.push({ uuid: dashed, name: names.get(dashed), totalMin });
  }
  return out;
}

/** Reads the stats folder and reports every player. Returns how many were read. */
export async function syncMinecraft(db: Db, dir: string, o: { timeZone: string; now?: () => Date; steamConfigured?: boolean }): Promise<number> {
  const players = await readMinecraftStats(dir);
  for (const p of players) {
    await reportTime(db, { now: (o.now ?? (() => new Date()))(), timeZone: o.timeZone, actor: "system", steamConfigured: o.steamConfigured ?? true }, { source: MC_SOURCE, kind: "mcserver", key: p.uuid, name: p.name ?? p.uuid, totalMin: p.totalMin });
  }
  return players.length;
}

/** Hourly read; the first one a few seconds after start. */
export function startMinecraftScheduler(o: { db: Db; dir: string; timeZone: string; steamConfigured: boolean; log: (m: string) => void }): { stop: () => void } {
  const run = () => syncMinecraft(o.db, o.dir, { timeZone: o.timeZone, steamConfigured: o.steamConfigured }).catch((e) => o.log(`Minecraft stats: ${(e as Error).message}`));
  const first = setTimeout(() => void run(), 10_000);
  const every = setInterval(() => void run(), 3_600_000);
  first.unref();
  every.unref();
  return { stop: () => (clearTimeout(first), clearInterval(every)) };
}
