/**
 * "Export everything": one ZIP with a CSV file per section, the full JSON backup, your own pictures and a short README.
 * It all comes from one exportBackup() snapshot, so the CSV files and the backup can't disagree (and soft-deleted games
 * are left out of both). Accounts are left out of the copy inside the ZIP: a restore never reads them. Sign-ins, keys,
 * tokens and notification addresses aren't part of a backup at all.
 */
import { buildRuns, completionNames, formatDuration, hourRanges, hourTotal, isWishlist, MAX_RESTORE_BYTES, SOURCE_LABEL, todayIn, type Completion, type Game, type HourMinutes, type PlaySource, type Playthrough, type Run } from "@gt/core";
import type { PgTable } from "drizzle-orm/pg-core";
import { toCsv } from "../activity.ts";
import type { Db } from "../db/client.ts";
import type * as schema from "../db/schema.ts";
import { ValidationError } from "../services/errors.ts";
import { exportBackup, type BackupFile } from "./json.ts";
import { exportPictures, type ExportPictures } from "./pictures.ts";
import { MAX_ZIP_BYTES, MAX_ZIP_ENTRIES, zipLength, zipStream, type ZipEntry } from "./zip.ts";

/** A table row as it appears in a backup: timestamps are ISO strings. */
type AsJson<V> = V extends Date ? string : V;
type Row<T extends PgTable> = { [K in keyof T["$inferSelect"]]: AsJson<T["$inferSelect"][K]> };

type Cell = string | number | null | undefined;
/** A column is its header and how to read it from one row. */
type Column<T> = [header: string, value: (row: T) => Cell];

const csv = <T>(columns: Column<T>[], rows: T[]) =>
  // The byte order mark tells Excel the file is UTF-8.
  `\uFEFF${toCsv(columns.map((c) => c[0]), rows.map((r) => columns.map((c) => c[1](r))))}`;

/** A length or play time as two columns: whole minutes (for sums) and "12h 30m" (for reading). */
const duration = <T>(header: string, minutes: (row: T) => number | null | undefined): Column<T>[] => [
  [`${header} (minutes)`, minutes],
  [header, (r) => formatDuration(minutes(r), "")],
];

const yesNo = (v: boolean | null | undefined) => (v == null ? "" : v ? "Yes" : "No");
const list = (v: string[] | null | undefined) => v?.join("; ");
/** Prices travel as minor units; every currency is divided by 100. */
const money = (minor: number | null | undefined) => (minor == null ? "" : (minor / 100).toFixed(2));

const STATUS = { backlog: "Backlog", playing: "Now playing", completed: "Completed" } as Record<string, string>;
const RUN_STATUS: Record<Run["status"], string> = { playing: "Playing", completed: "Completed", mastered: "Mastered", dropped: "Dropped", shelved: "Shelved", stopped: "Stopped" };
const CRITIC = { metacritic: "Metacritic", igdb: "IGDB" } as Record<string, string>;
const NOTE_KIND = { note: "Note", area: "Area" } as Record<string, string>;
const VIEW = { list: "List", covers: "Covers", details: "Details" } as Record<string, string>;

const byPosition = <T extends { position: number; id: number }>(a: T, b: T) => a.position - b.position || a.id - b.id;

function grouped<T>(rows: T[], key: (row: T) => number): Map<number, T[]> {
  const out = new Map<number, T[]>();
  for (const r of rows) {
    const own = out.get(key(r));
    if (own) own.push(r);
    else out.set(key(r), [r]);
  }
  return out;
}

/** The CSV files, from the rows of a backup. */
function csvFiles(backup: BackupFile, timeZone: string): { name: string; content: string }[] {
  const games = backup.games as unknown as Row<typeof schema.games>[];
  const playthroughs = backup.playthroughs as unknown as Row<typeof schema.playthroughs>[];
  const sessions = backup.playSessions as unknown as Row<typeof schema.playSessions>[];
  const completions = backup.completions as unknown as Row<typeof schema.completions>[];
  const achievements = backup.achievements as unknown as Row<typeof schema.achievements>[];
  const notes = backup.runNotes as unknown as Row<typeof schema.runNotes>[];
  const prices = backup.gamePrices as unknown as Row<typeof schema.gamePrices>[];
  const lists = backup.lists as unknown as Row<typeof schema.lists>[];
  const listItems = backup.listItems as unknown as Row<typeof schema.listItems>[];

  const day = (iso: string | null | undefined) => (iso ? todayIn(timeZone, new Date(iso)) : "");
  const game = new Map(games.map((g) => [g.id, g]));
  const title = (gameId: number) => game.get(gameId)?.title;

  // Runs are numbered and labelled as the app does it, per game (finished games without a run count too).
  const runOf = new Map<number, Run>();
  const ptsByGame = grouped(playthroughs, (p) => p.gameId);
  const compsByGame = grouped(completions, (c) => c.gameId);
  for (const [gameId, pts] of ptsByGame) {
    const runs = buildRuns(game.get(gameId) as never, pts as unknown as Playthrough[], (compsByGame.get(gameId) ?? []) as unknown as Completion[]);
    for (const run of runs) if (run.playthroughId !== null) runOf.set(run.playthroughId, run);
  }
  const ptById = new Map(playthroughs.map((p) => [p.id, p]));
  const runGame = (playthroughId: number) => ptById.get(playthroughId)!.gameId;

  const gameColumns: Column<Row<typeof schema.games>>[] = [
    ["ID", (g) => g.id],
    ["Title", (g) => g.title],
    ["Status", (g) => STATUS[g.status] ?? g.status],
    ["Type", (g) => g.type],
    ["Platform", (g) => g.platform],
    ["Release year", (g) => g.releaseYear],
    ["Release date", (g) => g.releaseDate],
    ["Genre", (g) => g.genre],
    ["All genres", (g) => list(g.genres)],
    ["Developers", (g) => list(g.developers)],
    ["Series", (g) => list(g.series)],
    ["Owned", (g) => yesNo(g.owned)],
    ["Played before", (g) => yesNo(g.playedBefore)],
    ["Priority", (g) => g.priority],
    ["Tags", (g) => list(g.tags)],
    ["Added on", (g) => g.addedOn],
    ["Paid", (g) => money(g.paidMinor)],
    ["Currency", (g) => g.paidCurrency],
    ["Status changed on", (g) => day(g.statusChangedAt)],
    ...duration<Row<typeof schema.games>>("Main story", (g) => g.hltbMainMin),
    ...duration<Row<typeof schema.games>>("Main + extras", (g) => g.hltbExtraMin),
    ...duration<Row<typeof schema.games>>("100% time", (g) => g.hltb100Min),
    ["Critic score", (g) => g.criticScore],
    ["Critic score from", (g) => (g.criticSource ? CRITIC[g.criticSource] : "")],
    ["Never finishes", (g) => yesNo(g.ongoing)],
    ...duration<Row<typeof schema.games>>("Steam play time", (g) => g.steamPlaytimeMin),
    ["Last played on Steam", (g) => g.steamLastPlayedOn],
    ["Notes", (g) => g.notes],
    ["Steam app ID", (g) => g.steamAppId],
    ["IGDB ID", (g) => g.igdbId],
    ["HowLongToBeat link", (g) => g.hltbUrl],
    ["Backloggd link", (g) => g.backloggdUrl],
  ];

  const runColumns: Column<Row<typeof schema.playthroughs>>[] = [
    ["Run ID", (p) => p.id],
    ["Game ID", (p) => p.gameId],
    ["Game", (p) => title(p.gameId)],
    ["Run", (p) => runOf.get(p.id)?.label],
    ["Run number", (p) => runOf.get(p.id)?.number],
    ["Status", (p) => (runOf.has(p.id) ? RUN_STATUS[runOf.get(p.id)!.status] : "")],
    ["On hold", (p) => yesNo(p.onHold)],
    ["Target", (p) => p.target],
    ["Started on", (p) => runOf.get(p.id)?.startedOn],
    ["Ended on", (p) => runOf.get(p.id)?.endedOn],
    ["Last played", (p) => p.lastPlayedOn],
    ...duration<Row<typeof schema.playthroughs>>("Time this run", (p) => runOf.get(p.id)?.runMin),
    ...duration<Row<typeof schema.playthroughs>>("Time on the clock", (p) => p.playedMin),
    ["Story finished on", (p) => runOf.get(p.id)?.storyOn],
    ...duration<Row<typeof schema.playthroughs>>("Story hours", (p) => runOf.get(p.id)?.storyMin),
    ["Played with", (p) => list(p.playedWith)],
    ["Current area", (p) => p.currentArea],
    ["Notes", (p) => p.notes],
    ["Review", (p) => runOf.get(p.id)?.review],
  ];

  const sessionColumns: Column<Row<typeof schema.playSessions>>[] = [
    ["Session ID", (s) => s.id],
    ["Game ID", (s) => runGame(s.playthroughId)],
    ["Game", (s) => title(runGame(s.playthroughId))],
    ["Run ID", (s) => s.playthroughId],
    ["Run", (s) => runOf.get(s.playthroughId)?.label],
    ["Date", (s) => s.playedOn],
    ...duration<Row<typeof schema.playSessions>>("Time played", (s) => s.minutes),
    ["Source", (s) => SOURCE_LABEL[s.source as PlaySource] ?? s.source],
    ["Note", (s) => s.note],
    ["Time of day", (s) => timeOfDayText(s.hours as HourMinutes | null, s.minutes)],
  ];

  const completionColumns: Column<Row<typeof schema.completions>>[] = [
    ["Completion ID", (c) => c.id],
    ["Game ID", (c) => c.gameId],
    ["Game", (c) => title(c.gameId)],
    ["Run ID", (c) => c.playthroughId],
    ["Run", (c) => (c.playthroughId === null ? "" : runOf.get(c.playthroughId)?.label)],
    ["Started on", (c) => c.startedOn],
    ["Completed on", (c) => c.completedOn],
    ...duration<Row<typeof schema.completions>>("Time played", (c) => c.playedMin),
    ["Story finished on", (c) => c.storyOn],
    ...duration<Row<typeof schema.completions>>("Story hours", (c) => c.storyMin),
    ["Score (out of 10)", (c) => c.score],
    ["Everything done (100%)", (c) => yesNo(c.hundredPercent)],
    ["Recommend", (c) => c.recommend],
    ["Played with", (c) => list(completionNames(c as never, playthroughs as never))],
    ["Review", (c) => c.notes],
  ];

  const achievementColumns: Column<Row<typeof schema.achievements>>[] = [
    ["Achievement ID", (a) => a.id],
    ["Game ID", (a) => a.gameId],
    ["Game", (a) => title(a.gameId)],
    ["Achievement", (a) => a.name],
    ["Description", (a) => a.description],
    ["Type", (a) => a.type],
    ["Status", (a) => a.status],
    ["Unlocked on", (a) => a.unlockedOn],
    ["Rarity (%)", (a) => (a.rarityPct == null ? null : Math.round(a.rarityPct * 100) / 100)],
    ["Going for it", (a) => yesNo(a.target)],
    ["Hidden on Steam", (a) => yesNo(a.hidden)],
    ["Notes", (a) => a.notes],
  ];

  // The same games as the Wishlist page.
  const wishlist = games.filter((g) => isWishlist(g as unknown as Game));
  const price = new Map(prices.map((p) => [p.gameId, p]));
  const wishColumns: Column<Row<typeof schema.games>>[] = [
    ["Game ID", (g) => g.id],
    ["Title", (g) => g.title],
    ["Platform", (g) => g.platform],
    ["Priority", (g) => g.priority],
    ["Added on", (g) => g.addedOn],
    ["Release date", (g) => g.releaseDate],
    ["Release year", (g) => g.releaseYear],
    ["Release note", (g) => g.releaseNote],
    ["Price", (g) => money(price.get(g.id)?.overrideMinor ?? price.get(g.id)?.currentMinor)],
    ["Currency", (g) => price.get(g.id)?.currency],
    ["Price set by you", (g) => money(price.get(g.id)?.overrideMinor)],
    ["Your price note", (g) => price.get(g.id)?.overrideNote],
    ["Store price", (g) => money(price.get(g.id)?.currentMinor)],
    ["Store", (g) => price.get(g.id)?.store],
    ["Regular price", (g) => money(price.get(g.id)?.regularMinor)],
    ["Discount (%)", (g) => price.get(g.id)?.cutPct],
    ["Lowest ever", (g) => money(price.get(g.id)?.lowestMinor)],
    ["Alert me at", (g) => money(g.priceTargetMinor)],
    ["Price checked on", (g) => day(price.get(g.id)?.checkedAt)],
    ["Store link", (g) => price.get(g.id)?.url],
  ];

  const noteColumns: Column<Row<typeof schema.runNotes>>[] = [
    ["Note ID", (n) => n.id],
    ["Game ID", (n) => runGame(n.playthroughId)],
    ["Game", (n) => title(runGame(n.playthroughId))],
    ["Run ID", (n) => n.playthroughId],
    ["Run", (n) => runOf.get(n.playthroughId)?.label],
    ["Date", (n) => n.notedOn],
    ["Kind", (n) => NOTE_KIND[n.kind] ?? n.kind],
    ["Text", (n) => n.text],
  ];

  // One row per game on a list, in the order the app shows them; an empty list still gets its own row.
  type ListLine = { l: Row<typeof schema.lists>; item?: Row<typeof schema.listItems>; place?: number };
  const itemsByList = grouped([...listItems].sort(byPosition), (i) => i.listId);
  const listRows = [...lists].sort(byPosition).flatMap((l): ListLine[] => {
    const items = itemsByList.get(l.id) ?? [];
    return items.length ? items.map((item, i) => ({ l, item, place: i + 1 })) : [{ l }];
  });
  const coverOf = (l: Row<typeof schema.lists>) =>
    l.coverPath ? "Your own picture" : (itemsByList.get(l.id) ?? []).some((i) => i.gameId === l.coverGameId) ? title(l.coverGameId!) : "Automatic";
  const listColumns: Column<ListLine>[] = [
    ["List ID", (r) => r.l.id],
    ["List", (r) => r.l.name],
    ["List note", (r) => r.l.note],
    ["Numbered", (r) => yesNo(r.l.numbered)],
    ["View", (r) => VIEW[r.l.view ?? "list"]],
    ["Cover", (r) => coverOf(r.l)],
    ["Position", (r) => r.place],
    ["Game ID", (r) => r.item?.gameId],
    ["Game", (r) => (r.item ? title(r.item.gameId) : "")],
    ["Entry note", (r) => r.item?.note],
  ];

  return [
    { name: "games.csv", content: csv(gameColumns, games) },
    { name: "runs.csv", content: csv(runColumns, playthroughs) },
    { name: "play-sessions.csv", content: csv(sessionColumns, sessions) },
    { name: "completions.csv", content: csv(completionColumns, completions) },
    { name: "achievements.csv", content: csv(achievementColumns, achievements) },
    { name: "wishlist.csv", content: csv(wishColumns, wishlist) },
    { name: "run-notes.csv", content: csv(noteColumns, notes) },
    { name: "lists.csv", content: csv(listColumns, listRows) },
  ];
}

/** "20:00 to 22:00"; says how much of the time it covers when not all of it has a known time. */
function timeOfDayText(hours: HourMinutes | null | undefined, minutes: number): string {
  const known = hourTotal(hours);
  if (!known) return "";
  return known < minutes ? `${hourRanges(hours!)} (${known} of ${minutes} min)` : hourRanges(hours!);
}

const readme = (today: string, backupName: string, pictures: ExportPictures, tooLarge: boolean) =>
  [
    `Game Tracker export, ${today}`,
    "",
    "The .csv files open in a spreadsheet (Excel, LibreOffice Calc, Google Sheets). The text is UTF-8.",
    "Dates are yyyy-mm-dd. Times are given twice: in minutes, and as hours and minutes.",
    "Text that begins with = + - or @ has an apostrophe in front, so a spreadsheet does not run it as a formula.",
    "",
    "games.csv          Every game: backlog, now playing, completed and wishlist.",
    "runs.csv           Each run through a game, with its time, notes and review.",
    "play-sessions.csv  Time played, day by day, with the time of day where it is known.",
    "completions.csv    Finished games, with scores and reviews.",
    "achievements.csv   Achievements, and whether you have them.",
    "wishlist.csv       Wishlist games and their prices.",
    "run-notes.csv      Journal notes and area history for your runs.",
    "lists.csv          Your own lists, one row for each game on a list.",
    ...(pictures.count > 0 ? [`pictures/          Your own covers, banners, list covers and platform icons (${pictures.count}).`] : []),
    "",
    backupName,
    "  The full backup. It also holds your settings, lookup list and price history.",
    ...(tooLarge
      ? [
          "  This ZIP is larger than 300 MB, so Restore can't take it as it is. Unzip it, copy pictures/games into",
          "  data/art/custom and pictures/lists into data/art/lists on the server, then restore this .json.",
          "  Upload your platform icons again in Settings.",
        ]
      : ["  To restore: Settings, Backup and import, Restore from file, and choose this ZIP as it is. Restoring replaces everything."]),
    "",
    ...(pictures.missing > 0 ? [`Pictures whose files are missing on the server, so they aren't inside: ${pictures.missing}.`] : []),
    "Not included: accounts and passwords, sign-ins, API keys, tokens and notification addresses.",
    "Profile pictures and art fetched from the web aren't included either. Deleted games are left out.",
    "",
  ].join("\r\n");

/**
 * The ZIP file, as a stream. `today` names the backup inside, `timeZone` turns timestamps into dates, `dataDir` is where
 * your own pictures are.
 */
export async function exportZip(db: Db, { today, timeZone, dataDir }: { today: string; timeZone: string; dataDir: string }): Promise<ReadableStream<Uint8Array>> {
  const backup = await exportBackup(db);
  const backupName = `game-tracker-backup-${today}.json`;
  const pictures = await exportPictures(db, backup, dataDir);
  const encoder = new TextEncoder();
  const text = (name: string, content: string): ZipEntry => ({ name, bytes: encoder.encode(content) });
  const files = [
    ...csvFiles(backup, timeZone).map((f) => text(f.name, f.content)),
    text(backupName, JSON.stringify({ ...backup, users: [] })),
    ...pictures.entries,
  ];
  const withReadme = (tooLarge: boolean) => [text("README.txt", readme(today, backupName, pictures, tooLarge)), ...files];
  let entries = withReadme(false);
  if (zipLength(entries) > MAX_RESTORE_BYTES) entries = withReadme(true);
  if (entries.length > MAX_ZIP_ENTRIES || zipLength(entries) > MAX_ZIP_BYTES) {
    throw new ValidationError("There are too many or too large pictures for one ZIP. Use Download backup, and copy the data/art folder from the server.");
  }
  return zipStream(entries);
}
