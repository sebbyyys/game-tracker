import { useSyncExternalStore } from "react";

const KEY = "gt-platform-icons";
const listeners = new Set<() => void>();
const read = (): boolean => document.documentElement.dataset.platformIcons !== "off";

function apply(on: boolean) {
  document.documentElement.dataset.platformIcons = on ? "on" : "off";
}
// Applied as soon as this module loads, so icons never flash on for someone who turned them off.
try {
  apply(localStorage.getItem(KEY) !== "off");
} catch {}

/** Show or hide every platform icon (remembered in this browser only). Hidden by CSS, so it applies at once. */
export function setShowPlatformIcons(on: boolean) {
  apply(on);
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {}
  listeners.forEach((l) => l());
}

export function useShowPlatformIcons(): boolean {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, read);
}
