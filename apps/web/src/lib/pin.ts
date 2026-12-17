import { useEffect, useSyncExternalStore } from "react";

const KEY = "gt.playing.pinned";
const listeners = new Set<() => void>();

function read(): number | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

let current = read();

function emit(): void {
  for (const l of listeners) l();
}

/** Pin a Now playing game to the top section (null clears). Stored in this browser only. */
export function setPinned(id: number | null): void {
  current = id;
  try {
    if (id == null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(id));
  } catch {
    /* storage unavailable: keep in memory */
  }
  emit();
}

export function getPinned(): number | null {
  return current;
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      current = read();
      cb();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

export function usePinned(): number | null {
  return useSyncExternalStore(subscribe, getPinned, () => null);
}

/** Clears the pin once its game is no longer among the Now playing games. Pass undefined while they are still loading. */
export function usePinCleanup(playingGameIds: readonly number[] | undefined): void {
  const pinned = usePinned();
  const gone = pinned != null && playingGameIds != null && !playingGameIds.includes(pinned);
  useEffect(() => {
    if (gone) setPinned(null);
  }, [gone]);
}
