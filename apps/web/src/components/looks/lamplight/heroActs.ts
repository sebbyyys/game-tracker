/** The hero's own buttons, when they are on screen: the bottom bar stays away while they are (Bar.tsx). */
import { useSyncExternalStore } from "react";

let el: HTMLElement | null = null;
const listeners = new Set<() => void>();

export function setHeroActs(next: HTMLElement | null) {
  if (next === el) return;
  el = next;
  listeners.forEach((l) => l());
}

export const useHeroActs = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => el,
  );
