import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { apiError } from "../http/errors.ts";
import type { AppEnv } from "../http/context.ts";
import { ErrorSchema, errorResponses, json } from "../http/schemas.ts";
import { expandAbbreviations, normalizeTitle } from "../enrich/match.ts";
import { downloadSteamArt, downloadSteamCover, fetchImage, HttpClient } from "../enrich/sources.ts";
import { searchWikiGames, wikiImageUrl } from "../enrich/wikipedia.ts";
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
    wikiPageId: z.number().int().nullable().openapi({ description: "Wikipedia-only results (games no store or IGDB lists): GET /api/gameinfo/wiki-cover/{pageId} serves the article's picture. Null otherwise." }),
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
  coverCache.clear();
  wikiCoverCache.clear();
};

const searchCache = new Map<string, { at: number; value: { source: "igdb" | "steam"; results: Omit<Candidate, "alreadyInTracker">[] } }>();
const headerCache = new Map<number, { bytes: Uint8Array; ext: "jpg" | "png" | "webp" } | null>();
const coverCache = new Map<number, { bytes: Uint8Array; ext: "jpg" | "png" | "webp" } | null>();
const wikiCoverCache = new Map<number, { bytes: Uint8Array; ext: "jpg" | "png" | "webp" } | null>();
const HEADER_CACHE_MAX = 60;

type Result = Omit<Candidate, "alreadyInTracker">;

/**
 * Merge result lists (raw query first, then the shorthand-expanded one), drop duplicates by IGDB id / Steam app id,
 * and put exact normalised title matches first. The sort is stable, so each source's own order is kept otherwise.
 */
export function mergeResults(wanted: string[], lists: Result[][], limit = LIMIT): Result[] {
  const keys = new Set(wanted.map(normalizeTitle).filter(Boolean));
  const seen = new Set<string>();
  const merged: Result[] = [];
  for (const r of lists.flat()) {
    const k = r.igdbId != null ? `i${r.igdbId}` : r.steamAppId != null ? `s${r.steamAppId}` : `t${normalizeTitle(r.title)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push(r);
  }
  const rank = (r: Result) => (keys.has(normalizeTitle(r.title)) ? 0 : 1);
  return merged
    .map((r, i) => ({ r, i }))
    .sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i)
    .map((x) => x.r)
    .slice(0, limit);
}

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
  wikiPageId: null,
  times: times ?? null,
});

async function steamSearch(q: string): Promise<Result[]> {
  const params = new URLSearchParams({ term: q, cc: "GB", l: "english" });
  const res = await steam.http.json<{ items?: { type?: string; id?: number; name?: string }[] }>(`https://store.steampowered.com/api/storesearch/?${params}`);
  return (res.items ?? [])
    .filter((i): i is { type: string; id: number; name: string } => i.type === "app" && typeof i.id === "number" && typeof i.name === "string")
    .slice(0, LIMIT)
    .map((i) => ({ igdbId: null, title: i.name, year: null, platforms: [], genres: [], isDlc: false, summary: null, rating: null, coverImageId: null, steamAppId: i.id, wikiPageId: null, times: null }));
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
          // "GTA VI" is searched as typed and as "Grand Theft Auto VI"; the results are merged.
          const expanded = expandAbbreviations(q);
          const queries = expanded === q ? [q] : [q, expanded];
          if (igdb) {
            try {
              const lists = await Promise.all(queries.map((x) => igdb.searchRich(x, LIMIT)));
              const found = lists.flat();
              const times = await igdb.timeToBeat(found.map((g) => g.igdbId)).catch(() => new Map<number, IgdbTimes>());
              const results = mergeResults(queries, lists.map((l) => l.map((g) => toCandidate(g, times.get(g.igdbId)))));
              if (results.length > 0) value = { source: "igdb", results };
            } catch (e) {
              if (!(e instanceof AuthError)) throw e;
            }
          }
          if (!value) {
            // No IGDB (or nothing from it): Steam, plus Wikipedia for games no store lists yet. Steam wins a title tie.
            const steamLists = await Promise.all(queries.map(steamSearch));
            const taken = new Set(steamLists.flat().map((r) => normalizeTitle(r.title)));
            const wiki: Result[] = await searchWikiGames(steam.http, expanded)
              .then((ws) =>
                ws
                  .filter((w) => !taken.has(normalizeTitle(w.title)))
                  .map((w) => ({ igdbId: null, title: w.title, year: w.year, platforms: [], genres: [], isDlc: false, summary: trimSummary(w.summary), rating: null, coverImageId: null, steamAppId: null, wikiPageId: w.pageId, times: null })),
              )
              .catch(() => []);
            value = { source: "steam", results: mergeResults(queries, [...steamLists, wiki]) };
          }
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

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/gameinfo/steam-cover/{appId}",
      tags: [TAG],
      summary: "Steam portrait cover for a search result",
      description: "Steam's tall 600×900 capsule, fetched by the server and held in memory. 404 when Steam has none; use steam-header then.",
      request: { params: z.object({ appId: z.coerce.number().int().positive().openapi({ param: { name: "appId", in: "path" }, example: 367520 }) }) },
      responses: { 200: { description: "Image", content: { "image/jpeg": { schema: { type: "string", format: "binary" } } } }, 401: e401, 404: errorResponses[404] },
    }),
    async (c) => {
      const { appId } = c.req.valid("param");
      if (!c.get("deps").env.ENRICH) return c.json(apiError("not_found", "Lookups are off."), 404) as never;
      let img = coverCache.get(appId);
      if (img === undefined) {
        img = await downloadSteamCover(steam.http, appId).catch(() => undefined);
        if (img === undefined) return c.json(apiError("not_found", "No picture right now."), 404) as never;
        if (coverCache.size >= HEADER_CACHE_MAX) coverCache.delete(coverCache.keys().next().value!);
        coverCache.set(appId, img);
      }
      if (!img) return c.json(apiError("not_found", "Steam has no cover for that app."), 404) as never;
      const type = img.ext === "png" ? "image/png" : img.ext === "webp" ? "image/webp" : "image/jpeg";
      return c.body(img.bytes as never, 200, { "content-type": type, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" }) as never;
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/gameinfo/wiki-cover/{pageId}",
      tags: [TAG],
      summary: "Wikipedia picture for a search result",
      description: "The article's cover (box art), fetched by the server from upload.wikimedia.org and held in memory. Fair-use art shown only in this app. 404 when there is none.",
      request: { params: z.object({ pageId: z.coerce.number().int().positive().openapi({ param: { name: "pageId", in: "path" }, example: 70042775 }) }) },
      responses: { 200: { description: "Image", content: { "image/jpeg": { schema: { type: "string", format: "binary" } } } }, 401: e401, 404: errorResponses[404] },
    }),
    async (c) => {
      const { pageId } = c.req.valid("param");
      if (!c.get("deps").env.ENRICH) return c.json(apiError("not_found", "Lookups are off."), 404) as never;
      let img = wikiCoverCache.get(pageId);
      if (img === undefined) {
        img = await wikiImageUrl(steam.http, pageId)
          .then((u) => (u ? fetchImage(steam.http, u) : null))
          .catch(() => undefined);
        if (img === undefined) return c.json(apiError("not_found", "No picture right now."), 404) as never;
        if (wikiCoverCache.size >= HEADER_CACHE_MAX) wikiCoverCache.delete(wikiCoverCache.keys().next().value!);
        wikiCoverCache.set(pageId, img);
      }
      if (!img) return c.json(apiError("not_found", "Wikipedia has no picture for that page."), 404) as never;
      const type = img.ext === "png" ? "image/png" : img.ext === "webp" ? "image/webp" : "image/jpeg";
      return c.body(img.bytes as never, 200, { "content-type": type, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" }) as never;
    },
  );
}
