/** Simple in-memory limiter: 10 failures per key (IP or username) per 15 minutes (single process, single user). */
const WINDOW_MS = 15 * 60_000;
const MAX_FAILS = 10;
const fails = new Map<string, { count: number; first: number }>();

/** Minutes left until the key may try again, or 0 when it isn't blocked. */
export function blockedMinutes(key: string, now = Date.now()): number {
  const f = fails.get(key);
  if (f && now - f.first < WINDOW_MS && f.count >= MAX_FAILS) return Math.ceil((WINDOW_MS - (now - f.first)) / 60_000);
  return 0;
}

export function recordFail(key: string, now = Date.now()): void {
  const f = fails.get(key);
  if (!f || now - f.first >= WINDOW_MS) fails.set(key, { count: 1, first: now });
  else f.count++;
}

export const clearFails = (key: string) => void fails.delete(key);
export const resetLimiter = () => fails.clear();
