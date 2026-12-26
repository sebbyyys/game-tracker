/**
 * Merging two games that are really one: everything of the second game (runs, completions, achievements, tags, time keys,
 * prices, the "Time comes from" pick) moves onto the first, empty fields are filled from it, and it is soft-deleted. One activity, one undo.
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { normalizeTags, similarTitleKey, tagKey, type ArtKind, type Game } from "@gt/core";
import { record, restoreOp, rowKey, toJsonRow, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { toGame } from "../db/mappers.ts";
import { kindsWithOwn } from "../enrich/art-slots.ts";
import { countingFor, noteSteamTakeover, steamSyncOn } from "../time/counting.ts";
import { inBrackets, wishlistedSince } from "./edit-words.ts";
import { ConflictError, ValidationError } from "./errors.ts";
import { requireGameRow } from "./games.ts";
import { getSettings } from "./settings.ts";

const { games, playthroughs, playSessions, completions, achievements, lookupItems, gamePrices, pricePoints, timeLinks, timeChoices, lists, listItems } = schema;

/** What a game has that a merge would move. */
export interface MergeInfo {
  runs: number;
  /** Has a run in progress (two such games can't be merged). */
  activeRun: boolean;
  sessions: number;
  completions: number;
  achievements: number;
  achievementsUnlocked: number;
  timeKeys: number;
  hasPrice: boolean;
}

const emptyInfo = (): MergeInfo => ({ runs: 0, activeRun: false, sessions: 0, completions: 0, achievements: 0, achievementsUnlocked: 0, timeKeys: 0, hasPrice: false });

/** Merge info for several games, a handful of grouped queries. */
export async function mergeInfoFor(db: Db, ids: number[]): Promise<Map<number, MergeInfo>> {
  const out = new Map<number, MergeInfo>(ids.map((id) => [id, emptyInfo()]));
  if (ids.length === 0) return out;
  const at = (id: number) => out.get(id)!;
  for (const r of await db
    .select({ id: playthroughs.gameId, n: sql<number>`count(*)::int`, active: sql<boolean>`bool_or(${playthroughs.active})` })
    .from(playthroughs)
    .where(inArray(playthroughs.gameId, ids))
    .groupBy(playthroughs.gameId)) {
    at(r.id).runs = r.n;
    at(r.id).activeRun = r.active;
  }
  for (const r of await db
    .select({ id: playthroughs.gameId, n: sql<number>`count(*)::int` })
    .from(playSessions)
    .innerJoin(playthroughs, eq(playthroughs.id, playSessions.playthroughId))
    .where(inArray(playthroughs.gameId, ids))
    .groupBy(playthroughs.gameId)) at(r.id).sessions = r.n;
  for (const r of await db
    .select({ id: completions.gameId, n: sql<number>`count(*)::int` })
    .from(completions)
    .where(inArray(completions.gameId, ids))
    .groupBy(completions.gameId)) at(r.id).completions = r.n;
  for (const r of await db
    .select({ id: achievements.gameId, n: sql<number>`count(*)::int`, u: sql<number>`count(*) filter (where ${achievements.status} = 'Unlocked')::int` })
    .from(achievements)
    .where(inArray(achievements.gameId, ids))
    .groupBy(achievements.gameId)) {
    at(r.id).achievements = r.n;
    at(r.id).achievementsUnlocked = r.u;
  }
  for (const r of await db
    .select({ id: timeLinks.gameId, n: sql<number>`count(*)::int` })
    .from(timeLinks)
    .where(inArray(timeLinks.gameId, ids))
    .groupBy(timeLinks.gameId)) if (r.id != null) at(r.id).timeKeys = r.n;
  for (const r of await db.select({ id: gamePrices.gameId }).from(gamePrices).where(inArray(gamePrices.gameId, ids))) at(r.id).hasPrice = true;
  return out;
}

export async function getMergeInfo(db: Db, id: number): Promise<MergeInfo> {
  await requireGameRow(db, id);
  return (await mergeInfoFor(db, [id])).get(id)!;
}

// ---------------------------------------------------------------------------------------------------------------
// Suggestions

export interface DuplicateSide {
  game: Game;
  info: MergeInfo;
}
export interface DuplicatePair {
  /** same: identical after ignoring case and spaces; similar: also ignoring accents and punctuation. */
  match: "same" | "similar";
  a: DuplicateSide;
  b: DuplicateSide;
}

const MAX_GROUP = 6;

/** Pairs of games that look like the same game. Never merges anything. */
export async function findDuplicates(db: Db): Promise<DuplicatePair[]> {
  const rows = await db.select().from(games).where(isNull(games.deletedAt)).orderBy(asc(games.id));
  const group = (key: (g: (typeof rows)[number]) => string) => {
    const m = new Map<string, typeof rows>();
    for (const g of rows) {
      const k = key(g);
      if (!k) continue;
      const list = m.get(k);
      if (list) list.push(g);
      else m.set(k, [g]);
    }
    return [...m.values()].filter((l) => l.length > 1);
  };
  const seen = new Set<string>();
  const pairs: { match: DuplicatePair["match"]; a: (typeof rows)[number]; b: (typeof rows)[number] }[] = [];
  const add = (match: DuplicatePair["match"], list: typeof rows) => {
    const l = list.slice(0, MAX_GROUP);
    for (let i = 0; i < l.length; i++)
      for (let j = i + 1; j < l.length; j++) {
        const key = `${l[i]!.id}:${l[j]!.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push({ match, a: l[i]!, b: l[j]! });
      }
  };
  for (const l of group((g) => g.titleKey)) add("same", l);
  for (const l of group((g) => similarTitleKey(g.title))) add("similar", l);
  if (pairs.length === 0) return [];
  const info = await mergeInfoFor(db, [...new Set(pairs.flatMap((p) => [p.a.id, p.b.id]))]);
  return pairs
    .sort((x, y) => (x.match === y.match ? x.a.title.localeCompare(y.a.title) : x.match === "same" ? -1 : 1))
    .map((p) => ({ match: p.match, a: { game: toGame(p.a), info: info.get(p.a.id)! }, b: { game: toGame(p.b), info: info.get(p.b.id)! } }));
}

// ---------------------------------------------------------------------------------------------------------------
// Merge

export interface MergeResult {
  game: Game;
  droppedTitle: string;
  moved: { runs: number; completions: number; achievements: number; achievementsMerged: number; timeKeys: number; lookupItems: number };
}

const blank = (v: unknown) => v == null || v === "";
type GameRow = typeof games.$inferSelect;
/** Columns copied from the dropped game when the kept one has nothing there. */
const FILL = [
  "releaseYear",
  "releaseDate",
  "platform",
  "genre",
  "priority",
  "hltbMainMin",
  "hltbExtraMin",
  "hltb100Min",
  "addedOn",
  "notes",
  "backloggdUrl",
  "hltbUrl",
  "coverPath",
  "igdbId",
  "protondbTier",
  "deckStatus",
  "compatCheckedAt",
] as const satisfies readonly (keyof GameRow)[];
/** Steam data travels as a set: art, play time and the app id belong together. */
const STEAM_SET = [
  "steamAppId",
  "artStatus",
  "artKinds",
  "artVersion",
  "notOnSteam",
  "steamPlaytimeMin",
  "steamLastPlayedOn",
  "steamLastPlayedAt",
  "steamPlaytimeSyncedAt",
  "achievementsSyncedAt",
  "trackAchievements",
] as const satisfies readonly (keyof GameRow)[];

/**
 * Move everything from `dropId` onto `keepId`. Refuses (409) when both have a run in progress.
 * Undoing the one activity puts every row back exactly as it was.
 */
export async function mergeGames(db: Db, keepId: number, dropId: number, source: ActivitySource, o: { steamConfigured?: boolean } = {}): Promise<Mutation<MergeResult>> {
  if (keepId === dropId) throw new ValidationError("Choose two different games to merge.");
  return db.transaction(async (tx) => {
    const [first, second] = keepId < dropId ? [keepId, dropId] : [dropId, keepId];
    const a = await requireGameRow(tx, first, true);
    const b = await requireGameRow(tx, second, true);
    const keep = a.id === keepId ? a : b;
    const drop = a.id === keepId ? b : a;
    const ops: UndoOp[] = [];
    const moved = { runs: 0, completions: 0, achievements: 0, achievementsMerged: 0, timeKeys: 0, lookupItems: 0 };

    const steamOn = steamSyncOn(await getSettings(tx), o.steamConfigured);
    const countedBefore = [...(await countingFor(tx, [keepId, dropId], steamOn)).values()];

    // Runs (their sessions follow).
    const keepRuns = await tx.select().from(playthroughs).where(eq(playthroughs.gameId, keepId));
    const dropRuns = await tx.select().from(playthroughs).where(eq(playthroughs.gameId, dropId)).orderBy(asc(playthroughs.id));
    const dropActive = dropRuns.some((r) => r.active);
    if (dropActive && keepRuns.some((r) => r.active)) {
      throw new ConflictError(`Both games have a run in progress. End one of them first (shelve, drop or complete it), then merge ${drop.title} into ${keep.title}.`);
    }
    for (const r of dropRuns) ops.push(restoreOp("playthroughs", r, { gameId: keepId }));
    if (dropRuns.length) await tx.update(playthroughs).set({ gameId: keepId }).where(eq(playthroughs.gameId, dropId));
    moved.runs = dropRuns.length;

    // Completions.
    const dropComps = await tx.select().from(completions).where(eq(completions.gameId, dropId)).orderBy(asc(completions.id));
    for (const c of dropComps) ops.push(restoreOp("completions", c, { gameId: keepId }));
    if (dropComps.length) await tx.update(completions).set({ gameId: keepId }).where(eq(completions.gameId, dropId));
    moved.completions = dropComps.length;

    // Lookup items and time keys point at the game; keep them pointing at the survivor.
    const dropLookup = await tx.select().from(lookupItems).where(eq(lookupItems.gameId, dropId)).orderBy(asc(lookupItems.id));
    for (const l of dropLookup) ops.push(restoreOp("lookupItems", l, { gameId: keepId }));
    if (dropLookup.length) await tx.update(lookupItems).set({ gameId: keepId }).where(eq(lookupItems.gameId, dropId));
    moved.lookupItems = dropLookup.length;
    const dropKeys = await tx.select().from(timeLinks).where(eq(timeLinks.gameId, dropId)).orderBy(asc(timeLinks.id));
    for (const l of dropKeys) ops.push(restoreOp("timeLinks", l, { gameId: keepId }));
    if (dropKeys.length) await tx.update(timeLinks).set({ gameId: keepId }).where(eq(timeLinks.gameId, dropId));
    moved.timeKeys = dropKeys.length;
    // The pick follows its keys, unless the kept game has one.
    const picks = await tx.select().from(timeChoices).where(inArray(timeChoices.gameId, [keepId, dropId]));
    const dropPick = picks.find((p) => p.gameId === dropId);
    if (dropPick && !picks.some((p) => p.gameId === keepId)) {
      ops.push(restoreOp("timeChoices", dropPick, { gameId: keepId }));
      await tx.update(timeChoices).set({ gameId: keepId }).where(eq(timeChoices.id, dropPick.id));
    }

    // Price: only when the kept game has none (otherwise the dropped game's stays with it, hidden).
    const [keepPrice] = await tx.select({ id: gamePrices.gameId }).from(gamePrices).where(eq(gamePrices.gameId, keepId));
    const [dropPrice] = await tx.select({ id: gamePrices.gameId }).from(gamePrices).where(eq(gamePrices.gameId, dropId));
    if (!keepPrice && dropPrice) {
      const points = await tx.select({ id: pricePoints.id }).from(pricePoints).where(eq(pricePoints.gameId, dropId)).orderBy(asc(pricePoints.id));
      ops.push({ op: "update", table: "gamePrices", id: keepId, values: { gameId: dropId } });
      await tx.update(gamePrices).set({ gameId: keepId }).where(eq(gamePrices.gameId, dropId));
      for (const p of points) ops.push({ op: "update", table: "pricePoints", id: p.id, values: { gameId: dropId } });
      if (points.length) await tx.update(pricePoints).set({ gameId: keepId }).where(eq(pricePoints.gameId, dropId));
    }

    // Achievements: the same achievement on both games is kept once, with the best of both.
    const keepAchs = await tx.select().from(achievements).where(eq(achievements.gameId, keepId)).orderBy(asc(achievements.id));
    const dropAchs = await tx.select().from(achievements).where(eq(achievements.gameId, dropId)).orderBy(asc(achievements.id));
    const bySteam = new Map<string, (typeof keepAchs)[number]>();
    const byName = new Map<string, (typeof keepAchs)[number]>();
    for (const k of keepAchs) {
      if (k.steamApiName) bySteam.set(k.steamApiName, k);
      byName.set(k.name.trim().toLowerCase(), k);
    }
    for (const d of dropAchs) {
      const k = (d.steamApiName ? bySteam.get(d.steamApiName) : undefined) ?? byName.get(d.name.trim().toLowerCase());
      if (!k) {
        ops.push(restoreOp("achievements", d, { gameId: keepId }));
        await tx.update(achievements).set({ gameId: keepId }).where(eq(achievements.id, d.id));
        moved.achievements++;
        continue;
      }
      const patch: Partial<typeof achievements.$inferInsert> = {};
      if (d.status === "Unlocked" && k.status !== "Unlocked") {
        patch.status = "Unlocked";
        patch.unlockedOn = d.unlockedOn;
      } else if (d.status === "Unlocked" && k.status === "Unlocked" && d.unlockedOn && (!k.unlockedOn || d.unlockedOn < k.unlockedOn)) {
        patch.unlockedOn = d.unlockedOn;
      }
      for (const f of ["description", "notes", "steamApiName", "iconUrl", "iconGrayUrl", "rarityPct"] as const) {
        if (blank(k[f]) && !blank(d[f])) (patch as Record<string, unknown>)[f] = d[f];
      }
      if (d.target && !k.target) {
        patch.target = true;
        patch.targetedAt = d.targetedAt;
      }
      if (Object.keys(patch).length) {
        ops.push(restoreOp("achievements", k, patch));
        await tx.update(achievements).set(patch).where(eq(achievements.id, k.id));
        Object.assign(k, patch);
      }
      ops.push({ op: "insert", table: "achievements", row: toJsonRow(d) });
      await tx.delete(achievements).where(eq(achievements.id, d.id));
      moved.achievementsMerged++;
    }

    // Lists: the entry moves to the kept game; a list holding both keeps the kept game's (with the other's note if it has none).
    const entries = await tx.select().from(listItems).where(inArray(listItems.gameId, [keepId, dropId])).orderBy(asc(listItems.id));
    const keptOn = new Map(entries.filter((e) => e.gameId === keepId).map((e) => [e.listId, e]));
    const listsHit: number[] = [];
    for (const d of entries.filter((e) => e.gameId === dropId)) {
      listsHit.push(d.listId);
      const k = keptOn.get(d.listId);
      if (!k) {
        ops.push(restoreOp("listItems", d, { gameId: dropId }));
        await tx.update(listItems).set({ gameId: keepId }).where(eq(listItems.id, d.id));
        continue;
      }
      if (!k.note && d.note) {
        ops.push(restoreOp("listItems", k, { note: k.note }));
        await tx.update(listItems).set({ note: d.note }).where(eq(listItems.id, k.id));
      }
      ops.push({ op: "insert", table: "listItems", row: toJsonRow(d) });
      await tx.delete(listItems).where(eq(listItems.id, d.id));
    }
    if (listsHit.length) await tx.update(lists).set({ updatedAt: new Date() }).where(inArray(lists.id, listsHit));
    // A list with the dropped game's art as its cover keeps that game, under the one it is now.
    for (const l of listsHit.length ? await tx.select().from(lists).where(and(inArray(lists.id, listsHit), eq(lists.coverGameId, dropId))) : []) {
      ops.push(restoreOp("lists", l, { coverGameId: dropId }));
      await tx.update(lists).set({ coverGameId: keepId }).where(eq(lists.id, l.id));
    }

    // The kept game: fill what it lacks, union tags, take the further-along status.
    const fill: Partial<typeof games.$inferInsert> = {};
    const put = (k: keyof GameRow, v: unknown) => ((fill as Record<string, unknown>)[k] = v);
    for (const f of FILL) if (blank(keep[f]) && !blank(drop[f])) put(f, drop[f]);
    // Lookup facts: an empty list counts as nothing there, and a score travels with its source.
    for (const f of ["developers", "series"] as const) if (!keep[f]?.length && drop[f]?.length) put(f, drop[f]);
    if (keep.criticScore == null && drop.criticScore != null) {
      put("criticScore", drop.criticScore);
      put("criticSource", drop.criticSource);
    }
    // What you paid travels with its currency.
    if (keep.paidMinor == null && drop.paidMinor != null) {
      put("paidMinor", drop.paidMinor);
      put("paidCurrency", drop.paidCurrency);
    }
    if (keep.steamAppId == null && drop.steamAppId != null) {
      for (const f of STEAM_SET) if (f !== "trackAchievements" || keep.trackAchievements == null) put(f, drop[f]);
    }
    const keys = new Set(keep.tags.map(tagKey));
    const extra = drop.tags.filter((t) => !keys.has(tagKey(t)));
    if (extra.length) put("tags", normalizeTags([...keep.tags, ...extra]));
    if (!keep.owned && drop.owned) put("owned", true);
    // A wishlist entry's date is the day you wanted it. Owned now, the game takes the day you got it: the owned
    // entry's, even an empty one (unknown: it may have been finished years ago, so never today). The other way round,
    // a wishlist date is not when you got a game you already own.
    const wished = (g: GameRow) => g.status === "backlog" && !g.owned;
    if (wished(keep) && drop.owned) put("addedOn", drop.addedOn);
    if (wished(drop) && keep.owned) delete fill.addedOn;
    if (!keep.playedBefore && drop.playedBefore) put("playedBefore", true);
    const status = dropActive ? "playing" : keep.status === "backlog" && drop.status !== "backlog" ? drop.status : keep.status;
    if (status !== keep.status) {
      put("status", status);
      put("statusChangedAt", drop.statusChangedAt);
    }
    // Your own pictures stay with their game, so the kept game's hero and header must survive the other game's art.
    if ((keep.customCover || keep.customBanner) && fill.artKinds) {
      put("artFetched", fill.artKinds.length ? ["wide"] : []);
      put("artKinds", kindsWithOwn(fill.artKinds as ArtKind[]));
      put("artVersion", Math.max(keep.artVersion, drop.artVersion) + 1); // a new address: your pictures are cached by it
    }
    if (Object.keys(fill).length) {
      ops.push(restoreOp("games", keep, fill));
      await tx.update(games).set(fill).where(eq(games.id, keepId));
    }

    // The dropped game goes away quietly: no longer claims the Steam app, then soft-deleted.
    const gone: Partial<typeof games.$inferInsert> = { deletedAt: new Date() };
    if (drop.steamAppId != null) gone.steamAppId = null;
    if (drop.steamAppId != null) ops.push(restoreOp("games", drop, { steamAppId: null }));
    ops.push({ op: "undelete", table: "games", id: dropId });
    await tx.update(games).set(gone).where(and(eq(games.id, dropId), isNull(games.deletedAt)));

    // A time source that was counting may now give way to the other game's Steam time.
    if (countedBefore.some((c) => typeof c.counting === "number")) await noteSteamTakeover(tx, [keepId], { steamOn, actor: source });

    const activityId = await record(tx, {
      action: "game.merge",
      summary: `Merged ${drop.title} into ${keep.title}${inBrackets(wishlistedSince(keep, fill))}`,
      undo: ops,
      source,
      // A list deleted afterwards takes its entries: the merge can't be undone until that is.
      parents: listsHit.map((id) => rowKey("lists", id)),
    });
    const [row] = await tx.select().from(games).where(eq(games.id, keepId));
    return { result: { game: toGame(row!), droppedTitle: drop.title, moved }, activityId };
  });
}
