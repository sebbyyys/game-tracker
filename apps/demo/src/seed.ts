import { and, eq, isNull, sql } from "drizzle-orm";
import { DEFAULT_SETTINGS, planSeedImport, todayIn } from "@gt/core/server";
import type { Db } from "../../server/src/db/client.ts";
import { activity, gamePrices, games, meta, playSessions, playthroughs, pricePoints, settings } from "../../server/src/db/schema.ts";
import { applyImportPlan } from "../../server/src/import/write.ts";
import { COVER_ENTRIES } from "./covers-manifest.ts";

/** The seed's dates are written as of this day; they are moved so the demo always looks current. */
const SEED_DAY = "2026-12-15";
const SEEDED_KEY = "demo_seeded";

/**
 * The version of the seed a browser's demo database was built from (kept in the demo_meta table). When it differs from
 * this value, the worker wipes that visitor's demo and seeds it again, so they get the new data without clicking
 * "Reset demo". Bump it whenever demo-seed.json, demoExtras handling or the covers change.
 */
export const DEMO_SEED_VERSION = "2026-12-16.1";

export interface DemoExtras {
  price?: {
    store: string;
    priceMinor: number;
    regularMinor?: number;
    currency?: string;
    history?: { at: string; priceMinor: number }[];
  };
  priceTargetMinor?: number;
  protondbTier?: string;
  deckStatus?: string;
  releaseDate?: string;
  tags?: string[];
  steamPlaytimeMin?: number;
  /** A multiplayer game that never ends: marked ongoing. */
  ongoing?: boolean;
}

/** Art columns for a game with a bundled cover; artVersion is its 1-based position in the manifest (see covers.ts). */
function coverFields(title: string) {
  const i = COVER_ENTRIES.findIndex((e) => e.title === title);
  const e = COVER_ENTRIES[i];
  return e ? { steamAppId: e.appId, artStatus: "found" as const, artKinds: e.kinds, artVersion: i + 1 } : { artStatus: "not_found" as const };
}

const real = import.meta.glob("../seed/demo-seed.json", { import: "default" });
const placeholder = import.meta.glob("../seed/placeholder.json", { import: "default" });

async function loadSeed(): Promise<Record<string, unknown> & { demoExtras?: Record<string, DemoExtras> }> {
  const load = Object.values(real)[0] ?? Object.values(placeholder)[0];
  return (await load!()) as never;
}

const DAY = 86_400_000;
const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
const isoOf = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);

/** Moves every yyyy-mm-dd in the seed by `days`, except release dates that were already in the past. */
function shiftDates<T>(value: T, days: number, key = ""): T {
  if (days === 0) return value;
  if (typeof value === "string") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    if (key === "releaseDate" && value <= SEED_DAY) return value;
    return isoOf(dayNumber(value) + days) as T;
  }
  if (Array.isArray(value)) return value.map((v) => shiftDates(v, days, key)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shiftDates(v, days, k)])) as T;
  return value;
}

/**
 * First start only: imports the demo data through the real seed import, then adds what the seed format can't carry
 * (prices and their history, price targets, compatibility tiers, tags, release dates, a few weeks of play sessions).
 */
export async function seedDemoIfEmpty(db: Db, tz: string): Promise<boolean> {
  const [flag] = await db.select({ key: meta.key }).from(meta).where(eq(meta.key, SEEDED_KEY));
  if (flag) return false;
  // All or nothing: a tab closed halfway through must not leave half a demo behind.
  await db.transaction((tx) => seedAll(tx as unknown as Db, tz));
  return true;
}

async function seedAll(db: Db, tz: string): Promise<void> {
  // (Not the server's examples.ts: that file carries the owner's own example rows, which must never reach the demo.)
  await db.insert(settings).values({ id: 1, data: DEFAULT_SETTINGS }).onConflictDoNothing({ target: settings.id });

  const today = todayIn(tz);
  const days = dayNumber(today) - dayNumber(SEED_DAY);
  const file = shiftDates(await loadSeed(), days);
  const extras = (file.demoExtras ?? {}) as Record<string, DemoExtras>;

  await applyImportPlan(db, planSeedImport(file), { mode: "replace", includeSettings: true, source: "demo", label: "demo data" });

  const now = new Date();
  const rows = await db.select({ id: games.id, title: games.title }).from(games).where(isNull(games.deletedAt));
  const idOf = new Map(rows.map((r) => [r.title, r.id]));
  for (const r of rows) {
    const x = extras[r.title];
    await db
      .update(games)
      .set({
        // No art lookup in the demo: games with a bundled cover point at it (artVersion = position in the manifest), the rest get an initials tile.
        ...coverFields(r.title),
        detailsCheckedAt: now,
        compatCheckedAt: now,
        ...(x?.ongoing ? { ongoing: true } : {}),
        ...(x?.tags ? { tags: x.tags } : {}),
        ...(x?.protondbTier ? { protondbTier: x.protondbTier } : {}),
        ...(x?.deckStatus ? { deckStatus: x.deckStatus } : {}),
        ...(x?.releaseDate ? { releaseDate: x.releaseDate, releaseYear: Number(x.releaseDate.slice(0, 4)) } : {}),
        ...(x?.priceTargetMinor != null ? { priceTargetMinor: x.priceTargetMinor } : {}),
        ...(x?.steamPlaytimeMin != null ? { steamPlaytimeMin: x.steamPlaytimeMin, steamPlaytimeSyncedAt: now } : {}),
      })
      .where(eq(games.id, r.id));
  }

  for (const [title, x] of Object.entries(extras)) {
    const gameId = idOf.get(title);
    const p = x.price;
    if (!gameId || !p) continue;
    const currency = p.currency ?? "GBP";
    const regular = p.regularMinor ?? p.priceMinor;
    const cut = (price: number, reg: number) => (reg > price ? Math.round((1 - price / reg) * 100) : 0);
    const history = (p.history ?? []).slice().sort((a, b) => a.at.localeCompare(b.at));
    const lowest = Math.min(p.priceMinor, ...history.map((h) => h.priceMinor));
    await db.insert(gamePrices).values({
      gameId,
      currency,
      currentMinor: p.priceMinor,
      regularMinor: regular,
      lowestMinor: lowest,
      cutPct: cut(p.priceMinor, regular),
      store: p.store,
      source: "steam",
      checkedAt: now,
      stores: [{ store: p.store, kind: "retail", priceMinor: p.priceMinor, regularMinor: regular, cutPct: cut(p.priceMinor, regular), url: null, source: "steam" }],
    });
    for (const h of history) {
      await db.insert(pricePoints).values({
        gameId,
        store: p.store,
        kind: "retail",
        source: "steam",
        currency,
        priceMinor: h.priceMinor,
        regularMinor: regular,
        cutPct: cut(h.priceMinor, regular),
        observedAt: new Date(`${h.at}T12:00:00Z`),
      });
    }
  }

  // A few weeks of sessions for each game being played, ending on its last played day and adding up to under its total.
  const active = await db
    .select({ id: playthroughs.id, started: playthroughs.startedOn, last: playthroughs.lastPlayedOn, played: playthroughs.playedMin })
    .from(playthroughs)
    .innerJoin(games, eq(games.id, playthroughs.gameId))
    .where(and(eq(playthroughs.active, true), isNull(games.deletedAt)));
  const back = [0, 2, 3, 6, 9, 13, 17, 20];
  const mins = [90, 150, 60, 120, 45, 100, 75, 80];
  for (const pt of active) {
    if (!pt.last || pt.played <= 0) continue;
    const last = dayNumber(pt.last);
    const picked = back.map((b, i) => ({ day: last - b, min: mins[i]! })).filter((s) => !pt.started || s.day >= dayNumber(pt.started));
    const total = picked.reduce((n, s) => n + s.min, 0);
    const scale = total > 0 ? Math.min(1, (pt.played * 0.9) / total) : 0;
    for (const s of picked) {
      const minutes = Math.round((s.min * scale) / 5) * 5;
      if (minutes > 0) await db.insert(playSessions).values({ playthroughId: pt.id, playedOn: isoOf(s.day), minutes });
    }
  }

  // The activity log starts empty, so nobody can undo the whole import from it.
  await db.delete(activity).where(sql`true`);
  await db.insert(meta).values({ key: SEEDED_KEY, value: true }).onConflictDoNothing();
}
