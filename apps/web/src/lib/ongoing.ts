import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { api } from "./api.ts";
import { keys } from "./queries.ts";
import type { Game } from "./types.ts";

/** Which games a list shows: every game, only ones that can be finished, or only ongoing ones. */
export type Kind = "all" | "finishable" | "ongoing";
export const KINDS: [Kind, string][] = [
  ["all", "All"],
  ["finishable", "Finishable"],
  ["ongoing", "Ongoing"],
];
export const isKind = (v: unknown): v is Kind => v === "all" || v === "finishable" || v === "ongoing";
export const matchesKind = (kind: Kind, ongoing: boolean) => kind === "all" || (kind === "ongoing" ? ongoing : !ongoing);

/** A list's Kind filter, remembered in localStorage under `key`. */
export function useKindPref(key: string): [Kind, (k: Kind) => void] {
  const [kind, set] = useState<Kind>(() => {
    try {
      const v = localStorage.getItem(key);
      return isKind(v) ? v : "all";
    } catch {
      return "all";
    }
  });
  const update = useCallback(
    (k: Kind) => {
      set(k);
      try {
        localStorage.setItem(key, k);
      } catch {
        /* private mode: the choice lasts for this visit */
      }
    },
    [key],
  );
  return [kind, update];
}

/** Show the "Steam lists this as ..." hint only while it is still open. */
export const showsOngoingHint = (g: Pick<Game, "ongoing" | "ongoingHint" | "ongoingReviewed">) => !!g.ongoingHint && !g.ongoingReviewed && !g.ongoing;

/** Games Steam suggests might be ongoing, not yet reviewed (one small request). */
export const useOngoingSuggestions = () =>
  useQuery({ queryKey: [...keys.games("suggestOngoing")] as const, queryFn: () => api<Game[]>("/api/games", { query: { suggestOngoing: "1" } }) });
