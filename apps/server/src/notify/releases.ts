/**
 * Launch-day notifications and the upcoming list. A game whose release date is today (in the server's time zone), that isn't
 * deleted or completed and hasn't been notified yet gets one "is out today" notification. Changing a release date resets that
 * (see services/games.ts and enrich/details.ts). Only exact dates notify; a bare release year never does.
 */
import { and, asc, desc, eq, gte, isNull, lt, ne, or, sql } from "drizzle-orm";
import { addDays, type ReleaseEvent } from "@gt/core";
import type { Db } from "../db/client.ts";
import { games } from "../db/schema.ts";
import { localClock } from "../backup/scheduler.ts";
import type { Notifier } from "./notifier.ts";

export interface UpcomingRelease {
  gameId: number;
  title: string;
  releaseDate: string | null;
  releaseYear: number | null;
  owned: boolean;
  status: "backlog" | "playing" | "completed";
}

const columns = { id: games.id, title: games.title, date: games.releaseDate, year: games.releaseYear, owned: games.owned, status: games.status };

const toUpcoming = (r: { id: number; title: string; date: string | null; year: number | null; owned: boolean; status: string }): UpcomingRelease => ({
  gameId: r.id,
  title: r.title,
  releaseDate: r.date,
  releaseYear: r.year ?? (r.date ? Number(r.date.slice(0, 4)) : null),
  owned: r.owned,
  status: r.status as UpcomingRelease["status"],
});

const tracked = () => and(isNull(games.deletedAt), ne(games.status, "completed"));

/** Tracked games (not deleted or completed) releasing today or later, then undated ones from this year on; unknown dates last. */
export async function listUpcoming(db: Db, today: string): Promise<UpcomingRelease[]> {
  const year = Number(today.slice(0, 4));
  const rows = await db
    .select(columns)
    .from(games)
    .where(and(tracked(), or(gte(games.releaseDate, today), and(isNull(games.releaseDate), gte(games.releaseYear, year)))))
    .orderBy(sql`${games.releaseDate} asc nulls last`, asc(games.releaseYear), asc(games.titleKey), asc(games.id));
  return rows.map(toUpcoming);
}

/** Tracked games that came out in the `days` days before today, newest first. Today's releases are in `listUpcoming`. */
export async function listRecent(db: Db, today: string, days: number): Promise<UpcomingRelease[]> {
  const rows = await db
    .select(columns)
    .from(games)
    .where(and(tracked(), gte(games.releaseDate, addDays(today, -days)), lt(games.releaseDate, today)))
    .orderBy(desc(games.releaseDate), asc(games.titleKey), asc(games.id));
  return rows.map(toUpcoming);
}

/** How long a game that came out stays in the calendar feed. */
export const CALENDAR_PAST_DAYS = 60;

/**
 * What the calendar feed and file carry: tracked games with an exact date from CALENDAR_PAST_DAYS before today on, and nothing
 * about them beyond what an event says. `wishlistOnly` keeps the backlog games you don't own.
 */
export async function listCalendarReleases(db: Db, today: string, { wishlistOnly = false } = {}): Promise<ReleaseEvent[]> {
  const rows = await db
    .select({ gameId: games.id, title: games.title, releaseDate: games.releaseDate, owned: games.owned, status: games.status, updatedAt: games.updatedAt })
    .from(games)
    .where(and(tracked(), gte(games.releaseDate, addDays(today, -CALENDAR_PAST_DAYS)), wishlistOnly ? and(eq(games.status, "backlog"), eq(games.owned, false)) : undefined))
    .orderBy(asc(games.releaseDate), asc(games.titleKey), asc(games.id));
  return rows.map((r) => ({ ...r, releaseDate: r.releaseDate! }));
}

/** Notify games releasing today. Returns how many notifications were sent. */
export async function notifyReleases(db: Db, notifier: Notifier, today: string): Promise<number> {
  const due = await db
    .select({ id: games.id, title: games.title, owned: games.owned, status: games.status })
    .from(games)
    .where(and(isNull(games.deletedAt), ne(games.status, "completed"), eq(games.releaseDate, today), isNull(games.releaseNotifiedAt)))
    .orderBy(asc(games.id));
  let n = 0;
  for (const g of due) {
    // Claim it first so a second run (or a restart mid-send) never notifies twice.
    const claimed = await db
      .update(games)
      .set({ releaseNotifiedAt: new Date(), updatedAt: sql`${games.updatedAt}` })
      .where(and(eq(games.id, g.id), isNull(games.releaseNotifiedAt)))
      .returning({ id: games.id });
    if (claimed.length === 0) continue;
    const wishlist = g.status === "backlog" && !g.owned;
    await notifier.notify({
      kind: "release",
      gameId: g.id,
      title: `${g.title} is out today`,
      body: `It's in your ${wishlist ? "Wishlist" : g.status === "playing" ? "Now playing" : "Backlog"}.`,
      url: wishlist ? "/wishlist" : "/backlog",
    });
    n++;
  }
  return n;
}

export interface ReleaseSchedulerOptions {
  db: Db;
  notifier: Notifier;
  timeZone: string;
  /** Don't notify before this local time (HH:MM), so a launch doesn't ping at midnight. Default 08:00. */
  at?: string;
  /** First check after this many ms (default 2 minutes). */
  firstMs?: number;
  now?: () => Date;
  log?: (m: string) => void;
}

/** Check ~2 minutes after start and then every 30 minutes; each check only acts from `at` on the release day. */
export function startReleaseScheduler(o: ReleaseSchedulerOptions) {
  const [h, m] = (o.at ?? "08:00").split(":").map(Number);
  const atMin = (h ?? 8) * 60 + (m ?? 0);
  const now = o.now ?? (() => new Date());
  async function check(): Promise<number> {
    const clock = localClock(now(), o.timeZone);
    if (clock.minutes < atMin) return 0;
    const n = await notifyReleases(o.db, o.notifier, clock.date);
    if (n) o.log?.(`Sent ${n} launch-day notification${n === 1 ? "" : "s"}.`);
    return n;
  }
  const tick = () => void check().catch((e) => o.log?.(`Launch-day check failed: ${(e as Error).message}`));
  const first = setTimeout(tick, o.firstMs ?? 120_000);
  first.unref();
  const interval = setInterval(tick, 30 * 60_000);
  interval.unref();
  return {
    runNow: check,
    stop() {
      clearTimeout(first);
      clearInterval(interval);
    },
  };
}
