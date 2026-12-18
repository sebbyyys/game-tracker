import { useSyncExternalStore } from "react";

/** "Show hidden achievement descriptions" (Settings > Achievements). Remembered in this browser; off by default. */
export const SHOW_HIDDEN_KEY = "gt.ach.showHidden";
const EVENT = "gt-ach-show-hidden";

const read = () => {
  try {
    return localStorage.getItem(SHOW_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
};
const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
};

export function setShowHidden(on: boolean) {
  try {
    localStorage.setItem(SHOW_HIDDEN_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(EVENT));
}
export const useShowHidden = (): boolean => useSyncExternalStore(subscribe, read, () => false);
