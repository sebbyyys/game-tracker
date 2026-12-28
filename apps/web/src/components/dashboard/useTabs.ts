import { useEffect, useRef, useState, type KeyboardEvent } from "react";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * A strip of tabs that remembers the chosen one under `key`. Arrow keys, Home and End move between them, and on a narrow
 * screen the strip scrolls to keep the chosen one in view, without moving the page. A tab button's id is `prefix` + its id.
 */
export function useTabs<T extends string>(key: string, ids: readonly T[], prefix: string) {
  const [want, setWant] = useState(() => read(key));
  const strip = useRef<HTMLDivElement>(null);
  const tab = ids.find((id) => id === want) ?? ids[0]!;
  /** The tab so many places on, going round. */
  const step = (by: number) => ids[(ids.indexOf(tab) + by + ids.length) % ids.length]!;
  const choose = (id: T) => {
    setWant(id);
    try {
      localStorage.setItem(key, id);
    } catch {
      /* storage full or blocked: the tab still works for this visit */
    }
  };
  const onKey = (e: KeyboardEvent) => {
    const next = e.key === "ArrowRight" ? step(1) : e.key === "ArrowLeft" ? step(-1) : e.key === "Home" ? ids[0]! : e.key === "End" ? ids.at(-1)! : null;
    if (next === null) return;
    e.preventDefault();
    choose(next);
    document.getElementById(prefix + next)?.focus();
  };
  useEffect(() => {
    const el = strip.current;
    const on = document.getElementById(prefix + tab);
    if (!el || !on) return;
    const left = on.offsetLeft - el.offsetLeft;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (left + on.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = left + on.offsetWidth - el.clientWidth;
  }, [prefix, tab]);
  return { tab, choose, step, onKey, strip };
}
