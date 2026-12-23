/**
 * Spoken-style commands for the assistant (POST /api/command): fixed parsing, no AI. Everything they change goes through the
 * same services as the rest of the API, so it shows in the activity log and can be undone.
 */
import { addDays, parseDuration, pickForTonight, showsProgress, similarTitleKey } from "@gt/core";
import { desc, eq, sql } from "drizzle-orm";
import { undo, type ActivitySource } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { activity } from "../db/schema.ts";
import { loadTrackerData } from "./data.ts";
import { ServiceError } from "./errors.ts";
import { addSession } from "./lifecycle.ts";
import { playingRows } from "./playing.ts";
import { getSettings } from "./settings.ts";

export const COMMAND_EXAMPLES = ["log 2h to Enshrouded", "log 1h 30m to Hades yesterday", "what should I play tonight?", "what am I playing?", "undo"];

/** A command that couldn't be carried out. Nothing was written. `details` goes into the error body. */
export class CommandError extends ServiceError {
  override readonly name = "CommandError";
  readonly status: 400 | 404 | 409;
  readonly code: "validation" | "not_found" | "conflict";
  override readonly details: unknown;
  constructor(status: 400 | 404 | 409, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = status === 400 ? "validation" : status === 404 ? "not_found" : "conflict";
    this.details = details;
  }
}

export type Command =
  /** `full` is everything after "to"; `dated` is the reading where its last words are a day ("Hades yesterday"). */
  | { kind: "log"; minutes: number; full: string; dated: { title: string; playedOn: string } | null }
  | { kind: "pick"; minutes: number | null }
  | { kind: "playing" }
  | { kind: "undo" };

const MAX_SESSION_MIN = 24 * 60;

function duration(text: string): number {
  const r = parseDuration(text.replace(/\s+and\s+/i, " ")); // "1 hour and 30 minutes"
  if (!r.ok) throw new CommandError(400, `I couldn't read "${text}" as a length of time. ${r.error}`, { examples: COMMAND_EXAMPLES });
  if (r.minutes <= 0) throw new CommandError(400, "The time has to be more than 0 minutes.");
  if (r.minutes > MAX_SESSION_MIN) throw new CommandError(400, "That's more than 24 hours. Check the number.");
  return r.minutes;
}

export function parseCommand(input: string, today: string): Command {
  const text = input.trim().replace(/\s+/g, " ").replace(/[\s.!?]+$/, "");

  const log = /^log (.+?) (?:to|on|for) (.+)$/i.exec(text);
  if (log) {
    const full = log[2]!;
    const day = /^(.+?) (today|yesterday|tomorrow|on (\d{4}-\d{2}-\d{2}))$/i.exec(full);
    const word = day?.[2]!.toLowerCase();
    const dated = day ? { title: day[1]!, playedOn: day[3] ?? addDays(today, word === "yesterday" ? -1 : word === "tomorrow" ? 1 : 0) } : null;
    return { kind: "log", minutes: duration(log[1]!), full, dated };
  }

  const question = text.replace(/\?/g, ""); // "what should I play tonight? For 2h"
  const pick = /^what should i play(?: tonight)?(?:,? for (.+?))?(?: tonight)?$/i.exec(question);
  if (pick) return { kind: "pick", minutes: pick[1] ? duration(pick[1]) : null };
  if (/^what am i (?:currently )?playing(?: (?:right )?now)?$/i.test(question)) return { kind: "playing" };
  if (/^undo(?: that)?$/i.test(text)) return { kind: "undo" };

  throw new CommandError(400, `I don't know that command. Try "${COMMAND_EXAMPLES[0]}" or "${COMMAND_EXAMPLES[2]}".`, { examples: COMMAND_EXAMPLES });
}

/** Case, accents, punctuation, apostrophes and trademark signs don't count. */
const titleKey = (title: string) => similarTitleKey(title.replace(/[™®©'’]/g, ""));

/** Exact title matches if there are any; otherwise every title that starts with the words or contains them as whole words. */
export function matchTitles<T extends { title: string }>(games: T[], query: string): T[] {
  const q = titleKey(query);
  if (!q) return [];
  const keyed = games.map((game) => ({ game, key: titleKey(game.title) }));
  const exact = keyed.filter((k) => k.key === q);
  const found = exact.length ? exact : keyed.filter((k) => k.key.startsWith(q) || ` ${k.key} `.includes(` ${q} `));
  return found.map((k) => k.game);
}

// ---------------------------------------------------------------------------------------------------------------
// Words to say aloud

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function spokenDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return plural(m, "minute");
  return m === 0 ? plural(h, "hour") : `${plural(h, "hour")} and ${plural(m, "minute")}`;
}

/** The app's "1h 05m" figures, said in words. */
const speak = (text: string) => text.replace(/(\d[\d,]*)h (\d\d)m/g, (_, h: string, m: string) => spokenDuration(Number(h.replace(/,/g, "")) * 60 + Number(m)));

/** "A, B and C". With "; " (items that hold commas themselves): "A; B; and C". */
function list(items: string[], separator = ", "): string {
  if (items.length < 2) return items[0] ?? "";
  return `${items.slice(0, -1).join(separator)}${separator === ", " ? " " : separator}and ${items.at(-1)}`;
}

const longDate = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

// ---------------------------------------------------------------------------------------------------------------
// Carrying them out

export interface CommandResult {
  reply: string;
  action: Command["kind"];
  result?: Record<string, unknown>;
  activityId?: number;
}

interface Context {
  db: Db;
  today: string;
  source: ActivitySource;
  dryRun: boolean;
}

export async function runCommand(command: Command, ctx: Context): Promise<CommandResult> {
  switch (command.kind) {
    case "log":
      return logTime(command, ctx);
    case "pick":
      return suggest(command.minutes, ctx);
    case "playing":
      return nowPlaying(ctx);
    case "undo":
      return undoLast(ctx);
  }
}

function checkDay(playedOn: string, today: string) {
  const at = new Date(`${playedOn}T00:00:00Z`);
  if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== playedOn) throw new CommandError(400, `${playedOn} isn't a real date.`);
  if (playedOn > today) throw new CommandError(400, "That day is in the future. You can only log time you've already played.");
}

async function logTime(cmd: Extract<Command, { kind: "log" }>, { db, today, source, dryRun }: Context): Promise<CommandResult> {
  const data = await loadTrackerData(db);
  // A game really called "... Today" wins over reading the last word as the day.
  const literal = !cmd.dated || data.games.some((g) => titleKey(g.title) === titleKey(cmd.full));
  const { title, playedOn } = literal ? { title: cmd.full, playedOn: today } : cmd.dated!;
  checkDay(playedOn, today);

  const found = matchTitles(data.games, title);
  if (found.length === 0) throw new CommandError(404, `I couldn't find a game called "${title}".`);
  if (found.length > 1) {
    const names = found.slice(0, 3).map((g) => g.title);
    if (found.length > 3) names.push(`${found.length - 3} more`);
    throw new CommandError(409, `"${title}" matches ${found.length} games: ${list(names)}. Say the full title.`, {
      candidates: found.slice(0, 10).map((g) => ({ gameId: g.id, title: g.title, releaseYear: g.releaseYear, status: g.status })),
    });
  }
  const game = found[0]!;
  const run = data.playthroughs.find((p) => p.gameId === game.id && p.active);
  if (!run) throw new CommandError(409, `${game.title} has no run in progress, so there's nothing to log to. Start it in the app, then log the time.`);

  const when = playedOn === today ? "" : playedOn === addDays(today, -1) ? " for yesterday" : ` for ${longDate(playedOn)}`;
  const what = `${spokenDuration(cmd.minutes)} to ${game.title}${when}`;
  const result = { gameId: game.id, title: game.title, playthroughId: run.id, minutes: cmd.minutes, playedOn };
  if (dryRun) return { reply: `I would add ${what}. Nothing was changed.`, action: "log", result };

  const written = await db.transaction(async (tx) => {
    const added = await addSession(tx, run.id, { minutes: cmd.minutes, playedOn, today }, source);
    // Marks the change as made here, so "undo" only ever takes back a command.
    await tx
      .update(activity)
      .set({ undo: sql`${activity.undo} || '{"via":"command"}'::jsonb` })
      .where(eq(activity.id, added.activityId));
    return added;
  });
  return { reply: `Added ${what}.`, action: "log", result: { ...result, sessionId: written.result.session.id }, activityId: written.activityId };
}

async function suggest(minutes: number | null, { db, today }: Context): Promise<CommandResult> {
  const [data, settings] = await Promise.all([loadTrackerData(db), getSettings(db)]);
  const suggestions = pickForTonight(data, settings, today, { minutes, count: 3 });
  const [first, ...others] = suggestions;
  const reply = first
    ? [`Try ${first.title}.`, `${speak(first.reasons[0]!)}.`, others.length ? `Other options: ${list(others.map((s) => s.title))}.` : ""].filter(Boolean).join(" ")
    : "I've got nothing to suggest. Add some games to your backlog first.";
  return { reply, action: "pick", result: { suggestions } };
}

async function nowPlaying({ db, today }: Context): Promise<CommandResult> {
  const [data, settings] = await Promise.all([loadTrackerData(db), getSettings(db)]);
  const games = playingRows(data, settings, today).map(({ game, row }) => ({
    gameId: game.id,
    title: game.title,
    playthroughId: row.playthroughId,
    playedMin: row.playedMin,
    targetMin: row.targetMin,
    hoursLeftMin: row.hoursLeftMin,
    onHold: row.onHold,
    ongoing: game.ongoing,
  }));
  const progress = showsProgress(settings);
  const said = games.slice(0, 5).map((g) => {
    // With progress off: time played, never what is left.
    if (!progress) return `${g.title}, ${g.playedMin > 0 ? `${spokenDuration(g.playedMin)} played` : "not played yet"}${g.onHold ? ", on hold" : ""}`;
    const left = g.hoursLeftMin === null ? (g.ongoing ? "which is ongoing" : "with no length set") : g.hoursLeftMin === 0 ? "at your target" : `with ${spokenDuration(g.hoursLeftMin)} left`;
    return `${g.title}, ${left}${g.onHold ? ", on hold" : ""}`;
  });
  if (games.length > 5) said.push(`${games.length - 5} more`);
  const reply = games.length ? `You're playing ${list(said, "; ")}.` : "You're not playing anything at the moment.";
  return { reply, action: "playing", result: { games } };
}

const ROLLBACK = Symbol("dry run");

async function undoLast({ db, source, dryRun }: Context): Promise<CommandResult> {
  const [last] = await db
    .select({ id: activity.id, summary: activity.summary, undoneAt: activity.undoneAt })
    .from(activity)
    .where(sql`${activity.undo}->>'via' = 'command'`)
    .orderBy(desc(activity.id))
    .limit(1);
  if (!last) throw new CommandError(409, "There's nothing to undo: no command has changed anything.");
  const said = lowerFirst(speak(last.summary));
  // Only the latest one: saying "undo" twice doesn't walk further back.
  if (last.undoneAt) throw new CommandError(409, `That's already undone: ${said}.`);
  const result = { undoneActivityId: last.id, summary: last.summary };

  if (dryRun) {
    // The real undo, then rolled back: it refuses for the same reasons.
    await db
      .transaction(async (tx) => {
        await undo(tx, last.id, source);
        throw ROLLBACK;
      })
      .catch((e: unknown) => {
        if (e !== ROLLBACK) throw e;
      });
    return { reply: `I would undo this: ${said}. Nothing was changed.`, action: "undo", result };
  }
  const done = await undo(db, last.id, source);
  return { reply: `Undone: ${said}.`, action: "undo", result, activityId: done.activityId };
}
