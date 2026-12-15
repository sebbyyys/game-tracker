import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "./api.ts";
import type { Game } from "./types.ts";

/** GET /api/enrich/sources: which outside sources are set up (from the server's env; never the keys). */
export interface EnrichSources {
  enrich: boolean;
  steam: boolean;
  igdb: boolean;
  steamgriddb: boolean;
  itad: boolean;
  ggdeals: boolean;
  wikipedia: boolean;
}

export const useEnrichSources = () =>
  useQuery({ queryKey: ["data", "enrich", "sources"] as const, queryFn: () => api<EnrichSources>("/api/enrich/sources"), staleTime: 30_000 });

/** Round 4 game fields; optional until every layer has them. */
export type GameExtra = Game & {
  releaseDate?: string | null;
  steamPlaytimeMin?: number | null;
  steamLastPlayedOn?: string | null;
  igdbId?: number | null;
};

/** POST /api/games/{id}/details response. */
export interface DetailsFill {
  result: Game;
  activityId: number | null;
  filled: string[];
}

const LABELS: Record<string, string> = {
  releaseYear: "release year",
  releaseDate: "release date",
  genre: "genre",
  type: "type",
  hltbMainMin: "lengths",
  hltbExtraMin: "lengths",
  hltb100Min: "lengths",
  steamAppId: "Steam page",
  igdbId: "IGDB page",
};

/** ["releaseYear","genre"] → "release year and genre". */
export function filledText(filled: string[]): string {
  const words = [...new Set(filled.map((f) => LABELS[f] ?? f))];
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** The 409 the server sends when lookups are off. */
export const lookupsOff = (e: unknown) => e instanceof ApiError && e.status === 409;
export const LOOKUPS_OFF_TEXT = "Lookups are turned off. Set ENRICH=on in the server's .env and restart it.";
