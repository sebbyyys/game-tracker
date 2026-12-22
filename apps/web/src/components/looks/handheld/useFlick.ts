import { useCallback, useEffect, useRef, useState } from "react";
import { flickDelay, flickPath } from "./lib.ts";

/**
 * "Pick for me": lights one item after another and slows onto the winner. The winner is chosen by the caller before the
 * flick starts; with reduced motion it lands at once. `lit` is the lit id, `busy` while it is still moving.
 */
export function useFlick() {
  const [lit, setLit] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const flick = useCallback((ids: readonly number[], winner: number, done: (id: number) => void) => {
    clearTimeout(timer.current);
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const path = reduce ? [winner] : flickPath(ids.length, winner);
    let i = 0;
    const step = () => {
      const id = ids[path[i]!]!;
      setLit(id);
      if (i === path.length - 1) {
        setBusy(false);
        done(id);
        return;
      }
      i += 1;
      timer.current = setTimeout(step, flickDelay(i, path.length));
    };
    if (!path.length) return;
    setBusy(true);
    step();
  }, []);
  const clear = useCallback(() => setLit(null), []);
  return { lit, busy, flick, clear };
}
