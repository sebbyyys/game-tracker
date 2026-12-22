import { useSyncExternalStore } from "react";

/** Live media-query match (re-renders when it changes, e.g. on rotate or resize). */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
  );
}

/** Phone layout breakpoint used across the app (matches the CSS). */
export const usePhone = () => useMedia("(max-width: 760px)");

/** Narrower than 768px: the screens the rules in styles/phone.css apply to. */
export const useSmallScreen = () => useMedia("(max-width: 767px)");
