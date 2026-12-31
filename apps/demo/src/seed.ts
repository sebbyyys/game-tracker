import { and, eq, isNull, sql } from "drizzle-orm";
import { DEFAULT_SETTINGS, planSeedImport, todayIn, type Settings } from "@gt/core/server";
import type { Db } from "../../server/src/db/client.ts";
import { achievements, activity, completions, gamePrices, games, listItems, lists, meta, playSessions, playthroughs, pricePoints, runNotes, settings } from "../../server/src/db/schema.ts";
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
export const DEMO_SEED_VERSION = "2026-12-31.1";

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
  /** Every genre the store lists, as the details lookup would have saved them. */
  genres?: string[];
  /** Who made it, its series and Metacritic's score, as the same lookup would have saved them. */
  developers?: string[];
  series?: string[];
  criticScore?: number;
  steamPlaytimeMin?: number;
  /** A multiplayer game that never ends: marked ongoing. */
  ongoing?: boolean;
  /** Names of this game's achievements that are being gone for. */
  goingFor?: string[];
  /** Play sessions as [day, minutes]; a finished game gets a closed playthrough per completion to hold them. */
  sessions?: [string, number][];
  /** Run notes and Area history as [day, kind, text], on the same runs as the sessions of those days. */
  journal?: [string, "note" | "area", string][];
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

/** The seed as it reads when loaded on `day`: its dates moved along, so the demo always looks current. */
export async function seedAsOf(day: string) {
  return shiftDates(await loadSeed(), dayNumber(day) - dayNumber(SEED_DAY));
}

async function activePlaythrough(db: Db, gameId: number): Promise<number | null> {
  const [pt] = await db.select({ id: playthroughs.id }).from(playthroughs).where(and(eq(playthroughs.gameId, gameId), eq(playthroughs.active, true)));
  return pt?.id ?? null;
}

/** One run's share of a game's sessions and journal. */
async function fillRun(db: Db, playthroughId: number, sessions: [string, number][], journal: NonNullable<DemoExtras["journal"]>): Promise<void> {
  await db.insert(playSessions).values(sessions.map(([playedOn, minutes]) => ({ playthroughId, playedOn, minutes })));
  if (journal.length) await db.insert(runNotes).values(journal.map(([notedOn, kind, text]) => ({ playthroughId, notedOn, kind, text })));
}

/**
 * A closed run behind each of a game's completions, so its sessions have somewhere to live: a run takes those (and the notes) after the
 * completion before it, up to its own (the latest takes the rest). A replay starts with the earlier runs on its clock.
 */
async function finishedRuns(db: Db, gameId: number, sessions: [string, number][], journal: NonNullable<DemoExtras["journal"]>): Promise<void> {
  const done = (await db.select().from(completions).where(eq(completions.gameId, gameId))).sort((a, b) => a.completedOn.localeCompare(b.completedOn));
  let after = "";
  let clockStartMin = 0;
  for (const [i, c] of done.entries()) {
    const inRun = ([day]: [string, ...unknown[]]) => day > after && (i === done.length - 1 || day <= c.completedOn);
    const mine = sessions.filter(inRun);
    const playedMin = clockStartMin + (c.playedMin ?? 0);
    if (mine.length) {
      const [pt] = await db
        .insert(playthroughs)
        // The run keeps who it was played with once there is one; the completion's own names are only read without it.
        .values({ gameId, active: false, startedOn: c.startedOn, clockStartMin, playedMin, lastPlayedOn: mine.map(([day]) => day).sort().at(-1)!, playedWith: c.playedWith })
        .returning({ id: playthroughs.id });
      await db.update(completions).set({ playthroughId: pt!.id }).where(eq(completions.id, c.id));
      await fillRun(db, pt!.id, mine, journal.filter(inRun));
    }
    after = c.completedOn;
    clockStartMin = playedMin;
  }
}

/**
 * First start only: imports the demo data through the real seed import, then adds what the seed format can't carry
 * (prices and their history, price targets, compatibility tiers, tags, genre lists, developers, series and critic
 * scores, release dates, play sessions, achievement icons and targets, the pinned game).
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

  const file = await seedAsOf(todayIn(tz));
  const extras = (file.demoExtras ?? {}) as Record<string, DemoExtras>;

  await applyImportPlan(db, planSeedImport(file), { mode: "replace", includeSettings: true, source: "demo", label: "demo data" });

  const now = new Date();
  const rows = await db.select({ id: games.id, title: games.title }).from(games).where(isNull(games.deletedAt));
  const idOf = new Map(rows.map((r) => [r.title, r.id]));
  // Lists in the demo are whole, so none reads as "not loaded yet".
  const listed = new Set((await db.selectDistinct({ gameId: achievements.gameId }).from(achievements)).map((a) => a.gameId));
  for (const r of rows) {
    const x = extras[r.title];
    await db
      .update(games)
      .set({
        // No art lookup in the demo: games with a bundled cover point at it (artVersion = position in the manifest), the rest get an initials tile.
        ...coverFields(r.title),
        detailsCheckedAt: now,
        compatCheckedAt: now,
        ...(listed.has(r.id) ? { achievementsSyncedAt: now } : {}),
        ...(x?.ongoing ? { ongoing: true } : {}),
        ...(x?.tags ? { tags: x.tags } : {}),
        ...(x?.genres ? { genres: x.genres } : {}),
        ...(x?.developers ? { developers: x.developers } : {}),
        ...(x?.series ? { series: x.series } : {}),
        ...(x?.criticScore ? { criticScore: x.criticScore, criticSource: "metacritic" as const } : {}),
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
    if (history.length) {
      await db.insert(pricePoints).values(
        history.map((h) => ({
          gameId,
          store: p.store,
          kind: "retail" as const,
          source: "steam" as const,
          currency,
          priceMinor: h.priceMinor,
          regularMinor: regular,
          cutPct: cut(h.priceMinor, regular),
          observedAt: new Date(`${h.at}T12:00:00Z`),
        })),
      );
    }
  }

  for (const [title, x] of Object.entries(extras)) {
    const gameId = idOf.get(title);
    if (!gameId) continue;
    for (const name of x.goingFor ?? []) {
      await db.update(achievements).set({ target: true, targetedAt: now }).where(and(eq(achievements.gameId, gameId), eq(achievements.name, name)));
    }
    if (!x.sessions?.length) continue;
    const active = await activePlaythrough(db, gameId);
    if (active !== null) await fillRun(db, active, x.sessions, x.journal ?? []);
    else await finishedRuns(db, gameId, x.sessions, x.journal ?? []);
  }

  // Any non-empty address makes the app ask for an icon; the demo then serves its own drawing (covers.ts), never this.
  await db.update(achievements).set({ iconUrl: "demo:", iconGrayUrl: "demo:" }).where(sql`true`);

  const pinned = idOf.get(file.demoPinned as string);
  if (pinned) {
    const [row] = await db.select({ data: settings.data }).from(settings).where(eq(settings.id, 1));
    const data = row!.data as Settings;
    await db.update(settings).set({ data: { ...data, playing: { ...data.playing, pinnedGameId: pinned } } }).where(eq(settings.id, 1));
  }

  const favourites = ["Hades", "The Witcher 3: Wild Hunt", "Portal 2", "What Remains of Edith Finch", "It Takes Two"].flatMap((title) => idOf.get(title) ?? []);
  if (favourites.length) {
    const [list] = await db.insert(lists).values({ name: "All-time favourites", note: "The ones I would happily play again.", numbered: true, position: 0 }).returning();
    await db.insert(listItems).values(favourites.map((gameId, position) => ({ listId: list!.id, gameId, position })));
  }

  // The activity log starts empty, so nobody can undo the whole import from it.
  await db.delete(activity).where(sql`true`);
  await db.insert(meta).values({ key: SEEDED_KEY, value: true }).onConflictDoNothing();
}
