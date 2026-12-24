/**
 * "Got it on" (`added_on`) from Steam's licences page, which you copy and paste (the app never fetches it and never asks Steam
 * for a sign-in). Preview reads the text and changes nothing. Apply takes the games and dates you ticked and sets only
 * their `added_on`. A licence for a game you don't track is listed as not matched, and that game is added only if you
 * choose it. The dates and the new games are one change with one Undo. The pasted text is not stored, logged or put in
 * the activity log.
 *
 * The second source is Steam's console command `licences_print`: its app ids match tracked games by their Steam app. The
 * web page reads that list itself and sends only app ids, dates and whether each licence is active.
 */
import { and, asc, eq, inArray, isNull, min } from "drizzle-orm";
import {
  cleanLicenceName,
  isAddOnLicence,
  isIsoDate,
  isLicenceList,
  licenceAddSummary,
  licenceDateCheck,
  licenceTitleKey,
  MAX_LICENCE_BYTES,
  MAX_LICENCE_LIST_APPS,
  MAX_LICENCE_ROWS,
  oneLicencePerApp,
  parseLicenceList,
  parseSteamLicences,
  stripLicenceEdition,
  type DateOrder,
  type LicenceAddStatus,
  type LicenceApp,
  type LicenceDateCheck,
  type LicenceRow,
  type LicenceSkip,
} from "@gt/core";
import { isSubtitleOf, normalizeTitle, rankTitle, splitYearSuffix } from "../enrich/match.ts";
import { record, restoreOp, type ActivitySource, type UndoOp } from "../activity.ts";
import type { Db, DbOrTx, Tx } from "../db/client.ts";
import { completions, games, playSessions, playthroughs, steamWishlistItems } from "../db/schema.ts";
import { ConflictError, NotFoundError, ValidationError } from "../services/errors.ts";
import { insertGame } from "../services/games.ts";
import { markCompleteIn, startPlayingIn } from "../services/lifecycle.ts";

export type LicenceMatchHow = "exact" | "edition" | "app" | "weak";

export interface LicenceGame {
  id: number;
  title: string;
  platform: string | null;
  owned: boolean;
  addedOn: string | null;
  /** Backlog and not owned: `addedOn` is the day you wanted it. */
  onWishlist: boolean;
  /** Owned, but `addedOn` is still the day the Steam wishlist sync gave it. */
  wishlistDate: boolean;
  /** The earliest session, run start or completion. */
  firstPlayedOn: string | null;
}

export interface LicenceMatch {
  gameId: number;
  date: string;
  /** The licence the date comes from, as on the page. Steam's console list has no names. */
  name: string | null;
  /** The Steam app matched, from the console list only. */
  appId?: number;
  /** Only an inactive licence has this app. */
  inactive?: true;
  how: LicenceMatchHow;
  /** Further licences matched to the same game. */
  others: number;
  check: LicenceDateCheck;
  /** Ticked by default. */
  selected: boolean;
}

export interface LicencePreview {
  /** A date such as 03/04/2025: ask day-first or month-first and send the text again. Nothing else is filled then. */
  needsDateOrder: string | null;
  /** Licences read from the page or the console list; apps, when only those were sent. */
  read: number;
  ignoredLines: number;
  matches: LicenceMatch[];
  unmatched: { name: string; date: string; reason: "none" | "add-on" }[];
  skipped: { name: string; date: string; why: LicenceSkip }[];
  /** Every tracked game, for picking by hand. */
  games: LicenceGame[];
  /** Console list only (else 0): tracked games with a Steam app that the list doesn't have. */
  notInList: number;
  /** Console list only (else 0): apps in the list that you don't track. */
  otherApps: number;
}

export interface LicenceDateItem {
  gameId: number;
  date: string;
}

/** A game you don't track yet and chose to add. */
export interface LicenceAddItem {
  title: string;
  /** The licence date: the new game's "Got it on". */
  date: string;
  status: LicenceAddStatus;
  /** Now playing: the day you started (default today). Completed: optional. */
  startedOn?: string;
  /** Completed only, and required there. */
  completedOn?: string;
  score?: number | null;
  playedMin?: number | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Matching

interface Tracked {
  id: number;
  title: string;
  releaseYear: number | null;
  steamAppId: number | null;
  platform: string | null;
}

interface Entry {
  game: Tracked;
  /** Title without a "(2008)" suffix, and its normalised form. */
  name: string;
  key: string;
  year: number | null;
}

const PC_PLATFORM = /^(pc|windows|linux|mac|macos|steam ?deck|steamos)\b/i;
/** A game on another platform may have a Steam app only for its artwork. */
const onSteam = (platform: string | null) => !platform || PC_PLATFORM.test(platform) || /^steam$/i.test(platform);
const numbersOf = (key: string) => key.split(" ").filter((w) => /^\d+$/.test(w)).join(" ");
const isRemake = (key: string) => key.split(" ").includes("remake");

/** Sequels, remakes and release years that differ are different games, whatever else matches. */
function compatible(key: string, year: number | null, e: Entry): boolean {
  if (numbersOf(key) !== numbersOf(e.key) || isRemake(key) !== isRemake(e.key)) return false;
  return year == null || e.year == null || Math.abs(year - e.year) <= 1;
}

function entryOf(game: Tracked): Entry {
  const { name, year } = splitYearSuffix(game.title);
  return { game, name, key: normalizeTitle(name), year: year ?? game.releaseYear };
}

/** Several tracked copies of one title: the Steam one, else the PC one, is the obvious pick. */
function narrow(list: Entry[]): Entry | null {
  if (list.length === 1) return list[0]!;
  // Release years apart, these are not copies but different games of one name (an original and its remake).
  const years = list.flatMap((e) => (e.year == null ? [] : [e.year]));
  if (years.length && Math.max(...years) - Math.min(...years) > 1) return null;
  const steam = list.filter((e) => e.game.steamAppId != null);
  if (steam.length === 1) return steam[0]!;
  const pc = (steam.length ? steam : list).filter((e) => e.game.platform != null && PC_PLATFORM.test(e.game.platform));
  return pc.length === 1 ? pc[0]! : null;
}

export class LicenceIndex {
  private byKey = new Map<string, Entry[]>();
  private byFirst = new Map<string, Entry[]>();

  constructor(list: Tracked[]) {
    for (const game of list) {
      const e = entryOf(game);
      if (!e.key) continue;
      push(this.byKey, e.key, e);
      push(this.byFirst, e.key.split(" ")[0]!, e);
    }
  }

  /** The tracked game a licence name belongs to, or why there is none. */
  find(licenceName: string): { gameId: number; how: LicenceMatchHow } | { reason: "none" | "add-on" } {
    const { name, year } = splitYearSuffix(cleanLicenceName(licenceName));
    const key = normalizeTitle(name);
    if (!key) return { reason: "none" };

    const exact = (this.byKey.get(key) ?? []).filter((e) => compatible(key, year, e));
    if (exact.length) {
      const one = narrow(exact);
      return one ? { gameId: one.game.id, how: "exact" } : { gameId: exact[0]!.game.id, how: "weak" };
    }
    if (isAddOnLicence(name)) return { reason: "add-on" };

    const plain = stripLicenceEdition(name);
    const plainKey = normalizeTitle(plain);
    const bucket = (this.byFirst.get(plainKey.split(" ")[0]!) ?? []).filter((e) => compatible(plainKey, year, e));
    const editions = bucket.filter((e) => e.key === plainKey || rankTitle(e.name, name) !== null || rankTitle(e.name, plain) !== null);
    if (editions.length) {
      // Preselected only when one tracked title fits.
      const titles = new Set(editions.map((e) => e.key));
      const one = titles.size === 1 ? narrow(editions) : null;
      if (one) return { gameId: one.game.id, how: "edition" };
      const best = editions.find((e) => e.key === plainKey) ?? editions[0]!;
      return { gameId: best.game.id, how: "weak" };
    }

    const subtitled = bucket.filter((e) => isSubtitleOf(e.name, name) || isSubtitleOf(name, e.name));
    if (subtitled.length && new Set(subtitled.map((e) => e.key)).size === 1) return { gameId: (narrow(subtitled) ?? subtitled[0]!).game.id, how: "weak" };
    return { reason: "none" };
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

// ---------------------------------------------------------------------------------------------------------------
// Preview

/** The earliest day each game was played, started or completed: every game's, or only those of `gameIds`. */
export async function firstPlayed(db: DbOrTx, gameIds?: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (gameIds?.length === 0) return out;
  const ofRuns = gameIds && inArray(playthroughs.gameId, gameIds);
  const ofCompletions = gameIds && inArray(completions.gameId, gameIds);
  const take = (rows: { gameId: number; on: string | null }[]) => {
    for (const r of rows) if (r.on && (!out.has(r.gameId) || r.on < out.get(r.gameId)!)) out.set(r.gameId, r.on);
  };
  take(await db.select({ gameId: playthroughs.gameId, on: min(playthroughs.startedOn) }).from(playthroughs).where(ofRuns).groupBy(playthroughs.gameId));
  take(
    await db
      .select({ gameId: playthroughs.gameId, on: min(playSessions.playedOn) })
      .from(playSessions)
      .innerJoin(playthroughs, eq(playthroughs.id, playSessions.playthroughId))
      .where(ofRuns)
      .groupBy(playthroughs.gameId),
  );
  take(await db.select({ gameId: completions.gameId, on: min(completions.startedOn) }).from(completions).where(ofCompletions).groupBy(completions.gameId));
  take(await db.select({ gameId: completions.gameId, on: min(completions.completedOn) }).from(completions).where(ofCompletions).groupBy(completions.gameId));
  return out;
}

/** Every tracked game, as matching needs it and as the preview lists it. */
async function trackedGames(db: Db) {
  const tracked = await db
    .select({ id: games.id, title: games.title, platform: games.platform, owned: games.owned, status: games.status, addedOn: games.addedOn, releaseYear: games.releaseYear, steamAppId: games.steamAppId })
    .from(games)
    .where(isNull(games.deletedAt))
    .orderBy(asc(games.title), asc(games.id));
  const played = await firstPlayed(db);
  const wished = new Map((await db.select({ appId: steamWishlistItems.appId, addedOn: steamWishlistItems.addedOn }).from(steamWishlistItems)).map((r) => [r.appId, r.addedOn]));
  const list: LicenceGame[] = tracked.map((g) => ({
    id: g.id,
    title: g.title,
    platform: g.platform,
    owned: g.owned,
    addedOn: g.addedOn,
    onWishlist: g.status === "backlog" && !g.owned,
    wishlistDate: g.owned && g.addedOn !== null && g.steamAppId !== null && wished.get(g.steamAppId) === g.addedOn,
    firstPlayedOn: played.get(g.id) ?? null,
  }));
  return { tracked, list };
}

/** Read the pasted page and say what would change. Writes nothing. */
export async function previewLicenceDates(db: Db, text: string, order?: DateOrder): Promise<LicencePreview> {
  if (new TextEncoder().encode(text).length > MAX_LICENCE_BYTES) throw new ValidationError("That's more than 1 MB. Copy only the licences page.");
  if (isLicenceList(text)) {
    const found = parseLicenceList(text);
    if (found.apps.length === 0) throw new ValidationError("No licences found in that text. Type licences_print in the Steam console and copy all of it.");
    if (found.apps.length > MAX_LICENCE_LIST_APPS) throw new ValidationError(`That's more than ${MAX_LICENCE_LIST_APPS} apps at once.`);
    return previewLicenceApps(db, found.apps, found.licences);
  }
  const parsed = parseSteamLicences(text, order);
  const empty = { read: 0, ignoredLines: parsed.ignoredLines, matches: [], unmatched: [], skipped: [], games: [], notInList: 0, otherApps: 0 };
  if (parsed.ambiguousDate) return { ...empty, needsDateOrder: parsed.ambiguousDate };
  if (parsed.tooMany) throw new ValidationError(`That's more than ${MAX_LICENCE_ROWS} licences at once. Paste the list in two parts.`);
  if (parsed.rows.length === 0) throw new ValidationError("No licences found in that text. Copy the whole licences page, including the Date and Item columns.");

  const { tracked, list: out } = await trackedGames(db);
  const index = new LicenceIndex(tracked);

  const byGame = new Map<number, { row: LicenceRow; how: LicenceMatchHow }[]>();
  const unmatched = new Map<string, LicencePreview["unmatched"][number]>();
  const skipped: LicencePreview["skipped"] = [];
  const found = new Map<string, ReturnType<LicenceIndex["find"]>>();
  for (const row of parsed.rows) {
    if (row.skip) {
      skipped.push({ name: row.name, date: row.date, why: row.skip });
      continue;
    }
    let hit = found.get(row.name);
    if (!hit) found.set(row.name, (hit = index.find(row.name)));
    if ("reason" in hit) {
      const have = unmatched.get(row.name);
      if (!have || row.date < have.date) unmatched.set(row.name, { name: row.name, date: row.date, reason: hit.reason });
      continue;
    }
    push(byGame, hit.gameId, { row, how: hit.how });
  }

  const matches: LicenceMatch[] = [];
  for (const g of out) {
    const all = byGame.get(g.id);
    if (!all) continue;
    // A weak match never overrides a sure one; among equals the earliest purchase wins.
    const sure = all.filter((x) => x.how !== "weak");
    const pick = (sure.length ? sure : all).reduce((a, b) => (b.row.date < a.row.date ? b : a));
    const check = licenceDateCheck(pick.row.date, g.addedOn, g.firstPlayedOn, g);
    matches.push({ gameId: g.id, date: pick.row.date, name: pick.row.name, how: pick.how, others: all.length - 1, check, selected: check === "ok" && pick.how !== "weak" });
  }
  return { needsDateOrder: null, read: parsed.rows.length, ignoredLines: parsed.ignoredLines, matches, unmatched: [...unmatched.values()], skipped, games: out, notInList: 0, otherApps: 0 };
}

/** The same for Steam's console list, where a game is found by its Steam app. Writes nothing. */
export async function previewLicenceApps(db: Db, apps: LicenceApp[], read = apps.length): Promise<LicencePreview> {
  const { tracked, list } = await trackedGames(db);
  // Taken out as the list reaches them, so what is left is not in the list.
  const byApp = new Map<number, Entry[]>();
  for (const game of tracked) if (game.steamAppId != null) push(byApp, game.steamAppId, entryOf(game));
  const found = new Map<number, { app: LicenceApp; how: "app" | "weak" }>();
  let otherApps = 0;
  for (const app of oneLicencePerApp(apps)) {
    const same = byApp.get(app.appId);
    if (!same) {
      otherApps++;
      continue;
    }
    byApp.delete(app.appId);
    const one = narrow(same);
    const { game } = one ?? same[0]!;
    found.set(game.id, { app, how: one && onSteam(game.platform) ? "app" : "weak" });
  }

  const matches: LicenceMatch[] = [];
  for (const g of list) {
    const hit = found.get(g.id);
    if (!hit) continue;
    const { appId, date, active } = hit.app;
    const check = licenceDateCheck(date, g.addedOn, g.firstPlayedOn, g);
    matches.push({ gameId: g.id, date, name: null, appId, how: hit.how, others: 0, check, selected: check === "ok" && hit.how === "app" && active, ...(active ? {} : { inactive: true }) });
  }
  const notInList = [...byApp.values()].reduce((n, same) => n + same.length, 0);
  return { needsDateOrder: null, read, ignoredLines: 0, matches, unmatched: [], skipped: [], games: list, notInList, otherApps };
}

// ---------------------------------------------------------------------------------------------------------------
// Apply

export interface LicenceApplyResult {
  updated: number;
  /** Already at that date. */
  unchanged: number;
  /** Ids of the games added, in the order given. */
  added: number[];
}

/** Every date and title checked before anything is written. */
function checkAdds(add: LicenceAddItem[], today: string) {
  const titles = new Set<string>();
  for (const a of add) {
    const title = a.title.trim();
    if (!title) throw new ValidationError("Every game you add needs a title.");
    if (a.status === "completed" && !a.completedOn) throw new ValidationError(`Say when you finished ${title}.`);
    const dates = [a.date, a.status === "backlog" ? undefined : a.startedOn, a.status === "completed" ? a.completedOn : undefined];
    for (const date of dates) {
      if (date === undefined) continue;
      if (!isIsoDate(date)) throw new ValidationError("One of the dates doesn't exist. Use yyyy-mm-dd.");
      if (date > today) throw new ValidationError(`The dates for ${title} can't be in the future.`);
    }
    const key = licenceTitleKey(title);
    if (titles.has(key)) throw new ValidationError(`You're adding ${title} twice. Change one title or don't add it.`);
    titles.add(key);
  }
}

/** Add one game the way Add game does: in the backlog first, then started or finished. */
async function addFromLicence(tx: Tx, a: LicenceAddItem, today: string, undo: UndoOp[]): Promise<number> {
  const { row, undo: made } = await insertGame(tx, { title: a.title, type: "Game", owned: true, status: "backlog", origin: "backlog", addedOn: a.date });
  undo.push(...made);
  if (a.status === "playing") await startPlayingIn(tx, row.id, { target: "Main", startedOn: a.startedOn, today }, undo);
  if (a.status === "completed") await markCompleteIn(tx, row.id, { startedOn: a.startedOn, completedOn: a.completedOn, score: a.score, playedMin: a.playedMin, today }, undo);
  return row.id;
}

/**
 * Set "Got it on" for the games in `items` and add the games in `add`: one transaction, one activity entry, one Undo,
 * all or nothing. Nothing else is touched.
 */
export async function applyLicenceDates(db: Db, items: LicenceDateItem[], today: string, source: ActivitySource, add: LicenceAddItem[] = []): Promise<{ result: LicenceApplyResult; activityId: number | null }> {
  if (items.length === 0 && add.length === 0) throw new ValidationError("Tick or add at least one game.");
  if (items.length > MAX_LICENCE_ROWS || add.length > MAX_LICENCE_ROWS) throw new ValidationError(`That's more than ${MAX_LICENCE_ROWS} games at once.`);
  const want = new Map<number, string>();
  for (const { gameId, date } of items) {
    if (!isIsoDate(date)) throw new ValidationError("One of the dates doesn't exist. Use yyyy-mm-dd.");
    if (date > today) throw new ValidationError("A purchase date can't be in the future.");
    if (want.has(gameId)) throw new ValidationError("The same game is in the list twice.");
    want.set(gameId, date);
  }
  checkAdds(add, today);
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: games.id, addedOn: games.addedOn })
      .from(games)
      .where(and(inArray(games.id, [...want.keys()]), isNull(games.deletedAt)))
      .orderBy(asc(games.id))
      .for("update");
    if (rows.length !== want.size) throw new NotFoundError("Some of those games no longer exist. Check the list again.");
    if (add.length) {
      // One read for the whole list.
      const tracked = new Set((await tx.select({ title: games.title }).from(games).where(isNull(games.deletedAt))).map((g) => licenceTitleKey(g.title)));
      const twin = add.find((a) => tracked.has(licenceTitleKey(a.title)));
      if (twin) throw new ConflictError(`You already track ${twin.title.trim()}. Change the title or don't add it.`);
    }
    const undo: UndoOp[] = [];
    for (const row of rows) {
      const addedOn = want.get(row.id)!;
      if (row.addedOn === addedOn) continue;
      undo.push(restoreOp("games", row, { addedOn }));
      await tx.update(games).set({ addedOn }).where(eq(games.id, row.id));
    }
    const updated = undo.length;
    const added: number[] = [];
    for (const a of add) added.push(await addFromLicence(tx, a, today, undo));
    const summary = add.length
      ? licenceAddSummary(add, updated)
      : `Set "Got it on" from Steam purchase dates for ${updated} ${updated === 1 ? "game" : "games"}`;
    const activityId = undo.length ? await record(tx, { action: "game.purchaseDates", summary, undo, source }) : null;
    return { result: { updated, unchanged: rows.length - updated, added }, activityId };
  });
}
