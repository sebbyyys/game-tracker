import { ART_KINDS } from "@gt/core";

/**
 * What a read-only API token may read: GET (and so HEAD) on these paths, and nothing else.
 *
 * It is a list of what is allowed, not of what is refused, so a route added later is closed to read-only tokens until
 * someone decides otherwise. Before adding one, check that its GET only reads: nothing secret or about an account or the
 * server's setup in the answer, no other service contacted, and nothing written to the database or disk. That last one
 * keeps /api/achievements/{id}/icon off: it downloads the icon from Steam and keeps a copy.
 */
export const READ_ONLY_PATHS = [
  "/api/counts",
  "/api/stats",
  "/api/stats/charts",
  "/api/stats/insights",
  "/api/games",
  "/api/games/index",
  "/api/games/{id}",
  "/api/games/{id}/related",
  "/api/games/{id}/run-events",
  "/api/games/{id}/price-history",
  "/api/games/{id}/art/{kind}",
  "/api/views/backlog",
  "/api/views/playing",
  "/api/views/completed",
  "/api/completions",
  "/api/sessions",
  "/api/calendar",
  "/api/calendar/releases.ics",
  "/api/releases/upcoming",
  "/api/achievements",
  "/api/achievements/summary",
  "/api/lists",
  "/api/lists/best",
  "/api/lists/{id}",
  "/api/lists/{id}/cover",
  "/api/wishlist",
  "/api/tags",
  "/api/platforms",
  "/api/platforms/icon/{id}",
  "/api/pick",
  "/api/wrapped",
  "/api/wrapped/{year}",
] as const;

const PARTS: Record<string, string> = { "{id}": "[0-9]+", "{year}": "[0-9]+", "{kind}": `(?:${ART_KINDS.join("|")})` };
/** Each matches a whole path and nothing longer or shorter. */
const PATTERNS = READ_ONLY_PATHS.map((p) => new RegExp(`^${p.replace(/\./g, "\\.").replace(/\{\w+\}/g, (part) => PARTS[part]!)}$`));

/** `path` is the one the router matches on, without BASE_PATH, so the two can't disagree about what is being asked for. */
export const readOnlyMayRead = (path: string): boolean => PATTERNS.some((p) => p.test(path));
