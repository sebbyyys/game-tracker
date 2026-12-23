/** Any button can open the one share dialog: a finished run, or a year. */
import { useSyncExternalStore } from "react";

export type ShareRequest = { kind: "game"; gameId: number; completionId: number } | { kind: "year"; year: number };
export type OpenShare = ShareRequest & { n: number };

let current: OpenShare | null = null;
let count = 0;
const listeners = new Set<() => void>();
const set = (next: OpenShare | null) => {
  current = next;
  listeners.forEach((l) => l());
};

export const openShare = (request: ShareRequest) => set({ ...request, n: ++count });
export const closeShare = () => set(null);
export const useShareRequest = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
