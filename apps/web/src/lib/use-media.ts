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
