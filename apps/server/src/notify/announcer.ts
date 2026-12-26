/**
 * Says elsewhere that a game was started or finished: a signed webhook (WEBHOOK_URL) and, when the setting is on, a
 * message on the Discord channel. It reads the activity log, so no service has to call it. A change is read once it is two
 * minutes old and not undone, so an Undo in that time stops it. The place read up to is kept in memory and starts at the
 * end of the log: nothing old is ever sent, and a restart can lose what happened in its last two minutes.
 */
import { asc, desc, eq, gt } from "drizzle-orm";
import { addDays, buildRuns, formatDuration, todayIn } from "@gt/core";
import type { StoredUndo, UndoOp } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { toCompletion, toGame, toPlaythrough } from "../db/mappers.ts";
import { activity, completions, games, playthroughs } from "../db/schema.ts";
import { getSettings } from "../services/settings.ts";
import type { Notifier, ProgressEvent, WebhookPayload } from "./notifier.ts";

const WAIT_MS = 2 * 60_000;
const TICK_MS = 30_000;
/** A change dated longer ago than this is filling in the past, not news. */
const RECENT_DAYS = 7;
const MAX_TITLES = 20;
const BATCH = 200;

/** Only what you do yourself in the app: imports, restores, Steam and launcher syncs and the examples are not here. */
const ACTIONS = new Set(["game.startPlaying", "game.complete", "game.bulkComplete", "game.drop", "game.shelve", "game.bulkDrop", "game.bulkShelve", "playthrough.update"]);

/** A row the change may be about, before it is read. */
interface Candidate {
  event: ProgressEvent;
  table: "playthroughs" | "completions";
  id: number;
  resumed: boolean;
}

/** What happened, worked out from what Undo would do: a `delete` is a row it added, an `update` holds the old values. */
function candidates(action: string, ops: UndoOp[]): Candidate[] {
  const added = (table: Candidate["table"]) => ops.flatMap((o) => (o.op === "delete" && o.table === table ? [o.id] : []));
  const changed = (table: Candidate["table"], was: (values: Record<string, unknown>) => boolean) =>
    ops.flatMap((o) => (o.op === "update" && o.table === table && was(o.values) ? [o.id] : []));
  const of = (event: ProgressEvent, table: Candidate["table"], ids: number[], resumed = false) => ids.map((id) => ({ event, table, id, resumed }));
  switch (action) {
    case "game.startPlaying": {
      const fresh = added("playthroughs");
      // "Continue for 100%" of a completion without a run makes one, and links the completion to it.
      const carried = changed("completions", (v) => "playthroughId" in v).length > 0;
      // A run that wasn't active before was opened again. One that was is a stray the start closed.
      const reopened = changed("playthroughs", (v) => v.active === false).filter((id) => !fresh.includes(id));
      return [...of("game.started", "playthroughs", fresh, carried), ...of("game.started", "playthroughs", reopened, true)];
    }
    case "game.complete":
    case "game.bulkComplete":
      // A carried-on run changes its old completion, maybe not at all: then the run it closed says which.
      return [
        ...of("game.completed", "completions", [...added("completions"), ...changed("completions", () => true)]),
        ...of("game.completed", "playthroughs", changed("playthroughs", (v) => v.active === true)),
      ];
    case "game.drop":
    case "game.bulkDrop":
      return of("game.dropped", "playthroughs", changed("playthroughs", (v) => v.active === true));
    case "game.shelve":
    case "game.bulkShelve":
      return of("game.shelved", "playthroughs", changed("playthroughs", (v) => v.active === true));
    case "playthrough.update":
      return of("game.story_finished", "playthroughs", changed("playthroughs", (v) => v.storyOn === null));
    default:
      return [];
  }
}

interface Happened {
  /** The run it happened to, to tell two rows about one run apart. */
  key: string;
  payload: WebhookPayload & { event: ProgressEvent; game: NonNullable<WebhookPayload["game"]>; run: NonNullable<WebhookPayload["run"]> };
  /** The run is being finished to 100%. */
  forAll: boolean;
}

/**
 * Read the rows as they are now. Null when they are gone, the game is deleted, the change no longer holds, or it is dated
 * too far back.
 */
async function happened(db: Db, c: Candidate, change: { id: number; at: Date }, today: string, timeZone: string): Promise<Happened | null> {
  const table = c.table === "completions" ? completions : playthroughs;
  const [found] = await db.select({ gameId: table.gameId }).from(table).where(eq(table.id, c.id));
  if (!found) return null;
  const [game] = await db.select().from(games).where(eq(games.id, found.gameId));
  if (!game || game.deletedAt) return null;
  const pts = await db.select().from(playthroughs).where(eq(playthroughs.gameId, game.id));
  const comps = await db.select().from(completions).where(eq(completions.gameId, game.id)).orderBy(desc(completions.completedOn), desc(completions.id));
  const done = c.event !== "game.completed" ? undefined : c.table === "completions" ? comps.find((x) => x.id === c.id) : comps.find((x) => x.playthroughId === c.id);
  const ptId = c.table === "playthroughs" ? c.id : done?.playthroughId;
  const pt = pts.find((p) => p.id === ptId);

  let day: string | null;
  if (c.event === "game.completed") {
    if (!done) return null;
    day = done.completedOn;
  } else {
    if (!pt) return null;
    if (c.event === "game.started") {
      // Moved straight back to the backlog: it wasn't started after all.
      if (!pt.active && pt.result === null && game.status !== "completed") return null;
      // Going back to a run happens now, whenever the run began.
      day = c.resumed ? todayIn(timeZone, change.at) : pt.startedOn;
    } else if (c.event === "game.story_finished") {
      if (!pt.storyOn) return null;
      day = pt.storyOn;
    } else {
      if (pt.active || pt.result !== (c.event === "game.dropped" ? "dropped" : "shelved")) return null;
      day = pt.endedOn;
    }
  }
  if (day && day < addDays(today, -RECENT_DAYS)) return null;

  const run = pt ? buildRuns(toGame(game), pts.map(toPlaythrough), comps.map(toCompletion)).find((r) => r.playthroughId === pt.id) : undefined;
  const key = pt ? `p${pt.id}` : `c${done!.id}`;
  return {
    key,
    forAll: pt?.target === "100%",
    payload: {
      // The time too: a restore starts the log's ids again, and a receiver drops an id it has seen.
      id: `${change.id}:${key}:${change.at.getTime()}`,
      event: c.event,
      at: change.at.toISOString(),
      game: { id: game.id, title: game.title, platform: game.platform, steamAppId: game.steamAppId },
      run: {
        id: pt?.id ?? null,
        name: pt?.name ?? null,
        startedOn: (done ? (done.startedOn ?? pt?.startedOn) : pt?.startedOn) ?? null,
        endedOn: (done ? done.completedOn : pt?.endedOn) ?? null,
        playedMin: (done ? done.playedMin : run?.runMin) ?? null,
        storyOn: (done ? done.storyOn : pt?.storyOn) ?? null,
        storyMin: (done ? done.storyMin : pt?.storyMin) ?? null,
        score: done?.score ?? null,
        hundredPercent: done?.hundredPercent ?? null,
        resumed: c.resumed,
      },
    },
  };
}

/** A title can hold what Discord reads as formatting. */
const plain = (s: string) =>
  s
    .replace(/[\\*_~`|<>#[\]()]/g, "\\$&")
    .replace(/^([-+]) /, "\\$1 ")
    .replace(/^(\d+)\. /, "$1\\. ");

/** "31h", "31h 30m". */
const hours = (min: number | null) => (min ? formatDuration(min).replace(/ 00m$/, "") : null);

const BULK_WORD: Partial<Record<ProgressEvent, string>> = { "game.completed": "Finished", "game.dropped": "Dropped", "game.shelved": "Shelved" };

/** The Discord message for what one change did: one game in a few words, or one list for several. */
export function progressMessage(list: Pick<Happened, "payload" | "forAll">[]): { title: string; body: string; url: string | null } {
  const [first] = list as [Pick<Happened, "payload" | "forAll">];
  const { event, game, run } = first.payload;
  if (list.length > 1) {
    const titles = list.slice(0, MAX_TITLES).map((h) => plain(h.payload.game.title.slice(0, 90)));
    if (list.length > MAX_TITLES) titles.push(`and ${list.length - MAX_TITLES} more`);
    return { title: `${BULK_WORD[event] ?? "Updated"} ${list.length} games`, body: titles.join("\n"), url: null };
  }
  const name = plain(game.title);
  const url = `/?game=${game.id}`;
  switch (event) {
    case "game.started":
      return { title: run.resumed ? `Back to ${name}${first.forAll ? " for 100%" : ""}` : `Started ${name}`, body: "", url };
    case "game.story_finished":
      return { title: `Finished the story of ${name}`, body: hours(run.storyMin) ?? "", url };
    case "game.completed":
      return { title: `Finished ${name}`, body: [hours(run.playedMin), run.score === null ? null : `${run.score}/10`, run.hundredPercent ? "100%" : null].filter(Boolean).join(", "), url };
    case "game.dropped":
      return { title: `Dropped ${name}`, body: "", url };
    case "game.shelved":
      return { title: `Shelved ${name}`, body: "", url };
  }
}

export interface AnnouncerOptions {
  db: Db;
  notifier: Notifier;
  timeZone: string;
  now?: () => Date;
  log?: (m: string) => void;
}

export function startAnnouncer(o: AnnouncerOptions) {
  const now = o.now ?? (() => new Date());
  /** The last change read (its time tells a replaced log apart). Null until the end of the log has been found. */
  let seen: { id: number; at: number } | null = null;
  let running: Promise<number> | null = null;

  async function send(change: typeof activity.$inferSelect, discordOn: boolean): Promise<number> {
    const today = todayIn(o.timeZone, now());
    const list: Happened[] = [];
    for (const c of candidates(change.action, (change.undo as StoredUndo).ops)) {
      const h = await happened(o.db, c, change, today, o.timeZone);
      if (h && !list.some((x) => x.key === h.key)) list.push(h);
    }
    if (!list.length) return 0;
    if (o.notifier.channels().webhook) for (const h of list) await o.notifier.sendWebhook(h.payload);
    if (discordOn) await o.notifier.postDiscord(progressMessage(list));
    return list.length;
  }

  /** Read what has waited long enough and send it. Returns how many events went out. */
  async function check(): Promise<number> {
    if (!seen) {
      const [last] = await o.db.select({ id: activity.id, at: activity.at }).from(activity).orderBy(desc(activity.id)).limit(1);
      seen = last ? { id: last.id, at: last.at.getTime() } : { id: 0, at: 0 };
      return 0;
    }
    if (seen.id) {
      // A restore or "Start fresh" replaces the log: whatever is in it now is new.
      const [row] = await o.db.select({ at: activity.at }).from(activity).where(eq(activity.id, seen.id));
      if (row?.at.getTime() !== seen.at) seen = { id: 0, at: 0 };
    }
    const rows = await o.db.select().from(activity).where(gt(activity.id, seen.id)).orderBy(asc(activity.id)).limit(BATCH);
    const cutoff = now().getTime() - WAIT_MS;
    let sent = 0;
    let discordOn: boolean | undefined;
    for (const row of rows) {
      if (row.at.getTime() > cutoff) break;
      // Moved past before sending, so a failure is never sent twice. It moves on with nothing to send to, too.
      seen = { id: row.id, at: row.at.getTime() };
      if (row.undoneAt || !row.undo || !ACTIONS.has(row.action)) continue;
      try {
        const { webhook, discord } = o.notifier.channels();
        discordOn ??= discord && (await getSettings(o.db)).notify.progress === true;
        if (webhook || discordOn) sent += await send(row, discordOn);
      } catch (e) {
        o.log?.(`Couldn't tell others about a change: ${(e as Error).message}`);
      }
    }
    return sent;
  }

  const runNow = () => (running ??= check().finally(() => (running = null)));
  const tick = () => void runNow().catch((e) => o.log?.(`Announcing failed: ${(e as Error).message}`));
  tick(); // finds the end of the log
  const timer = setInterval(tick, TICK_MS);
  timer.unref();
  return {
    runNow,
    stop() {
      clearInterval(timer);
    },
  };
}
