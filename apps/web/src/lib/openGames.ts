import { useSyncExternalStore } from "react";
import { lookOf, type OpenIn, type Style } from "./looks.ts";

/** Where a game's details open: a window in the middle or the panel at the side. Each look remembers its own, on this device. */
export type { OpenIn };
export const openKey = (look: Style) => `gt-open-${look}`;

const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function readOpenIn(look: Style): OpenIn {
  try {
    const v = localStorage.getItem(openKey(look));
    if (v === "middle" || v === "side") return v;
  } catch {}
  return lookOf(look).opensIn;
}

export function setOpenIn(look: Style, v: OpenIn) {
  try {
    localStorage.setItem(openKey(look), v);
  } catch {}
  listeners.forEach((l) => l());
}

export const useOpenIn = (look: Style): OpenIn => useSyncExternalStore(subscribe, () => readOpenIn(look));
