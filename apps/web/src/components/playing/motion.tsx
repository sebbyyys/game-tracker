import { useEffect, useRef, useState } from "react";
import { CountUp } from "../ui.tsx";

const seen = new Set<string>();

/**
 * True on the first mount of `key` in this browser session, then false for every later mount.
 * Reveals, count-ups and chart grow-ins use it so they play once and don't replay on a refetch or when you come back to a page.
 */
export function useFirstVisit(key: string): boolean {
  const [first] = useState(() => !seen.has(key));
  useEffect(() => {
    seen.add(key);
  }, [key]);
  return first;
}

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Counts up once per session (see `useFirstVisit`); afterwards it is plain text, so a refetch never re-animates it. */
export function Count({ id, to, format, end }: { id: string; to: number; format?: (n: number) => string; end?: boolean }) {
  const first = useFirstVisit(`count:${id}`);
  const f = format ?? ((n: number) => Math.round(n).toLocaleString());
  return first ? <CountUp to={to} format={f} end={end} /> : <>{f(to)}</>;
}

/**
 * Follows `to`, easing between values when it changes (a "+30m" rolls the numbers). Mounts at `to`, with no animation.
 * `ms` stays inside the 300 ms motion budget; reduced motion jumps.
 */
export function useTween(to: number | null, ms = 280): number | null {
  const [v, setV] = useState<number | null>(to);
  const shown = useRef<number | null>(to);
  useEffect(() => {
    if (to == null || shown.current == null || reduced()) {
      shown.current = to;
      setV(to);
      return;
    }
    if (shown.current === to) return;
    const a = shown.current;
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      const cur = p >= 1 ? to : a + (to - a) * (1 - (1 - p) ** 3);
      shown.current = cur;
      setV(cur);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms]);
  return v;
}
