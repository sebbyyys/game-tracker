/**
 * Stale-game nudges and the weekly digest, on one timer (every 30 minutes, first check 3 minutes after start). Both wait
 * until `at` local time; the digest also waits for its day and hour from Settings → Notifications and goes out once a day
 * at most (the date sent is kept in `meta`). Each is on by default when a phone or Discord channel is set up.
 */
import { eq } from "drizzle-orm";
import { weekStartOf, addDays } from "@gt/core";
import type { Db } from "../db/client.ts";
import { meta } from "../db/schema.ts";
import { localClock } from "../backup/scheduler.ts";
import { getSettings } from "../services/settings.ts";
import { buildDigest, gatherDigest } from "./digest.ts";
import type { Notifier } from "./notifier.ts";
import { planStale, readStaleState, staleBody, staleCandidates, writeStaleState } from "./stale.ts";

const DIGEST_KEY = "notify_digest_last";

const hasChannel = (n: Notifier) => {
  const c = n.channels();
  return c.ntfy || c.discord;
};

/** Send the stale nudges that are due. Returns how many went out. */
export async function sendStaleNudges(db: Db, notifier: Notifier, today: string): Promise<number> {
  const s = await getSettings(db);
  if (!(s.notify.stale ?? hasChannel(notifier))) return 0;
  const { send, state } = planStale(await staleCandidates(db), s.staleAfterDays, today, await readStaleState(db));
  // Save first so a crash mid-send can't repeat a nudge.
  await writeStaleState(db, state);
  for (const h of send) {
    await notifier.notify({
      kind: "stale",
      gameId: h.gameId,
      title: `Still playing ${h.title}?`,
      body: staleBody(h.idleDays),
      url: `/playing?game=${h.gameId}`,
      actionLabel: "Open game",
    });
  }
  return send.length;
}

/** Build the digest and send it. `partial` covers the week so far (a test); otherwise the week that just ended. */
export async function sendDigest(db: Db, notifier: Notifier, today: string, partial: boolean) {
  const ref = partial ? today : addDays(weekStartOf(today), -1);
  const d = buildDigest(await gatherDigest(db, ref));
  return notifier.notify({ kind: "digest", title: d.title, body: d.body, url: "/", actionLabel: "Open tracker", markdown: true });
}

/** Monday = 1 … Sunday = 7 for a yyyy-mm-dd. */
export const isoWeekday = (date: string) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

/** Send the digest when today is its day, the hour has come and it hasn't gone out today. Returns whether it was sent. */
export async function sendDigestIfDue(db: Db, notifier: Notifier, clock: { date: string; minutes: number }): Promise<boolean> {
  const s = await getSettings(db);
  if (!(s.notify.digest ?? hasChannel(notifier))) return false;
  if (isoWeekday(clock.date) !== s.notify.digestDay || clock.minutes < s.notify.digestHour * 60) return false;
  const [row] = await db.select().from(meta).where(eq(meta.key, DIGEST_KEY));
  if (row?.value === clock.date) return false;
  await db.insert(meta).values({ key: DIGEST_KEY, value: clock.date }).onConflictDoUpdate({ target: meta.key, set: { value: clock.date } });
  await sendDigest(db, notifier, clock.date, false);
  return true;
}

export interface NudgeSchedulerOptions {
  db: Db;
  notifier: Notifier;
  timeZone: string;
  /** Stale nudges don't go out before this local time (HH:MM). Default 09:00. */
  at?: string;
  firstMs?: number;
  now?: () => Date;
  log?: (m: string) => void;
}

export function startNudgeScheduler(o: NudgeSchedulerOptions) {
  const [h, m] = (o.at ?? "09:00").split(":").map(Number);
  const atMin = (h ?? 9) * 60 + (m ?? 0);
  const now = o.now ?? (() => new Date());
  async function check(): Promise<{ stale: number; digest: boolean }> {
    const clock = localClock(now(), o.timeZone);
    const stale = clock.minutes >= atMin ? await sendStaleNudges(o.db, o.notifier, clock.date) : 0;
    if (stale) o.log?.(`Sent ${stale} stale-game nudge${stale === 1 ? "" : "s"}.`);
    const digest = await sendDigestIfDue(o.db, o.notifier, clock);
    if (digest) o.log?.("Sent the weekly digest.");
    return { stale, digest };
  }
  const tick = () => void check().catch((e) => o.log?.(`Nudge check failed: ${(e as Error).message}`));
  const first = setTimeout(tick, o.firstMs ?? 180_000);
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
