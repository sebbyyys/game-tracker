import type { GameType } from "@gt/core";
import { matchPlatform } from "./platform.ts";
import type { Candidate } from "./types.ts";

export interface Prefill {
  title: string;
  year: string;
  platform: string;
  genre: string;
  type: GameType;
  igdbId: number | null;
  steamAppId: number | null;
  mainMin: number | null;
  extraMin: number | null;
  fullMin: number | null;
}

/** What picking a candidate puts into the Add game form. Platform is left empty unless it matches one of the user's own. */
export function prefillFrom(c: Candidate, myPlatforms: string[]): Prefill {
  return {
    title: c.title,
    year: c.year == null ? "" : String(c.year),
    platform: matchPlatform(c.platforms, myPlatforms),
    genre: c.genres[0] ?? "",
    type: c.isDlc ? "DLC" : "Game",
    igdbId: c.igdbId,
    steamAppId: c.steamAppId,
    mainMin: c.times?.mainMin ?? null,
    extraMin: c.times?.extraMin ?? null,
    fullMin: c.times?.fullMin ?? null,
  };
}
