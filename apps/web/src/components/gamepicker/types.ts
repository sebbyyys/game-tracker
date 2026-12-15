/** One search result from GET /api/gameinfo/search (mirrors the server's GameInfoCandidate). */
export interface Candidate {
  /** Null for Steam-only results. */
  igdbId: number | null;
  title: string;
  year: number | null;
  platforms: string[];
  genres: string[];
  /** IGDB lists it as DLC or an expansion. */
  isDlc: boolean;
  summary: string | null;
  /** IGDB total rating, 0 to 100. */
  rating: number | null;
  coverImageId: string | null;
  steamAppId: number | null;
  /** Wikipedia page for results no store or IGDB lists (GTA VI); its picture is served by /api/gameinfo/wiki-cover/{pageId}. */
  wikiPageId?: number | null;
  /** IGDB time-to-beat in minutes: main story, main + extra, 100%. */
  times: { mainMin: number | null; extraMin: number | null; fullMin: number | null } | null;
  alreadyInTracker: { gameId: number; status: "backlog" | "playing" | "completed"; owned: boolean } | null;
}

export interface GameSearchResponse {
  source: "igdb" | "steam";
  results: Candidate[];
}

/** The slice of a candidate worth remembering next to a lookup item, so its card can show the art and details later. */
export type PickMeta = Pick<Candidate, "igdbId" | "title" | "year" | "platforms" | "genres" | "summary" | "rating" | "coverImageId" | "steamAppId" | "wikiPageId">;
