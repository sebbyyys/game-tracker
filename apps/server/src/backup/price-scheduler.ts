/**
 * Daily wishlist price refresh, next to the daily backup: after `at` (local time, default 04:00, once the backup
 * has run) queue every wishlist game once per day. The last run's date is kept in `meta` so a restart doesn't repeat it.
 * Never throws out of a timer.
 */
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { meta } from "../db/schema.ts";
import type { PriceRefresher } from "../wishlist/refresher.ts";
import { localClock } from "./scheduler.ts";

const KEY = "prices_last_run";

export interface PriceSchedulerOptions {
  db: Db;
  refresher: PriceRefresher;
  timeZone: string;
  at?: string;
  now?: () => Date;
  log?: (m: string) => void;
}

export function startPriceScheduler(o: PriceSchedulerOptions) {
  const [h, m] = (o.at ?? "04:00").split(":").map(Number);
  const atMin = (h ?? 4) * 60 + (m ?? 0);
  const now = o.now ?? (() => new Date());
  async function check(): Promise<number | null> {
    const clock = localClock(now(), o.timeZone);
    if (clock.minutes < atMin) return null;
    const [row] = await o.db.select().from(meta).where(eq(meta.key, KEY));
    if (row?.value === clock.date) return null;
    const n = await o.refresher.enqueueAll();
    await o.db.insert(meta).values({ key: KEY, value: clock.date }).onConflictDoUpdate({ target: meta.key, set: { value: clock.date } });
    o.log?.(`Queued daily price check for ${n} wishlist game${n === 1 ? "" : "s"}.`);
    return n;
  }
  const tick = () => void check().catch((e) => o.log?.(`Daily price check failed: ${(e as Error).message}`));
  const first = setTimeout(tick, 5_000);
  first.unref();
  const interval = setInterval(tick, 10 * 60 * 1000);
  interval.unref();
  return {
    runNow: check,
    stop() {
      clearTimeout(first);
      clearInterval(interval);
    },
  };
}
