import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { apiError } from "../http/errors.ts";
import type { AppEnv } from "../http/context.ts";
import { ErrorSchema, errorResponses, json } from "../http/schemas.ts";
import { expandAbbreviations, normalizeTitle } from "../enrich/match.ts";
import { downloadSteamArt, downloadSteamCover, fetchImage, HttpClient, type ArtImage } from "../enrich/sources.ts";
import { LinkError, parseLink, type ParsedLink } from "../enrich/links.ts";
import { searchWikiGames, splitDisambiguator, wikiImageUrl } from "../enrich/wikipedia.ts";
import { AuthError, TransientError } from "../wishlist/http.ts";
import { isDlcType, type IgdbRichGame, type IgdbTimes } from "../wishlist/igdb.ts";
import { findInTracker } from "../wishlist/service.ts";

const TAG = "Game info";
const { 400: e400, 401: e401 } = errorResponses;
const e503 = { description: "Lookups are off or not set up", content: { "application/json": { schema: ErrorSchema } } };
const e502 = { description: "The outside service couldn't be reached", content: { "application/json": { schema: ErrorSchema } } };
const eLater = { description: "Lookups couldn't fetch the picture just now; ask again later", content: { "application/json": { schema: ErrorSchema } } };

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
  headerPictures.clear();
  coverPictures.clear();
  wikiPictures.clear();
};

const searchCache = new Map<string, { at: number; value: { source: "igdb" | "steam"; results: Omit<Candidate, "alreadyInTracker">[] } }>();
const HEADER_CACHE_MAX = 60;
const NONE_MS = 24 * 3_600_000;
const HOLD_MS = 30_000;

/**
 * Pictures held in memory by app or page id. "There is none" is remembered for a day; a failure isn't remembered as
 * that, it only holds the next try off for a moment, so a wall of covers doesn't hammer a source that is down.
 */
class Pictures {
  private got = new Map<number, { img: ArtImage | null; until: number }>();
  private failed = new Map<number, number>();

  /** undefined: it couldn't be fetched just now. */
  async get(id: number, load: () => Promise<ArtImage | null>): Promise<ArtImage | null | undefined> {
    const hit = this.got.get(id);
    if (hit && hit.until > Date.now()) return hit.img;
    if ((this.failed.get(id) ?? 0) > Date.now()) return undefined;
    try {
      const img = await load();
      if (this.got.size >= HEADER_CACHE_MAX) this.got.delete(this.got.keys().next().value!);
      this.got.set(id, { img, until: img ? Infinity : Date.now() + NONE_MS });
      return img;
    } catch {
      if (this.failed.size >= 1000) this.failed.clear();
      this.failed.set(id, Date.now() + HOLD_MS);
      return undefined;
    }
  }

  forget(id: number): void {
    this.got.delete(id);
    this.failed.delete(id);
  }

  clear(): void {
    this.got.clear();
    this.failed.clear();
  }
}

const headerPictures = new Pictures();
const coverPictures = new Pictures();
const wikiPictures = new Pictures();

/** "Refresh art" for a game: what is held for its Steam app is fetched again when next asked for. */
export function forgetPictures(appId: number): void {
  headerPictures.forget(appId);
  coverPictures.forget(appId);
}

/** The answer for a held picture: the image, 404 when the source has none, 503 when it couldn't be fetched just now. */
async function picture(c: Context<AppEnv>, held: Pictures, id: number, load: () => Promise<ArtImage | null>, none: string) {
  if (!c.get("deps").env.ENRICH) return c.json(apiError("not_found", "Lookups are off."), 404) as never;
  const img = await held.get(id, load);
  if (img === undefined) return c.json(apiError("unavailable", "No picture right now."), 503) as never;
  if (!img) return c.json(apiError("not_found", none), 404) as never;
  const type = img.ext === "png" ? "image/png" : img.ext === "webp" ? "image/webp" : "image/jpeg";
  return c.body(img.bytes as never, 200, { "content-type": type, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" }) as never;
}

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

type SearchValue = { source: "igdb" | "steam"; results: Result[] };

/** Cached search shared by the picker's search box and the link route's slug path. Throws on upstream errors. */
async function runSearch(deps: AppEnv["Variables"]["deps"], q: string): Promise<SearchValue> {
  const key = q.toLowerCase();
  const hit = searchCache.get(key);
  if (hit && Date.now() - hit.at <= CACHE_MS) return hit.value;
  const igdb = deps.wishlist?.igdb ?? null;
  let value: SearchValue | null = null;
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
  if (searchCache.size >= CACHE_MAX) searchCache.delete(searchCache.keys().next().value!);
  searchCache.set(key, { at: Date.now(), value });
  return value;
}

type Deps = AppEnv["Variables"]["deps"];
type LinkOutcome = { candidate: Result | null; matchedBy: "steam" | "igdb" | "wikipedia" | "title"; note: string | null };

const WIKI_SUMMARY = "https://en.wikipedia.org/api/rest_v1/page/summary";

async function igdbCandidate(deps: Deps, igdbId: number, steamAppId: number | null): Promise<Result | null> {
  const igdb = deps.wishlist?.igdb;
  if (!igdb) return null;
  const g = await igdb.richById(igdbId);
  if (!g) return null;
  const times = await igdb.timeToBeat([g.igdbId]).catch(() => new Map<number, IgdbTimes>());
  const c = toCandidate(g, times.get(g.igdbId));
  return c.steamAppId == null && steamAppId != null ? { ...c, steamAppId } : c;
}

/** Steam's own store data for one app (title, year, genres, DLC or not), for when IGDB isn't set up or doesn't list it. */
async function steamAppCandidate(appId: number): Promise<Result | null> {
  type Details = Record<string, { success?: boolean; data?: { type?: string; name?: string; genres?: { description?: string }[]; release_date?: { date?: string }; short_description?: string } }>;
  const d = await steam.http.json<Details>(`https://store.steampowered.com/api/appdetails?appids=${appId}&filters=basic,genres,release_date&cc=GB&l=english`);
  const data = d[String(appId)]?.success ? d[String(appId)]?.data : undefined;
  if (!data?.name) return null;
  const ym = /\b(19|20)\d{2}\b/.exec(data.release_date?.date ?? "");
  return {
    igdbId: null,
    title: data.name,
    year: ym ? Number(ym[0]) : null,
    platforms: [],
    genres: (data.genres ?? []).map((g) => g.description).filter((x): x is string => !!x),
    isDlc: data.type === "dlc",
    summary: trimSummary(data.short_description),
    rating: null,
    coverImageId: null,
    steamAppId: appId,
    wikiPageId: null,
    times: null,
  };
}

async function wikiCandidate(title: string): Promise<Result | null> {
  type Sum = { type?: string; title?: string; pageid?: number; description?: string; extract?: string };
  const s = await steam.http.json<Sum>(`${WIKI_SUMMARY}/${encodeURIComponent(title.replace(/ /g, "_"))}`).catch((e: unknown) => {
    if (/answered 404/.test((e as Error).message)) return null;
    throw e;
  });
  if (!s || s.type === "disambiguation" || typeof s.pageid !== "number" || typeof s.title !== "string" || !/video game/i.test(s.description ?? "")) return null;
  const split = splitDisambiguator(s.title);
  const ym = /\b(19|20)\d{2}\b/.exec(s.description ?? "");
  return { igdbId: null, title: split.name, year: split.year ?? (ym ? Number(ym[0]) : null), platforms: [], genres: [], isDlc: false, summary: trimSummary(s.extract), rating: null, coverImageId: null, steamAppId: null, wikiPageId: s.pageid, times: null };
}

/** The best result for a title read from a link: the exact normalised title match, else the first result (with a note). */
async function titleCandidate(deps: Deps, words: string): Promise<LinkOutcome> {
  const { results } = await runSearch(deps, words);
  const want = normalizeTitle(words);
  const exact = results.find((r) => normalizeTitle(r.title) === want);
  if (exact) return { candidate: exact, matchedBy: "title", note: null };
  const first = results[0];
  return first ? { candidate: first, matchedBy: "title", note: `Closest match for "${words}". Check it is the right game.` } : { candidate: null, matchedBy: "title", note: `Nothing matched "${words}".` };
}

async function resolveLink(deps: Deps, link: ParsedLink): Promise<LinkOutcome> {
  const igdb = deps.wishlist?.igdb ?? null;
  switch (link.kind) {
    case "steam": {
      if (igdb) {
        try {
          const id = await igdb.idForSteamApp(link.appId);
          const c = id != null ? await igdbCandidate(deps, id, link.appId) : null;
          if (c) return { candidate: c, matchedBy: "steam", note: null };
        } catch (e) {
          if (!(e instanceof AuthError)) throw e;
        }
      }
      const c = await steamAppCandidate(link.appId);
      return { candidate: c, matchedBy: "steam", note: c ? null : "Steam has no store page for that app." };
    }
    case "igdb": {
      if (igdb) {
        try {
          const id = await igdb.idForSlug(link.slug);
          const c = id != null ? await igdbCandidate(deps, id, null) : null;
          if (c) return { candidate: c, matchedBy: "igdb", note: null };
        } catch (e) {
          if (!(e instanceof AuthError)) throw e;
        }
      }
      return titleCandidate(deps, link.slug.replace(/-/g, " "));
    }
    case "wikipedia": {
      const c = await wikiCandidate(link.title);
      return { candidate: c, matchedBy: "wikipedia", note: c ? null : "That Wikipedia page isn't about a video game." };
    }
    case "slug":
      return titleCandidate(deps, link.words);
  }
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
      let value: SearchValue;
      try {
        value = await runSearch(deps, q);
      } catch (e) {
        if (e instanceof TransientError) return c.json(apiError("upstream", `${e.message} Try again in a moment.`), 502) as never;
        return c.json(apiError("upstream", `The lookup failed: ${(e as Error).message}`), 502) as never;
      }
      const hit = { value };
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
      path: "/api/gameinfo/from-link",
      tags: [TAG],
      summary: "Find the game behind a pasted link",
      description:
        "Reads a Steam, IGDB, Wikipedia, GOG, Epic, Loaded, GG.deals, IsThereAnyDeal, Backloggd or Xbox link and returns the same candidate as the search. " +
        "The link is only parsed here, never fetched: Steam app ids and IGDB slugs are looked up through IGDB (or Steam's store API without IGDB), Wikipedia titles through Wikipedia, and store slugs become a title search. " +
        "`candidate` is null when the link points at nothing that is a game. 400 for anything that is not a readable link, 503 when ENRICH=off.",
      request: { query: z.object({ url: z.string().trim().min(1).max(2000).openapi({ param: { name: "url", in: "query" }, example: "https://store.steampowered.com/app/1145360/Hades/" }) }) },
      responses: {
        200: json(z.object({ candidate: CandidateModel.nullable(), matchedBy: z.enum(["steam", "igdb", "wikipedia", "title"]), note: z.string().nullable() })),
        400: e400,
        401: e401,
        502: e502,
        503: e503,
      },
    }),
    async (c) => {
      const deps = c.get("deps");
      if (!deps.env.ENRICH) return c.json(apiError("unavailable", "Outside lookups are turned off on this server (ENRICH=off), so adding from a link isn't available. You can still enter the details by hand."), 503) as never;
      let link: ParsedLink;
      try {
        link = parseLink(c.req.valid("query").url);
      } catch (e) {
        if (e instanceof LinkError) return c.json(apiError("bad_request", e.message), 400) as never;
        throw e;
      }
      let out: LinkOutcome;
      try {
        out = await resolveLink(deps, link);
      } catch (e) {
        if (e instanceof TransientError) return c.json(apiError("upstream", `${e.message} Try again in a moment.`), 502) as never;
        return c.json(apiError("upstream", `The lookup failed: ${(e as Error).message}`), 502) as never;
      }
      if (!out.candidate) return c.json({ candidate: null, matchedBy: out.matchedBy, note: out.note }, 200);
      const [m] = await findInTracker(deps.db, [{ igdbId: out.candidate.igdbId, title: out.candidate.title }]);
      return c.json({ candidate: { ...out.candidate, alreadyInTracker: m ? ({ ...m, status: m.status as "backlog" } as never) : null }, matchedBy: out.matchedBy, note: out.note }, 200);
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
      responses: { 200: { description: "Image", content: { "image/jpeg": { schema: { type: "string", format: "binary" } } } }, 401: e401, 404: errorResponses[404], 503: eLater },
    }),
    (c) => {
      const { appId } = c.req.valid("param");
      return picture(c, headerPictures, appId, () => downloadSteamArt(steam.http, appId, "header"), "Steam has no picture for that app.");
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
      responses: { 200: { description: "Image", content: { "image/jpeg": { schema: { type: "string", format: "binary" } } } }, 401: e401, 404: errorResponses[404], 503: eLater },
    }),
    (c) => {
      const { appId } = c.req.valid("param");
      return picture(c, coverPictures, appId, () => downloadSteamCover(steam.http, appId), "Steam has no cover for that app.");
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
      responses: { 200: { description: "Image", content: { "image/jpeg": { schema: { type: "string", format: "binary" } } } }, 401: e401, 404: errorResponses[404], 503: eLater },
    }),
    (c) => {
      const { pageId } = c.req.valid("param");
      const load = () => wikiImageUrl(steam.http, pageId).then((u) => (u ? fetchImage(steam.http, u) : null));
      return picture(c, wikiPictures, pageId, load, "Wikipedia has no picture for that page.");
    },
  );
}
