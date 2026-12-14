import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { apiError } from "../http/errors.ts";
import type { AppEnv } from "../http/context.ts";
import { ErrorSchema, errorResponses, json } from "../http/schemas.ts";
import { downloadSteamArt, HttpClient } from "../enrich/sources.ts";
import { AuthError, TransientError } from "../wishlist/http.ts";
import { isDlcType, type IgdbRichGame, type IgdbTimes } from "../wishlist/igdb.ts";
import { findInTracker } from "../wishlist/service.ts";

const TAG = "Game info";
const { 400: e400, 401: e401 } = errorResponses;
const e503 = { description: "Lookups are off or not set up", content: { "application/json": { schema: ErrorSchema } } };
const e502 = { description: "The outside service couldn't be reached", content: { "application/json": { schema: ErrorSchema } } };

const TrackerMatchModel = z
  .object({ gameId: z.number().int(), status: z.enum(["backlog", "playing", "completed"]), owned: z.boolean() })
  .nullable();

const CandidateModel = z
  .object({
    igdbId: z.number().int().nullable().openapi({ description: "Null for Steam-only results." }),
    title: z.string(),
    year: z.number().int().nullable(),
    platforms: z.array(z.string()),
    genres: z.array(z.string()),
    isDlc: z.boolean().openapi({ description: "IGDB lists it as DLC or an expansion (the tracker's type DLC)." }),
    summary: z.string().nullable().openapi({ description: "Trimmed to about 400 characters." }),
    rating: z.number().int().nullable().openapi({ description: "IGDB total rating, 0 to 100." }),
    coverImageId: z.string().nullable().openapi({ description: "Use GET /api/igdb/cover/{imageId}." }),
    steamAppId: z.number().int().nullable().openapi({ description: "When there is no cover, GET /api/gameinfo/steam-header/{appId} serves the Steam header." }),
    times: z
      .object({ mainMin: z.number().int().nullable(), extraMin: z.number().int().nullable(), fullMin: z.number().int().nullable() })
      .nullable()
      .openapi({ description: "IGDB time-to-beat in minutes: main story, main + extra, 100%. Not HowLongToBeat." }),
    alreadyInTracker: TrackerMatchModel,
  })
  .openapi("GameInfoCandidate");

export type Candidate = z.infer<typeof CandidateModel>;

const LIMIT = 8;
const SUMMARY_MAX = 400;
const CACHE_MS = 5 * 60_000;
const CACHE_MAX = 100;

/** Steam is the fallback source; tests swap the client for one with a mocked fetch. */
const steam = { http: new HttpClient() };
export const setGameinfoHttp = (http: HttpClient) => {
  steam.http = http;
  searchCache.clear();
  headerCache.clear();
};

const searchCache = new Map<string, { at: number; value: { source: "igdb" | "steam"; results: Omit<Candidate, "alreadyInTracker">[] } }>();
const headerCache = new Map<number, { bytes: Uint8Array; ext: "jpg" | "png" | "webp" } | null>();
const HEADER_CACHE_MAX = 60;

export function trimSummary(s: string | null | undefined): string | null {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (t.length <= SUMMARY_MAX) return t;
  const cut = t.slice(0, SUMMARY_MAX);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > SUMMARY_MAX * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:!?-]+$/, "")}…`;
}

const toCandidate = (g: IgdbRichGame, times: IgdbTimes | undefined): Omit<Candidate, "alreadyInTracker"> => ({
  igdbId: g.igdbId,
  title: g.title,
  year: g.year,
  platforms: g.platforms,
  genres: g.genres,
  isDlc: isDlcType(g.gameType),
  summary: trimSummary(g.summary),
  rating: g.rating,
  coverImageId: g.coverImageId,
  steamAppId: g.steamAppId,
  times: times ?? null,
});

async function steamSearch(q: string): Promise<Omit<Candidate, "alreadyInTracker">[]> {
  const params = new URLSearchParams({ term: q, cc: "GB", l: "english" });
  const res = await steam.http.json<{ items?: { type?: string; id?: number; name?: string }[] }>(`https://store.steampowered.com/api/storesearch/?${params}`);
  return (res.items ?? [])
    .filter((i): i is { type: string; id: number; name: string } => i.type === "app" && typeof i.id === "number" && typeof i.name === "string")
    .slice(0, LIMIT)
    .map((i) => ({ igdbId: null, title: i.name, year: null, platforms: [], genres: [], isDlc: false, summary: null, rating: null, coverImageId: null, steamAppId: i.id, times: null }));
}

export function registerGameInfoRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/gameinfo/search",
      tags: [TAG],
      summary: "Search for a game to add",
      description:
        "Rich candidates for the add-game picker: IGDB details (cover, year, platforms, genres, summary, rating, Steam app id) plus IGDB's time-to-beat figures (not HowLongToBeat, which is never contacted). " +
        "Without IGDB keys, or when IGDB rejects them, it falls back to a Steam store search (`source: \"steam\"`: title and Steam app id only). 503 when ENRICH=off. Each result says whether it's already in your tracker.",
      request: { query: z.object({ q: z.string().trim().min(2).max(100).openapi({ param: { name: "q", in: "query" }, example: "hollow knight" }) }) },
      responses: { 200: json(z.object({ source: z.enum(["igdb", "steam"]), results: z.array(CandidateModel) })), 400: e400, 401: e401, 502: e502, 503: e503 },
    }),
    async (c) => {
      const deps = c.get("deps");
      if (!deps.env.ENRICH) return c.json(apiError("unavailable", "Outside lookups are turned off on this server (ENRICH=off), so game search isn't available. You can still enter the details by hand."), 503) as never;
      const q = c.req.valid("query").q;
      const key = q.toLowerCase();
      let hit = searchCache.get(key);
      if (!hit || Date.now() - hit.at > CACHE_MS) {
        try {
          const igdb = deps.wishlist?.igdb ?? null;
          let value: NonNullable<typeof hit>["value"] | null = null;
          if (igdb) {
            try {
              const found = await igdb.searchRich(q, LIMIT);
              const times = await igdb.timeToBeat(found.map((g) => g.igdbId)).catch(() => new Map<number, IgdbTimes>());
              value = { source: "igdb", results: found.map((g) => toCandidate(g, times.get(g.igdbId))) };
            } catch (e) {
              if (!(e instanceof AuthError)) throw e;
            }
          }
          value ??= { source: "steam", results: await steamSearch(q) };
          hit = { at: Date.now(), value };
          if (searchCache.size >= CACHE_MAX) searchCache.delete(searchCache.keys().next().value!);
          searchCache.set(key, hit);
        } catch (e) {
          if (e instanceof TransientError) return c.json(apiError("upstream", `${e.message} Try again in a moment.`), 502) as never;
          return c.json(apiError("upstream", `The lookup failed: ${(e as Error).message}`), 502) as never;
        }
      }
      // Tracker membership is never cached: it changes as games are added.
      const matches = await findInTracker(deps.db, hit.value.results.map((r) => ({ igdbId: r.igdbId, title: r.title })));
      return c.json(
        {
          source: hit.value.source,
          results: hit.value.results.map((r, i) => ({ ...r, alreadyInTracker: matches[i] ? ({ ...matches[i]!, status: matches[i]!.status as "backlog" } as never) : null })),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/gameinfo/steam-header/{appId}",
      tags: [TAG],
      summary: "Steam header picture for a search result",
      description: "Fetched by the server and held in memory, so the browser never talks to Steam. Used when a search result has no IGDB cover.",
      request: { params: z.object({ appId: z.coerce.number().int().positive().openapi({ param: { name: "appId", in: "path" }, example: 367520 }) }) },
      responses: { 200: { description: "Image", content: { "image/jpeg": { schema: { type: "string", format: "binary" } } } }, 401: e401, 404: errorResponses[404] },
    }),
    async (c) => {
      const { appId } = c.req.valid("param");
      if (!c.get("deps").env.ENRICH) return c.json(apiError("not_found", "Lookups are off."), 404) as never;
      let img = headerCache.get(appId);
      if (img === undefined) {
        img = await downloadSteamArt(steam.http, appId, "header").catch(() => undefined);
        if (img === undefined) return c.json(apiError("not_found", "No picture right now."), 404) as never;
        if (headerCache.size >= HEADER_CACHE_MAX) headerCache.delete(headerCache.keys().next().value!);
        headerCache.set(appId, img);
      }
      if (!img) return c.json(apiError("not_found", "Steam has no picture for that app."), 404) as never;
      const type = img.ext === "png" ? "image/png" : img.ext === "webp" ? "image/webp" : "image/jpeg";
      return c.body(img.bytes as never, 200, { "content-type": type, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" }) as never;
    },
  );
}
