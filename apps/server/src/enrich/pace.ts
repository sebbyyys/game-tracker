/**
 * When a background lookup (game details, Linux compatibility) may run:
 *  - kicks are grouped into one run, and a kick that lands during a run causes one more run afterwards;
 *  - after `cap` games it rests for `restMs`, however many kicks arrive (a quiet spell that long starts the count again);
 *  - after a busy source it waits `restMs`, doubling each time up to an hour; kicks don't shorten that.
 */
const MAX_HOLD_MS = 3600_000;

export class Pace {
  private run: () => Promise<unknown>;
  private kickMs: number;
  private restMs: number;
  private cap: number;
  private timer: NodeJS.Timeout | undefined;
  private active = false;
  private again = false;
  private stopped = false;
  private used = 0;
  private lastEnd = 0;
  private strikes = 0;
  private holdUntil = 0;

  constructor(o: { run: () => Promise<unknown>; kickMs: number; restMs: number; cap: number }) {
    this.run = o.run;
    this.kickMs = o.kickMs;
    this.restMs = o.restMs;
    this.cap = o.cap;
  }

  /** Something changed: run soon. */
  kick(): void {
    if (this.active) this.again = true;
    else this.later(this.kickMs);
  }

  /** Claim a run: how many games it may look up. 0 = not now (one is running, or a later run is scheduled). */
  begin(): number {
    if (this.active) {
      this.again = true;
      return 0;
    }
    const now = Date.now();
    if (now - this.lastEnd >= this.restMs) this.used = 0;
    const wait = Math.max(this.holdUntil - now, this.used >= this.cap ? this.lastEnd + this.restMs - now : 0);
    if (wait > 0) {
      this.later(wait);
      return 0;
    }
    this.active = true;
    return this.cap - this.used;
  }

  /** The claimed run is over: `tried` games were looked up, `more` are still due, `busy` = a source asked us to wait. */
  end(r: { tried: number; more: boolean; busy: boolean }): void {
    const again = this.again;
    this.active = false;
    this.again = false;
    this.used += r.tried;
    this.lastEnd = Date.now();
    if (r.busy) {
      const wait = Math.min(this.restMs * 2 ** this.strikes++, MAX_HOLD_MS);
      this.holdUntil = this.lastEnd + wait;
      this.replace(wait);
      return;
    }
    this.strikes = 0;
    if (r.more) this.replace(this.restMs);
    else if (again) this.later(this.kickMs);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private later(ms: number): void {
    if (this.timer || this.stopped) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.run().catch(() => {});
    }, ms);
    this.timer.unref();
  }

  private replace(ms: number): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.later(ms);
  }
}
