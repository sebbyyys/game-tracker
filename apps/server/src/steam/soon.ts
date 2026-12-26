/**
 * A Steam read soon after games close: about 30 seconds on, and while Steam shows nothing new for them again at about 3
 * and 10 minutes, then no more. Never more than one read a minute.
 */

/** Each wait follows the read before it: about 30 seconds, 3 minutes and 10 minutes after the ask. */
const WAITS_MS = [30_000, 150_000, 420_000];
const GAP_MS = 60_000;

/** The apps asked about, each with Steam's total from before (looked up by the first read). */
export type Asked = Map<number, number | undefined>;

export class SoonReads {
  private apps: Asked = new Map();
  private timer: NodeJS.Timeout | undefined;
  private due = 0;
  private lastRead = 0;
  private step = 0;
  private reading = false;
  private askedAgain = false;
  private stopped = false;
  /** One sync; true when Steam shows something new for one of the apps. */
  private read: (apps: Asked) => Promise<boolean>;

  constructor(read: (apps: Asked) => Promise<boolean>) {
    this.read = read;
  }

  ask(appIds: number[]) {
    if (this.stopped || !appIds.length) return;
    for (const id of appIds) this.apps.set(id, undefined);
    this.askedAgain = true;
    this.step = 0;
    this.plan();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private plan() {
    if (this.stopped || this.reading || !this.apps.size) return;
    const at = Math.max(Date.now() + WAITS_MS[this.step]!, this.lastRead + GAP_MS);
    // A read already waiting is joined; it only ever moves sooner.
    if (this.timer && this.due <= at) return;
    clearTimeout(this.timer);
    this.due = at;
    this.timer = setTimeout(() => void this.go(), at - Date.now());
    this.timer.unref();
  }

  private async go() {
    this.timer = undefined;
    this.reading = true;
    this.askedAgain = false;
    this.lastRead = Date.now();
    // A read that fails counts as nothing new; the sync logs its own errors.
    const gained = await this.read(this.apps).catch(() => false);
    this.reading = false;
    // Asked again meanwhile: start over. Otherwise done once something showed, or after the last read.
    if (!this.askedAgain) {
      if (gained || this.step === WAITS_MS.length - 1) this.apps.clear();
      else this.step++;
    }
    this.plan();
  }
}
